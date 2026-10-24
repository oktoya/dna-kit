'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

function main() {
    const args = process.argv.slice(2);
    let homeDir = os.homedir();
    let hostArg = null;

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--home' && i + 1 < args.length) {
            homeDir = args[i + 1];
            i++;
        } else if (args[i] === '--host' && i + 1 < args.length) {
            hostArg = args[i + 1];
            i++;
        }
    }

    const results = [];
    let hasWarning = false;

    function log(step, success, message) {
        const icon = success ? '✅' : '⚠️';
        if (!success) hasWarning = true;
        results.push(`${icon} ${step}${message ? ': ' + message : ''}`);
    }

    // 1. Check Node version
    const nodeVersion = process.version.match(/^v(\d+)/);
    const majorVersion = nodeVersion ? parseInt(nodeVersion[1], 10) : 0;
    if (majorVersion < 18) {
        console.error('Node.js 18 이상이 필요합니다. 현재 버전:', process.version);
        process.exit(1);
    }
    log('Node.js 버전 확인', true, `v${majorVersion}`);

    const kitRoot = __dirname;
    const targetBase = path.join(homeDir, '.claude');

    // 2. Create ~/.claude/ if missing
    if (!fs.existsSync(targetBase)) {
        fs.mkdirSync(targetBase, { recursive: true });
    }
    log('대상 폴더 생성', true, targetBase);

    // 3. Global CLAUDE.md
    const sourceClaudeMd = path.join(kitRoot, 'global', 'CLAUDE.md');
    const targetClaudeMd = path.join(targetBase, 'CLAUDE.md');

    if (fs.existsSync(sourceClaudeMd)) {
        const sourceContent = fs.readFileSync(sourceClaudeMd, 'utf8');
        const block = `<!-- dna-kit:start -->\n${sourceContent}\n<!-- dna-kit:end -->`;

        if (!fs.existsSync(targetClaudeMd)) {
            fs.writeFileSync(targetClaudeMd, block, 'utf8');
            log('CLAUDE.md 작성', true);
        } else {
            const targetContent = fs.readFileSync(targetClaudeMd, 'utf8');
            const startMarker = '<!-- dna-kit:start -->';
            const endMarker = '<!-- dna-kit:end -->';
            const startIdx = targetContent.indexOf(startMarker);
            const endIdx = targetContent.indexOf(endMarker);

            if (startIdx !== -1 && endIdx !== -1) {
                const before = targetContent.slice(0, startIdx);
                const after = targetContent.slice(endIdx + endMarker.length);
                fs.writeFileSync(targetClaudeMd, before + block + after, 'utf8');
                log('CLAUDE.md 블록 교체', true);
            } else {
                // 로컬 시간 YYYYMMDD-HHMMSS
                const d = new Date();
                const p = (n) => String(n).padStart(2, '0');
                const timestamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
                const backupPath = targetClaudeMd + `.bak-${timestamp}`;
                fs.copyFileSync(targetClaudeMd, backupPath);
                fs.writeFileSync(targetClaudeMd, targetContent + '\n\n' + block, 'utf8');
                log('CLAUDE.md 블록 추가', false, `백업: ${backupPath}, 중복된 기존 내용은 직접 제거하세요`);
            }
        }
    } else {
        log('CLAUDE.md 소스 없음', false, 'global/CLAUDE.md를 찾을 수 없습니다');
    }
