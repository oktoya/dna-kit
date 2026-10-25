#!/usr/bin/env node
'use strict';

// 여러 PC 작업 인계 도구: create / list / take
// 사용법은 printUsage() 참고. 종료 코드: 0 정상, 1 오류, 4 열린 인계 없음.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const homeDir = process.env.DNA_KIT_HOME || os.homedir();
const claudeDir = path.join(homeDir, '.claude');
const hostPath = path.join(claudeDir, 'dna-host');
const kitConfigPath = path.join(claudeDir, 'dna-kit.json');
const indexDir = path.join(claudeDir, 'dna-handoffs');
const INDEX_BRANCH = 'handoffs';
const KEEP_DAYS = (() => {
    const v = parseFloat(process.env.DNA_HANDOFF_KEEP_DAYS);
    return v > 0 && isFinite(v) ? v : 7;
})();

class Fail extends Error {
    constructor(message, code) {
        super(message);
        this.exitCode = code || 1;
    }
}

function printUsage() {
    console.log(`사용법: node dna-handoff.js <명령> [옵션]

  create [--to @N] [--keep] [--project-dir <dir>]   stdin JSON {power, orders, summary, pending, next, notes}
                                           (올린 변경은 이 PC에서 git stash로 보관해 폴더를 깨끗이 함. --keep: 폴더에 그대로 둠)
  list [--all]                             열린 인계 목록 (--all: 받은 것 포함)
  take [<id>|latest] [--again] [--project-dir <dir>] 인계 받기 (--again: 이미 받은 인계를 보관 기간 안에 다시 받기, <id> 필요)
  check                                    나에게 지정된 새 인계가 있는지 확인(자동 받기용)
  find-dir <id|latest> | --remote <url>    저장소 주소로 이 PC의 프로젝트 폴더 찾기 (dna-projects.json 기준)

받은 인계의 원격 브랜치는 ${KEEP_DAYS}일(DNA_HANDOFF_KEEP_DAYS) 보관한 뒤 create/take 때 자동 정리됩니다.
종료 코드: 0 정상, 1 오류, 4 열린 인계 없음(find-dir: 일치하는 폴더 없음)`);
}

// ---------- git 도우미 (셸 문자열 없이 spawnSync) ----------

function git(args, opts) {
    opts = opts || {};
    const env = Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0' }, opts.env || {});
    const r = spawnSync('git', args, { cwd: opts.cwd, env, encoding: 'utf8', input: opts.input });
    if (r.error) throw new Fail('git 실행에 실패했습니다: ' + r.error.message);
    return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim(), status: r.status };
}

function gitOrFail(args, opts, msg) {
    const r = git(args, opts);
    if (!r.ok) throw new Fail((msg || ('git ' + args[0] + ' 실패')) + (r.err ? ': ' + r.err : ''));
    return r.out;
}

// 커밋 작성자 정보가 없는 PC에서도 동작하도록 대체값을 넘긴다.
function identityArgs(cwd) {
    const n = git(['config', 'user.name'], { cwd });
    const e = git(['config', 'user.email'], { cwd });
    const a = [];
    if (!n.out) a.push('-c', 'user.name=dna-handoff');
    if (!e.out) a.push('-c', 'user.email=dna-handoff@localhost');
    return a;
}

function normalizeUrl(u) {
    let s = String(u || '').trim();
    s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    s = s.replace(/^[^@/]+@/, '');
    s = s.replace(/^([^/:]+):(?!\/)/, '$1/');
    s = s.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    return s.toLowerCase();
}

// ---------- 호스트 ----------

function readHost() {
    try {
        const line = fs.readFileSync(hostPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l);
        const m = line && line.match(/^[@＠](\d{1,2})(?:\s+(.*))?$/);
        if (!m) return null;
        const n = parseInt(m[1], 10);
        if (n < 1 || n > 99) return null;
        return { id: '@' + n, label: (m[2] || '').trim() };
    } catch (e) {
        return null;
    }
}

// ---------- 인자 ----------