// 4. Copy global/agents/ -> ~/.claude/agents/
    const sourceAgents = path.join(kitRoot, 'global', 'agents');
    const targetAgents = path.join(targetBase, 'agents');
    if (fs.existsSync(sourceAgents)) {
        if (!fs.existsSync(targetAgents)) {
            fs.mkdirSync(targetAgents, { recursive: true });
        }
        const files = fs.readdirSync(sourceAgents);
        for (const file of files) {
            const src = path.join(sourceAgents, file);
            const dst = path.join(targetAgents, file);
            if (fs.statSync(src).isFile()) {
                fs.copyFileSync(src, dst);
            }
        }
        log('agents 복사', true, `${files.length}개 파일`);
    } else {
        log('agents 복사', false, 'global/agents 폴더가 없습니다');
    }

    // 5. Copy global/tools/ -> ~/.claude/tools/
    const sourceTools = path.join(kitRoot, 'global', 'tools');
    const targetTools = path.join(targetBase, 'tools');
    if (fs.existsSync(sourceTools)) {
        if (!fs.existsSync(targetTools)) {
            fs.mkdirSync(targetTools, { recursive: true });
        }
        const files = fs.readdirSync(sourceTools);
        for (const file of files) {
            const src = path.join(sourceTools, file);
            const dst = path.join(targetTools, file);
            if (fs.statSync(src).isFile()) {
                fs.copyFileSync(src, dst);
            }
        }
        log('tools 복사', true, `${files.length}개 파일`);
    } else {
        log('tools 복사', false, 'global/tools 폴더가 없습니다');
    }

    // 6. Copy system_dna.md and 2단계_관리자.md
    const dnaTemplateDir = path.join(targetBase, 'dna-template');
    const agentRulesDir = path.join(dnaTemplateDir, '.agent', 'rules');

    const sourceSystemDna = path.join(kitRoot, 'system_dna.md');
    const targetSystemDna = path.join(dnaTemplateDir, 'system_dna.md');
    if (fs.existsSync(sourceSystemDna)) {
        if (!fs.existsSync(dnaTemplateDir)) {
            fs.mkdirSync(dnaTemplateDir, { recursive: true });
        }
        fs.copyFileSync(sourceSystemDna, targetSystemDna);
        log('system_dna.md 복사', true);
    } else {
        log('system_dna.md 복사', false, 'system_dna.md를 찾을 수 없습니다');
    }

    const sourceAdmin = path.join(kitRoot, 'antigravity', '2단계_관리자.md');
    const targetAdmin = path.join(agentRulesDir, '2단계_관리자.md');
    if (fs.existsSync(sourceAdmin)) {
        if (!fs.existsSync(agentRulesDir)) {
            fs.mkdirSync(agentRulesDir, { recursive: true });
        }
        fs.copyFileSync(sourceAdmin, targetAdmin);
        log('2단계_관리자.md 복사', true);
    } else {
        log('2단계_관리자.md 복사', false, 'antigravity/2단계_관리자.md를 찾을 수 없습니다');
    }

    // 7. Checks (warnings only)
    try {
        const clineCheck = spawnSync('cline', ['--version'], { shell: true, timeout: 20000 });
        if (clineCheck.status === 0) {
            log('cline 확인', true, clineCheck.stdout.toString().trim());
        } else {
            log('cline 확인', false, '`cline --version` 실패. README.md 참고');
        }
    } catch (e) {
        log('cline 확인', false, '`cline --version` 실행 실패. README.md 참고');
    }

    const telegramConfig = path.join(targetBase, 'telegram.json');
    const askTelegramPath = path.join(targetBase, 'tools', 'ask-telegram.js');
    if (fs.existsSync(telegramConfig)) {
        log('telegram.json 확인', true);
    } else {
        log('telegram.json 확인', false, `텔레그램을 쓰려면: node "${askTelegramPath}" setup`);
    }

    // 7-1. dna-kit.json (kitRoot + remote) for dna-handoff.js
    try {
        let remote = null;
        try {
            const r = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: kitRoot, encoding: 'utf8', timeout: 20000 });
            if (r.status === 0 && r.stdout.trim()) remote = r.stdout.trim();
        } catch (e) { /* remote stays null */ }
        fs.writeFileSync(path.join(targetBase, 'dna-kit.json'), JSON.stringify({ kitRoot, remote }, null, 2) + '\n', 'utf8');
        if (remote) {
            log('dna-kit.json 작성', true, remote);
        } else {
            log('dna-kit.json 작성', false, '키트의 git 원격(origin)을 찾지 못해 remote를 null로 기록했습니다');
        }
    } catch (e) {
        log('dna-kit.json 작성', false, e.message);
    }

    // 7-2. dna-host (multi-PC handoff)
    const hostFile = path.join(targetBase, 'dna-host');
    const hostsFile = path.join(targetBase, 'dna-hosts.json');
    const parseHost = (v) => {
        const m = /^[@＠](\d{1,2})\s+(\S.*)$/.exec(String(v).trim());
        const n = m ? parseInt(m[1], 10) : 0;
        return m && n >= 1 && n <= 99 ? { n, label: m[2].trim() } : null;
    };
    // 이 PC의 이름 -> 번호를 dna-hosts.json에 합친다 (다른 PC 항목은 그대로 둔다)
    const registerName = (n, label) => {
        try {
            if (/\s/.test(label)) {
                log('PC 이름 경고', false, '이름에 공백이 있으면 @이름 주소 지정이 되지 않습니다(@번호는 가능)');
                return;
            }
            let map = {};
            try {
                const o = JSON.parse(fs.readFileSync(hostsFile, 'utf8'));
                if (o && typeof o === 'object' && !Array.isArray(o)) map = o;
            } catch (e) { /* 없거나 깨졌으면 새로 시작 */ }
            map[label] = n;
            fs.writeFileSync(hostsFile, JSON.stringify(map, null, 2) + '\n', 'utf8');
        } catch (e) {
            log('dna-hosts.json 작성', false, e.message);
        }
    };
    // 터미널에서 한 줄 입력 받기 (동기)
    const askLine = (prompt) => {
        process.stdout.write(prompt);
        const buf = Buffer.alloc(1);
        const bytes = [];
        while (true) {
            let n = 0;
            try {
                n = fs.readSync(0, buf, 0, 1, null);
            } catch (e) {
                if (e.code === 'EAGAIN') continue;
                if (e.code === 'EOF') break;
                throw e;
            }
            if (n === 0) break;
            if (buf[0] === 10) break;
            bytes.push(buf[0]);
        }
        return Buffer.from(bytes).toString('utf8').replace(/\r$/, '').trim();
    };
    const hostHint = '여러 PC에서 인계를 쓰려면: node install.js --host "@1 노트북"';
    if (hostArg !== null) {
        const h = parseHost(hostArg);
        if (h) {
            fs.writeFileSync(hostFile, `@${h.n} ${h.label}\n`, 'utf8');
            log('dna-host 작성', true, `@${h.n} ${h.label}`);
            registerName(h.n, h.label);
        } else {
            log('dna-host 작성', false, `--host 형식이 올바르지 않습니다(예: --host "@1 노트북", 번호 1~99): ${hostArg}`);
        }
    } else if (fs.existsSync(hostFile)) {
        const content = (fs.readFileSync(hostFile, 'utf8').split(/\r?\n/).find((l) => l.trim()) || '').trim();
        log('dna-host 확인', true, content);
        const h = parseHost(content);
        if (h) registerName(h.n, h.label);
    } else if (process.stdin.isTTY) {
        let h = null;
        for (let attempt = 0; attempt < 2 && !h; attempt++) {
            const input = askLine('이 PC의 번호와 이름을 입력하세요 (예: @1 노트북, 빈칸이면 건너뜀): ');
            if (!input) break;
            h = parseHost(input);
            if (!h) console.log('형식이 올바르지 않습니다. "@<1~99> <이름>" 형태로 입력하세요.');
        }
        if (h) {
            fs.writeFileSync(hostFile, `@${h.n} ${h.label}\n`, 'utf8');
            log('dna-host 작성', true, `@${h.n} ${h.label}`);
            registerName(h.n, h.label);
        } else {
            log('dna-host 확인', false, hostHint);
        }
    } else {
        log('dna-host 확인', false, hostHint);
    }

    // 8. Print summary
    for (const line of results) {
        console.log(line);
    }
    process.exit(0);
}

main();