function parseArgs(argv) {
    const o = { _: [], to: null, projectDir: null, all: false, again: false, keep: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--to') o.to = argv[++i];
        else if (a === '--project-dir') o.projectDir = argv[++i];
        else if (a === '--all') o.all = true;
        else if (a === '--again') o.again = true;
        else if (a === '--keep') o.keep = true;
        else if (a === '--remote') o.remote = argv[++i];
        else o._.push(a);
    }
    return o;
}

function readStdinJson() {
    if (process.stdin.isTTY) return {};
    let txt = '';
    try {
        txt = fs.readFileSync(0, 'utf8');
    } catch (e) {
        return {};
    }
    if (!txt.trim()) return {};
    try {
        return JSON.parse(txt);
    } catch (e) {
        throw new Fail('stdin JSON을 읽을 수 없습니다: ' + e.message);
    }
}

// ---------- 인계 목록 저장소 (dna-kit 원격의 handoffs 브랜치) ----------

function remoteUrl() {
    if (process.env.DNA_HANDOFF_REMOTE) return process.env.DNA_HANDOFF_REMOTE;
    try {
        const cfg = JSON.parse(fs.readFileSync(kitConfigPath, 'utf8'));
        if (cfg.remote) return cfg.remote;
    } catch (e) { /* 아래에서 오류 처리 */ }
    throw new Fail('인계 목록 저장소 주소를 알 수 없습니다. ' + kitConfigPath + '의 remote를 확인하거나 install.js를 다시 실행하세요.');
}

// 로컬 클론을 원격 handoffs 브랜치 최신 상태로 맞춘다. 원격에 브랜치가 없으면 고아 브랜치로 만든다.
function syncIndex() {
    const url = remoteUrl();
    fs.mkdirSync(indexDir, { recursive: true });
    if (!fs.existsSync(path.join(indexDir, '.git'))) gitOrFail(['init', '-q'], { cwd: indexDir }, '인계 저장소 초기화 실패');
    const cur = git(['remote', 'get-url', 'origin'], { cwd: indexDir });
    if (!cur.ok) gitOrFail(['remote', 'add', 'origin', url], { cwd: indexDir });
    else if (cur.out !== url) gitOrFail(['remote', 'set-url', 'origin', url], { cwd: indexDir });

    const f = git(['fetch', '-q', 'origin', INDEX_BRANCH], { cwd: indexDir });
    if (f.ok) {
        gitOrFail(['checkout', '-q', '-f', '-B', INDEX_BRANCH, 'FETCH_HEAD'], { cwd: indexDir }, '인계 저장소 갱신 실패');
        return;
    }
    // 원격에 브랜치가 없는 경우(그 외 실패는 원격 접속 문제일 수 있으므로 확인)
    const ls = git(['ls-remote', '--heads', 'origin', INDEX_BRANCH], { cwd: indexDir });
    if (!ls.ok) throw new Fail('인계 목록 저장소에 접속할 수 없습니다: ' + (ls.err || f.err));
    if (ls.out) throw new Fail('인계 목록을 가져오지 못했습니다: ' + f.err);
    const hasHead = git(['rev-parse', '-q', '--verify', 'refs/heads/' + INDEX_BRANCH], { cwd: indexDir });
    if (!hasHead.ok) {
        gitOrFail(['checkout', '-q', '--orphan', INDEX_BRANCH], { cwd: indexDir });
        git(['rm', '-rq', '--cached', '.'], { cwd: indexDir });
    }
    fs.writeFileSync(path.join(indexDir, 'README.md'), 'System DNA 작업 인계 기록 (handoffs/<id>.json)\n', 'utf8');
    gitOrFail(['add', 'README.md'], { cwd: indexDir });
    gitOrFail(identityArgs(indexDir).concat(['commit', '-q', '-m', 'handoffs 브랜치 초기화']), { cwd: indexDir });
    gitOrFail(['push', '-q', 'origin', INDEX_BRANCH], { cwd: indexDir }, '인계 목록 저장소에 올리지 못했습니다');
}

function recordFile(id) {
    return path.join(indexDir, 'handoffs', id + '.json');
}

function readRecords() {
    const dir = path.join(indexDir, 'handoffs');
    if (!fs.existsSync(dir)) return [];
    const list = [];
    for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.json')) continue;
        try {
            list.push(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
        } catch (e) { /* 깨진 파일은 건너뜀 */ }
    }
    list.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    return list;
}

// 기록 파일을 쓰고 커밋·푸시한다. 푸시 충돌 시 한 번 rebase 후 재시도.
function commitAndPushRecord(rec, message) {
    fs.mkdirSync(path.join(indexDir, 'handoffs'), { recursive: true });
    fs.writeFileSync(recordFile(rec.id), JSON.stringify(rec, null, 2) + '\n', 'utf8');
    const rel = 'handoffs/' + rec.id + '.json';
    gitOrFail(['add', rel], { cwd: indexDir });
    gitOrFail(identityArgs(indexDir).concat(['commit', '-q', '-m', message]), { cwd: indexDir }, '기록 커밋 실패');
    let p = git(['push', '-q', 'origin', INDEX_BRANCH], { cwd: indexDir });
    if (!p.ok) {
        const rb = git(identityArgs(indexDir).concat(['pull', '-q', '--rebase', 'origin', INDEX_BRANCH]), { cwd: indexDir });
        if (rb.ok) p = git(['push', '-q', 'origin', INDEX_BRANCH], { cwd: indexDir });
        if (!p.ok) throw new Fail('인계 기록을 올리지 못했습니다: ' + (p.err || rb.err));
    }
}

// ---------- 프로젝트 저장소 ----------

function projectRoot(dir) {
    const cwd = path.resolve(dir || process.cwd());
    if (!fs.existsSync(cwd)) throw new Fail('프로젝트 폴더가 없습니다: ' + cwd);
    const r = git(['rev-parse', '--show-toplevel'], { cwd });
    if (!r.ok) throw new Fail('git 저장소가 아닙니다: ' + cwd);
    return r.out;
}

function pad(n) {
    return String(n).padStart(2, '0');
}

function makeId(project) {
    const d = new Date();
    const ts = '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    const safe = project.replace(/[^\p{L}\p{N}._-]+/gu, '_');
    return ts + '_' + safe;
}

// ---------- 보관 기간이 지난 인계 브랜치 정리 ----------

function keepUntilIso(rec) {
    if (!rec.taken_at) return null;
    const t = Date.parse(rec.taken_at);
    if (isNaN(t)) return null;
    return new Date(t + KEEP_DAYS * 86400000).toISOString();
}

// 실패해도 명령을 실패시키지 않고 경고 문자열 배열만 돌려준다.
function cleanupExpired(root) {
    const warns = [];
    try {
        const origin = git(['remote', 'get-url', 'origin'], { cwd: root });
        if (!origin.ok) return warns;
        const ls = git(['ls-remote', '--heads', 'origin', 'handoff/*'], { cwd: root });
        if (!ls.ok) return ['경고: 보관 기간 지난 인계 브랜치를 확인하지 못했습니다 (' + ls.err + ')'];
        const branches = ls.out.split('\n').map((l) => (l.split(/\s+/)[1] || '').replace(/^refs\/heads\//, '')).filter((b) => b.startsWith('handoff/'));
        if (!branches.length) return warns;
        const recs = readRecords();
        const now = Date.now();
        for (const b of branches) {
            const rec = recs.find((r) => r.branch === b && normalizeUrl(r.remote) === normalizeUrl(origin.out));
            if (!rec || rec.status !== 'taken') continue;
            const ku = keepUntilIso(rec);
            if (!ku || Date.parse(ku) > now) continue;
            const del = git(['push', '-q', 'origin', '--delete', b], { cwd: root });
            if (!del.ok) warns.push('경고: 원격 ' + b + ' 정리 실패 (' + del.err + ')');
        }
    } catch (e) {
        warns.push('경고: 인계 브랜치 정리 중 오류 (' + e.message + ')');
    }
    return warns;
}

// ---------- create ----------

function cmdCreate(o) {
    const root = projectRoot(o.projectDir);
    const host = readHost();
    const input = readStdinJson();
    const to = o.to ? String(o.to).replace(/^＠/, '@') : null;
    if (to && !/^@\d{1,2}$/.test(to)) throw new Fail('--to 값은 @2 같은 형식이어야 합니다.');

    const origin = git(['remote', 'get-url', 'origin'], { cwd: root });
    if (!origin.ok || !origin.out) throw new Fail("'origin' 원격이 없어 인계할 수 없습니다. 먼저 원격 저장소를 연결하세요.");
    if (!git(['symbolic-ref', '-q', 'HEAD'], { cwd: root }).ok) throw new Fail('브랜치가 아닌 detached HEAD 상태라 인계할 수 없습니다. 브랜치로 돌아간 뒤 다시 시도하세요.');
    if (!git(['rev-parse', '-q', '--verify', 'HEAD'], { cwd: root }).ok) throw new Fail('커밋이 하나도 없어 인계할 수 없습니다.');
    for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
        const gp = git(['rev-parse', '--git-path', name], { cwd: root }).out;
        if (fs.existsSync(path.resolve(root, gp))) throw new Fail('병합/리베이스 등이 진행 중이라 인계할 수 없습니다 (' + name + '). 먼저 마무리하거나 취소하세요.');
    }

    const baseBranch = gitOrFail(['symbolic-ref', '--short', 'HEAD'], { cwd: root });
    const head = gitOrFail(['rev-parse', 'HEAD'], { cwd: root });
    const project = path.basename(root);
    const id = makeId(project);
    const branch = 'handoff/' + id;

    // 작업 트리를 건드리지 않는 방법: 임시 인덱스 파일(GIT_INDEX_FILE)에 HEAD를 읽고
    // 거기서만 `git add -A`를 실행한다(.gitignore 존중). 실제 인덱스·작업 트리·현재 브랜치는
    // 읽기만 하고 바꾸지 않는다. write-tree/commit-tree로 WIP 커밋 객체만 만들고,
    // 로컬 브랜치 없이 `<sha>:refs/heads/handoff/<id>` 푸시로 원격에만 올린다.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dna-handoff-'));
    const env = { GIT_INDEX_FILE: path.join(tmpDir, 'index') };
    let wip = false;
    let pushSha = head;
    try {
        gitOrFail(['read-tree', 'HEAD'], { cwd: root, env }, '임시 인덱스 준비 실패');
        gitOrFail(['add', '-A'], { cwd: root, env }, '변경 사항 수집 실패');
        const tree = gitOrFail(['write-tree'], { cwd: root, env });
        const headTree = gitOrFail(['rev-parse', 'HEAD^{tree}'], { cwd: root });
        if (tree !== headTree) {
            wip = true;
            pushSha = gitOrFail(identityArgs(root).concat(['commit-tree', tree, '-p', head, '-m', 'WIP: 인계 ' + id]), { cwd: root });
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const push = git(['push', '-q', 'origin', pushSha + ':refs/heads/' + branch], { cwd: root });
    if (!push.ok) throw new Fail('프로젝트 저장소에 인계 브랜치를 올리지 못했습니다: ' + push.err);

    const rec = {
        id,
        created_at: new Date().toISOString(),
        from: host ? host.id : null,
        from_label: host ? host.label : null,
        to,
        project,
        remote: origin.out,
        base_branch: baseBranch,
        head,
        branch,
        wip,
        power: input.power || null,
        orders: Array.isArray(input.orders) ? input.orders : [],
        summary: input.summary || '',
        pending: input.pending || '',
        next: input.next || '',
        notes: input.notes || '',
        status: 'open',
        taken_by: null,
        taken_at: null
    };

    try {
        syncIndex();
        commitAndPushRecord(rec, '인계 생성: ' + id);
    } catch (e) {
        // 기록이 남지 않았으니 올려 둔 인계 브랜치도 정리한다.
        git(['push', '-q', 'origin', '--delete', branch], { cwd: root });
        throw e;
    }

    // 인계 기록까지 올라간 뒤, 보낸 PC의 변경을 stash로 보관해 작업 폴더를 깨끗하게 한다(출력 전용 정보).
    let senderTree;
    if (!wip) senderTree = { stashed: false, reason: 'no changes' };
    else if (o.keep) senderTree = { stashed: false, reason: 'keep' };
    else {
        const message = 'handoff/' + id + ' 보낸 변경 (원격 인계 브랜치에 올림)';
        const st = git(['stash', 'push', '-u', '-m', message], { cwd: root });
        if (!st.ok) {
            senderTree = { stashed: false, reason: st.err || 'git stash 실패' };
            console.error('경고: 인계는 완료됐지만 이 PC의 변경을 git stash로 보관하지 못했습니다: ' + (st.err || 'git stash 실패'));
        } else if (/No local changes to save/i.test(st.out)) {
            senderTree = { stashed: false, reason: 'no changes' };
        } else {
            senderTree = { stashed: true, ref: 'stash@{0}', message };
            const left = git(['status', '--porcelain'], { cwd: root });
            if (left.ok && left.out) console.error('경고: git stash 뒤에도 작업 폴더에 변경이 남아 있습니다. git status로 확인하세요.');
        }
    }

    for (const w of cleanupExpired(root)) console.error(w);
    console.log(JSON.stringify(Object.assign({}, rec, { sender_tree: senderTree }), null, 2));
}

// ---------- list ----------

function addressedToMe(rec, host) {
    return !rec.to || (host && rec.to === host.id);
}

function cmdList(o) {
    const host = readHost();
    syncIndex();
    let recs = readRecords();
    if (!o.all) recs = recs.filter((r) => r.status === 'open');
    const out = recs.map((r) => {
        const x = Object.assign({ mine: host ? !!addressedToMe(r, host) : null }, r);
        if (r.status === 'taken') x.keep_until = keepUntilIso(r);
        return x;
    });
    console.log(JSON.stringify(out, null, 2));
}

// ---------- take ----------

function cmdTake(o) {
    const host = readHost();
    const want = o._[1] || 'latest';
    if (o.again && want === 'latest') throw new Fail('--again은 인계 id와 함께만 쓸 수 있습니다 (take <id> --again). list --all로 id를 확인하세요.');
    syncIndex();
    const recs = readRecords().filter((r) => r.status === 'open' || (o.again && r.status === 'taken'));
    let rec;
    if (want === 'latest') rec = recs.find((r) => !host ? true : addressedToMe(r, host));
    else rec = recs.find((r) => r.id === want);
    if (!rec) {
        console.error('받을 수 있는 열린 인계가 없습니다.');
        process.exit(4);
    }

    const steps = [];
    const fail = (msg) => {
        console.error(msg);
        console.error('수행한 단계: ' + (steps.length ? '\n- ' + steps.join('\n- ') : '없음'));
        process.exit(1);
    };

    let root;
    try {
        root = projectRoot(o.projectDir);
    } catch (e) {
        return fail(e.message + ' — 이 인계는 ' + rec.project + ' 저장소(' + rec.remote + ')의 폴더에서 받아야 합니다.');
    }
    const origin = git(['remote', 'get-url', 'origin'], { cwd: root });
    if (!origin.ok || normalizeUrl(origin.out) !== normalizeUrl(rec.remote)) {
        return fail('다른 저장소입니다. 이 인계는 ' + rec.project + ' 저장소(' + rec.remote + ')의 폴더에서 받아야 합니다. 현재 폴더: ' + root + ' (origin: ' + (origin.out || '없음') + ')');
    }

    if (rec.status === 'taken') {
        const ex = git(['ls-remote', '--heads', 'origin', rec.branch], { cwd: root });
        if (!ex.ok) return fail('원격 브랜치를 확인하지 못했습니다: ' + ex.err);
        if (!ex.out) return fail('다시 받을 수 없습니다: 원격 ' + rec.branch + ' 브랜치가 없습니다. 보관 기간(' + KEEP_DAYS + '일)이 지나 정리된 것입니다.');
        steps.push('원격 ' + rec.branch + ' 존재 확인');
    }

    const f = git(['fetch', '-q', 'origin'], { cwd: root });
    if (!f.ok) return fail('git fetch origin 실패: ' + f.err);
    steps.push('git fetch origin');

    const st = git(['status', '--porcelain'], { cwd: root });
    if (!st.ok) return fail('작업 트리 상태를 확인하지 못했습니다: ' + st.err);
    if (st.out) return fail('작업 트리에 커밋하지 않은 변경이 있어 받을 수 없습니다. 먼저 커밋하거나 정리하세요 (기존 작업을 덮어쓰지 않습니다).');
    steps.push('작업 트리 깨끗함 확인');

    const base = rec.base_branch;
    const hasLocal = git(['rev-parse', '-q', '--verify', 'refs/heads/' + base], { cwd: root }).ok;
    if (hasLocal) {
        const c = git(['checkout', '-q', base], { cwd: root });
        if (!c.ok) return fail('브랜치 ' + base + '로 전환하지 못했습니다: ' + c.err);
        steps.push('git checkout ' + base);
    } else {
        const hasRemote = git(['rev-parse', '-q', '--verify', 'refs/remotes/origin/' + base], { cwd: root }).ok;
        const startPoint = hasRemote ? 'origin/' + base : rec.head;
        const c = git(['checkout', '-q', '-b', base, startPoint], { cwd: root });
        if (!c.ok) return fail('브랜치 ' + base + '를 만들지 못했습니다: ' + c.err);
        steps.push('git checkout -b ' + base + ' ' + startPoint);
    }

    const m = git(['merge', '-q', '--ff-only', rec.head], { cwd: root });
    if (!m.ok) return fail('브랜치 ' + base + '가 인계 시점(' + rec.head.slice(0, 8) + ')과 갈라져 있어 빨리감기로 맞출 수 없습니다: ' + m.err);
    steps.push('git merge --ff-only ' + rec.head.slice(0, 8));

    if (rec.wip) {
        const ref = 'origin/handoff/' + rec.id;
        const cp = git(['cherry-pick', '--no-commit', ref], { cwd: root });
        if (!cp.ok) {
            // 작업 트리가 깨끗한 상태에서 시작했으므로 되돌려도 기존 작업은 잃지 않는다.
            git(['cherry-pick', '--quit'], { cwd: root });
            git(['reset', '-q', '--hard', 'HEAD'], { cwd: root });
            return fail('미커밋 변경을 적용하지 못했습니다(' + ref + '): ' + cp.err);
        }
        git(['reset', '-q'], { cwd: root });
        steps.push('git cherry-pick --no-commit ' + ref + ' && git reset (미커밋 변경으로 복원)');
    }

    const again = rec.status === 'taken';
    if (again) {
        if (!Array.isArray(rec.history)) rec.history = [];
        rec.history.push({ taken_by: rec.taken_by, taken_at: rec.taken_at });
    }
    rec.status = 'taken';
    rec.taken_by = host ? host.id : null;
    rec.taken_at = new Date().toISOString();
    try {
        commitAndPushRecord(rec, (again ? '인계 다시 받음: ' : '인계 받음: ') + rec.id);
    } catch (e) {
        return fail(e.message);
    }
    steps.push('인계 기록을 taken으로 표시하고 목록 저장소에 올림');

    if (again) steps.push('경고: 복원된 상태는 인계했던 시점의 것입니다 (그 뒤 다른 PC에서 한 작업은 포함되지 않습니다)');
    steps.push('원격 ' + rec.branch + ' 보관 (' + keepUntilIso(rec).slice(0, 10) + '까지 다시 받기 가능)');
    for (const w of cleanupExpired(root)) steps.push(w);

    console.log(JSON.stringify({ record: rec, steps }, null, 2));
}

// ---------- check ----------

const statePath = path.join(claudeDir, 'dna-handoff-state.json');

function readState() {
    try {
        const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        return { lastIndexSha: st.lastIndexSha || '', notified: Array.isArray(st.notified) ? st.notified : [] };
    } catch (e) {
        return { lastIndexSha: '', notified: [] };
    }
}

function writeState(st) {
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2) + '\n', 'utf8');
}

// 값싼 변경 감지: ls-remote로 handoffs 브랜치 sha만 비교한다. 바뀌었을 때만 fetch.
// 종료 코드: 0 = 나에게 지정된 새 열린 인계(기록 JSON 출력), 4 = 없음, 1 = 오류
function cmdCheck() {
    const host = readHost();
    if (!host) process.exit(4);
    const url = remoteUrl();
    const ls = git(['ls-remote', url, 'refs/heads/' + INDEX_BRANCH]);
    if (!ls.ok) throw new Fail('인계 목록 저장소에 접속할 수 없습니다: ' + (ls.err || ''));
    const sha = ls.out.split(/\s+/)[0] || '';
    if (!sha) process.exit(4);
    const st = readState();
    if (sha === st.lastIndexSha) process.exit(4);

    syncIndex();
    const cands = readRecords().filter((r) => r.status === 'open' && r.to === host.id && !st.notified.includes(r.id));
    const rec = cands[0];
    // 후보가 더 남아 있으면 sha를 갱신하지 않아 다음 확인에서 이어서 알린다.
    if (cands.length <= 1) st.lastIndexSha = sha;
    if (rec) st.notified.push(rec.id);
    if (st.notified.length > 200) st.notified = st.notified.slice(-200);
    writeState(st);
    if (!rec) process.exit(4);
    console.log(JSON.stringify(rec, null, 2));
}

// ---------- find-dir ----------

// 인계 기록의 remote(또는 --remote)와 origin이 같은 이 PC의 프로젝트 폴더를 찾는다.
function cmdFindDir(o) {
    let remote = o.remote;
    if (remote !== undefined && remote !== null) {
        if (!String(remote).trim()) throw new Fail('--remote 값이 비어 있습니다.');
    } else {
        const want = o._[1];
        if (!want) throw new Fail('인계 id, latest 또는 --remote <url>이 필요합니다.');
        const host = readHost();
        syncIndex();
        const recs = readRecords();
        let rec;
        if (want === 'latest') {
            rec = recs.filter((r) => r.status === 'open').find((r) => !host ? true : addressedToMe(r, host));
            if (!rec) {
                console.error('받을 수 있는 열린 인계가 없습니다.');
                process.exit(4);
            }
        } else {
            rec = recs.find((r) => r.id === want);
            if (!rec) throw new Fail('인계 기록을 찾을 수 없습니다: ' + want);
        }
        remote = rec.remote;
    }
    const target = normalizeUrl(remote);

    let map = {};
    try {
        const j = JSON.parse(fs.readFileSync(path.join(claudeDir, 'dna-projects.json'), 'utf8'));
        if (j && typeof j === 'object' && !Array.isArray(j)) map = j;
    } catch (e) { /* 없거나 깨진 파일은 빈 목록 */ }

    const matches = [];
    const seen = new Set();
    const originOf = (dir) => {
        const r = git(['remote', 'get-url', 'origin'], { cwd: dir });
        return r.ok ? r.out : null;
    };
    for (const key of Object.keys(map)) {
        const dir = map[key];
        if (typeof dir !== 'string' || !dir || !fs.existsSync(dir)) continue;
        const abs = path.resolve(dir);
        if (seen.has(abs)) continue;
        const u = originOf(abs);
        if (u && normalizeUrl(u) === target) {
            seen.add(abs);
            matches.push({ dir: abs, key });
        }
    }
    if (!matches.length) {
        try {
            const root = projectRoot();
            const u = originOf(root);
            if (u && normalizeUrl(u) === target) matches.push({ dir: root, key: null });
        } catch (e) { /* 현재 폴더가 저장소가 아님 */ }
    }
    if (!matches.length) {
        console.log(JSON.stringify({ dir: null, remote }));
        process.exit(4);
    }
    const out = { dir: matches[0].dir, key: matches[0].key, remote };
    if (matches.length > 1) out.others = matches.slice(1).map((m) => m.dir);
    console.log(JSON.stringify(out));
}

// ---------- main ----------

function main() {
    const o = parseArgs(process.argv.slice(2));
    const cmd = o._[0];
    try {
        if (cmd === 'create') cmdCreate(o);
        else if (cmd === 'list') cmdList(o);
        else if (cmd === 'take') cmdTake(o);
        else if (cmd === 'check') cmdCheck();
        else if (cmd === 'find-dir') cmdFindDir(o);
        else {
            printUsage();
            process.exit(cmd ? 1 : 0);
        }
    } catch (e) {
        if (e instanceof Fail) {
            console.error(e.message);
            process.exit(e.exitCode);
        }
        throw e;
    }
}

main();
