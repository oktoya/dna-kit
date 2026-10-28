'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

const homeDir = process.env.DNA_KIT_HOME || os.homedir();
const configPath = path.join(homeDir, '.claude', 'telegram.json');
const apiBase = process.env.TELEGRAM_API_BASE || 'https://api.telegram.org';

function readConfig() {
    if (!fs.existsSync(configPath)) return null;
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

function writeConfig(config) {
    const dir = path.dirname(configPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
}

const statePath = path.join(homeDir, '.claude', 'telegram-state.json');
const hostPath = path.join(homeDir, '.claude', 'dna-host');

// 이 PC의 식별자: ~/.claude/dna-host 첫 비어 있지 않은 줄 "@<n> <label>" (n=1~99)
function readHost() {
    try {
        const line = fs.readFileSync(hostPath, 'utf8').split(/\r?\n/).map(l => l.trim()).find(l => l);
        if (!line) return null;
        const mt = /^@(\d{1,2})\s+(.+)$/.exec(line);
        if (!mt) return null;
        const n = parseInt(mt[1], 10);
        if (n < 1 || n > 99) return null;
        return { num: n, id: '@' + n, label: mt[2].trim() };
    } catch {
        return null;
    }
}

const host = readHost();

// 보내는 모든 메시지 앞에 PC 표시를 붙인다 (호스트가 없으면 그대로)
function tagText(text) {
    return host ? `[${host.id} ${host.label}] ${text}` : text;
}

const namesPath = path.join(homeDir, '.claude', 'dna-hosts.json');

// 이름 -> 번호 표 (~/.claude/dna-hosts.json, 설치기가 관리)
function readNameMap() {
    try {
        const o = JSON.parse(fs.readFileSync(namesPath, 'utf8'));
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch {
        return {};
    }
}

// 이름(대소문자 무시)을 번호로 바꾼다. 모르는 이름이면 null
function resolveName(name) {
    const key = name.toLowerCase();
    if (host && host.label.toLowerCase() === key) return host.num;
    const map = readNameMap();
    for (const k of Object.keys(map)) {
        const n = parseInt(map[k], 10);
        if (k.toLowerCase() === key && n >= 1 && n <= 99) return n;
    }
    return null;
}

// 맨 앞의 "@N" / "@all" / "@이름" 주소를 읽는다. 반환: { text, to }
function parseAddress(text) {
    const mt = /^[@＠]([^\s@＠]+)\s+/.exec(text);
    if (!mt) return { text, to: null };
    const word = mt[1];
    let to = null;
    if (/^all$/i.test(word)) to = '@all';
    else if (/^\d{1,2}$/.test(word)) to = '@' + parseInt(word, 10);
    else {
        const n = resolveName(word);
        if (n) to = '@' + n;
    }
    if (!to) return { text, to: null };
    return { text: text.slice(mt[0].length).trim(), to };
}

// 다른 PC 앞으로 온 메시지인가 (조용히 건너뛴다: 서버에 남겨 그 PC가 가져가게 한다)
function isForeign(to) {
    return !!(host && to && to !== '@all' && to !== host.id);
}

// 답장 대상 정보: 받은 메시지가 reply_to_message를 가지면 { message_id, text?, photo, from_bot }, 아니면 null
function replyInfo(m) {
    const rt = m && m.reply_to_message;
    if (!rt) return null;
    const out = { message_id: rt.message_id };
    const t = (rt.text || rt.caption || '').trim().slice(0, 300);
    if (t) out.text = t;
    out.photo = Array.isArray(rt.photo) && rt.photo.length > 0;
    out.from_bot = !!(rt.from && rt.from.is_bot);
    return out;
}

// 봇 메시지 맨 앞의 PC 표시 "[@N 라벨]" 에서 "@N"을 읽는다. 없으면 null
function hostTagOf(text) {
    const mt = /^\[(@\d{1,2})\s/.exec((text || '').trim());
    return mt ? mt[1] : null;
}

// 주소 없는 메시지가 PC 표시가 붙은 봇 메시지에 대한 답장이면 그 PC 앞으로 본다.
// 반환: { skip, to } (skip=true면 다른 PC 몫). hostObj는 이 PC({id}) 또는 null
function routeReply(m, addr, hostObj) {
    if (addr.to || !hostObj) return { skip: false, to: addr.to };
    const rt = m && m.reply_to_message;
    if (!rt || !(rt.from && rt.from.is_bot)) return { skip: false, to: addr.to };
    const tag = hostTagOf(rt.text || rt.caption || '');
    if (!tag) return { skip: false, to: addr.to };
    if (tag !== hostObj.id) return { skip: true, to: tag };
    return { skip: false, to: tag };
}

// 저장된 위치. 예전 형식 {offset:N}은 seen = N-1 로 읽는다
function readState() {
    try {
        const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        if (typeof st.seen === 'number') return { seen: st.seen };
        if (typeof st.offset === 'number') return { seen: st.offset - 1 };
        return null;
    } catch {
        return null;
    }
}

function writeState(offset) {
    try {
        const dir = path.dirname(statePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(statePath, JSON.stringify({ offset }), { encoding: 'utf8', mode: 0o600 });
    } catch {
        // 저장 실패는 무시한다
    }
}

// 이 PC가 처리한 가장 큰 update_id 저장
function writeSeen(seen) {
    try {
        const dir = path.dirname(statePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(statePath, JSON.stringify({ seen }), { encoding: 'utf8', mode: 0o600 });
    } catch {
        // 저장 실패는 무시한다
    }
}

// setup 전용: --resume이면 저장된 위치부터, 없으면 기존처럼 쌓인 메시지를 버린다
async function startOffset(token) {
    if (process.argv.includes('--resume')) {
        const st = readState();
        if (st) return st.seen + 1;
    }
    const off = await ignoreOldMessages(token);
    if (off > 0) writeState(off);
    return off;
}

// 24시간보다 오래된 메시지인지 (--resume으로 오래된 대화를 재생하지 않기 위해)
function isTooOld(m) {
    return typeof m.date === 'number' && Date.now() / 1000 - m.date > 86400;
}

// listen/ask는 "엿보기" 폴링: 서버에 offset 확인을 보내지 않고 timeout 0으로 주기적으로 읽는다.
// 다른 PC 앞으로 온 메시지를 읽음 처리해 버리지 않기 위해서다.
const POLL_MS = parseInt(process.env.DNA_TG_POLL_MS, 10) > 0 ? parseInt(process.env.DNA_TG_POLL_MS, 10) : 3000;
const ALLOWED = ['message', 'edited_message'];
const pollCtx = { ups: [], seen: 0 };

async function peekUpdates(token) {
    const ups = await callApi('getUpdates', { timeout: 0, allowed_updates: ALLOWED }, token);
    return ups.slice().sort((x, y) => x.update_id - y.update_id);
}

// 서버에 쌓인 메시지가 텔레그램 한도(100개, 24시간)에 닿지 않게 오래된 것을 정리한다.
// 6시간 넘은 앞쪽 메시지, 또는 90개 이상 쌓였으면 가장 오래된 40개를 확인 처리한다.
// 이 PC가 아직 처리하지 않은 것(seen 초과)은 건드리지 않는다.
async function cleanupBacklog(token, ups, seen) {
    try {
        if (!ups || !ups.length) return;
        const nowSec = Date.now() / 1000;
        let upTo = 0;
        for (const u of ups) {
            const m = u.message || u.edited_message;
            const d = m ? (m.edit_date || m.date) : null;
            if (typeof d === 'number' && nowSec - d > 6 * 3600) upTo = u.update_id;
            else break;
        }
        if (ups.length >= 90) upTo = Math.max(upTo, ups[39].update_id);
        upTo = Math.min(upTo, seen);
        if (upTo <= 0) return;
        await callApi('getUpdates', { offset: upTo + 1, limit: 1, timeout: 0, allowed_updates: ALLOWED }, token);
    } catch {
        // 정리 실패는 무시한다
    }
}

// listen/ask 시작 위치: --resume이면 저장된 seen, 아니면 지금 쌓인 메시지는 무시
async function initSeen(token) {
    if (process.argv.includes('--resume')) {
        const st = readState();
        if (st) return st.seen;
    }
    const ups = await peekUpdates(token);
    const seen = ups.length ? ups[ups.length - 1].update_id : 0;
    if (ups.length) writeSeen(seen);
    await cleanupBacklog(token, ups, seen);
    return seen;
}

async function exitOk(token) {
    await cleanupBacklog(token, pollCtx.ups, pollCtx.seen);
    process.exit(0);
}

function sleepPoll() {
    let w = POLL_MS;
    if (deadline) w = Math.min(w, Math.max(0, deadline - Date.now()));
    return new Promise(r => setTimeout(r, w));
}

// 전체 마감 시각(ms, 0이면 무제한). 재시도 중에도 지키기 위해 전역으로 둔다
let deadline = 0;

async function callApi(method, params, token) {
    const url = `${apiBase}/bot${token}/${method}`;
    let apiErr = null;
    let conflict = false;
    let conflictSince = 0;
    while (true) {
        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(params)
            });
            const data = await res.json();
            if (data.ok) return data.result;
            apiErr = new Error(data.description || 'API error');
            conflict = data.error_code === 409;
            throw apiErr;
        } catch (e) {
            if (e === apiErr) {
                // 요청이 겹치거나 옛 버전(롱폴링) PC가 있으면 Conflict(409)가 온다: 1~3초 뒤 재시도, 60초 계속되면 포기
                if (method === 'getUpdates' && (conflict || /Conflict/i.test(e.message))) {
                    if (!conflictSince) conflictSince = Date.now();
                    if (Date.now() - conflictSince >= 60000) {
                        console.log(JSON.stringify({ conflict: true }));
                        process.exit(3);
                    }
                    if (deadline && Date.now() >= deadline) {
                        console.log(JSON.stringify({ timeout: true }));
                        process.exit(2);
                    }
                    await new Promise(r => setTimeout(r, 1000 + Math.random() * 2000));
                    continue;
                }
                throw e; // API 오류는 재시도 없이 전달
            }
            console.error(`API ${method} 오류: ${e.message}. 5초 후 재시도...`);
            let wait = 5000;
            if (deadline) {
                const left = deadline - Date.now();
                if (left <= 0) {
                    console.log(JSON.stringify({ timeout: true }));
                    process.exit(2);
                }
                wait = Math.min(wait, left);
            }
            await new Promise(r => setTimeout(r, wait));
        }
    }
}

function messageText(m) {
    return (m.text || m.caption || '').trim();
}

async function downloadPhoto(token, m) {
    try {
        if (!Array.isArray(m.photo) || m.photo.length === 0) return null;
        const file_id = m.photo[m.photo.length - 1].file_id;
        const f = await callApi('getFile', { file_id }, token);
        const res = await fetch(`${apiBase}/file/bot${token}/${f.file_path}`);
        if (!res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        const dest = path.join(os.tmpdir(), 'tg-' + Date.now() + path.extname(f.file_path || '.jpg'));
        fs.writeFileSync(dest, buf);
        return dest;
    } catch {
        return null;
    }
}

function sendMessage(token, chatId, text) {
    const truncated = tagText(text).slice(0, 4000);
    return callApi('sendMessage', { chat_id: chatId, text: truncated }, token);
}

async function getUpdates(token, offset, timeout = 50) {
    return callApi('getUpdates', { offset, timeout, allowed_updates: ['message', 'edited_message'] }, token);
}

async function ignoreOldMessages(token) {
    const updates = await getUpdates(token, -1, 0);
    if (updates.length > 0) {
        return updates[updates.length - 1].update_id + 1;
    }
    return 0;
}

function parseTimeoutSec() {
    const i = process.argv.indexOf('--timeout');
    const n = i >= 0 ? parseInt(process.argv[i + 1], 10) : 0;
    return n > 0 ? n : 0;
}

// 남은 시간에 맞춰 롱폴링 시간을 줄인다
function pollSec(timeoutSec, startTime) {
    if (!timeoutSec) return 50;
    const left = Math.ceil((timeoutSec * 1000 - (Date.now() - startTime)) / 1000);
    return Math.max(1, Math.min(50, left));
}

function createRl() {
    return readline.createInterface({ input: process.stdin, output: process.stdout });
}

function question(rl, prompt) {
    return new Promise(resolve => rl.question(prompt, resolve));
}

function readStdin() {
    return new Promise((resolve, reject) => {
        let data = '';
        process.stdin.setEncoding('utf8');
        process.stdin.on('data', chunk => data += chunk);
        process.stdin.on('end', () => resolve(data.trim()));
        process.stdin.on('error', reject);
    });
}
async function cmdSetup() {
    const rl = createRl();
    const token = await question(rl, '봇 토큰을 입력하세요: ');
    rl.close();

    const me = await callApi('getMe', {}, token);
    console.log(`봇: @${me.username}`);

    console.log(`텔레그램에서 @${me.username} 에게 /start 를 보내세요 (5분 대기)`);

    deadline = Date.now() + 300000;
    let offset = await startOffset(token);
    const startTime = Date.now();
    const timeout = 300000;

    while (true) {
        if (Date.now() - startTime > timeout) {
            console.log(JSON.stringify({ timeout: true }));
            process.exit(2);
        }
        const updates = await getUpdates(token, offset, 50);
        for (const u of updates) {
            offset = u.update_id + 1;
            writeState(offset);
            if (u.message && u.message.text) {
                const chatId = String(u.message.chat.id);
                writeConfig({ token, chatId, botUsername: me.username });
                await sendMessage(token, chatId, '✅ 연결 완료. 이 대화방으로 결정 요청을 보냅니다.');
                console.log('설정 완료');
                process.exit(0);
            }
        }
    }
}

async function cmdAsk() {
    const config = readConfig();
    if (!config) {
        console.error(`설정이 없습니다. 먼저 실행: node "${path.resolve(__filename)}" setup`);
        process.exit(1);
    }

    let input;
    try {
        input = await readStdin();
        input = JSON.parse(input);
    } catch {
        console.error('잘못된 JSON 입력');
        process.exit(1);
    }

    if (!input.question) {
        console.error('question 필드가 필요합니다');
        process.exit(1);
    }

    const project = input.project ? ` [${input.project}]` : '';
    const options = input.options || [];
    let message = `🤖${project} 결정이 필요합니다\n\n${input.question}\n\n`;

    if (options.length > 0) {
        options.forEach((opt, i) => {
            message += `${i + 1}. ${opt}\n`;
        });
        message += '0. 직접 입력\n\n번호로 답해 주세요.';
    } else {
        message += '답을 입력해 주세요.';
    }

    deadline = parseTimeoutSec() ? Date.now() + parseTimeoutSec() * 1000 : 0;
    let seen = await initSeen(config.token);
    // 이 질문과 그에 딸린 안내 메시지의 id: 이들에 대한 텔레그램 답장은 주소와 관계없이 이 PC 몫이다
    const myMsgIds = new Set();
    const say = async text => {
        const sent = await sendMessage(config.token, config.chatId, text);
        if (sent && sent.message_id) myMsgIds.add(sent.message_id);
        return sent;
    };
    await say(message);
    const timeoutSec = parseTimeoutSec();
    const startTime = Date.now();
    let awaitingFree = false;

    while (true) {
        if (timeoutSec > 0 && Date.now() - startTime > timeoutSec * 1000) {
            console.log(JSON.stringify({ timeout: true }));
            process.exit(2);
        }
        const updates = await peekUpdates(config.token);
        pollCtx.ups = updates;
        for (const u of updates) {
            if (u.update_id <= seen) continue;
            seen = u.update_id;
            pollCtx.seen = seen;
            writeSeen(seen);
            const m = u.message || u.edited_message;
            if (!m || !(messageText(m) || m.photo)) continue;
            if (String(m.chat.id) !== String(config.chatId)) continue;
            if (isTooOld(m)) continue;

            const addr = parseAddress(messageText(m));
            const rt = m.reply_to_message;
            let forMe = false;
            const route = routeReply(m, addr, host);
            let tagged = false;
            if (rt && myMsgIds.has(rt.message_id)) forMe = true;
            else if (rt && host && !addr.to && route.to === host.id) { forMe = true; tagged = true; }
            else if (rt && rt.from && rt.from.is_bot) continue; // 다른 봇 메시지(다른 PC의 질문)에 대한 답장
            if (!forMe && isForeign(addr.to)) continue;
            const text = addr.text;
            const ri = replyInfo(m);
            // 자유 입력 출력 헬퍼
            const sendFreeInput = async (freeText, photo) => {
                const out = { choice: 0, text: freeText };
                if (photo) out.photo = photo;
                if (addr.to) out.to = addr.to;
                else if (tagged) out.to = route.to;
                if (ri) out.reply_to = ri;
                if (u.edited_message) out.edited = true;
                await say('✅ 입력 내용으로 진행합니다.');
                console.log(JSON.stringify(out));
                await exitOk(config.token);
            };

            if (m.photo || awaitingFree || tagged) {
                const photo = await downloadPhoto(config.token, m);
                await sendFreeInput(text, photo);
            }
            if (options.length > 0) {
                // 0 뒤에 텍스트가 오는 경우: "0 내용" 또는 "0\n내용"
                const m0 = /^0\s+([\s\S]+)$/.exec(text);
                if (m0) {
                    const freeText = m0[1].trim();
                    if (freeText) {
                        const photo = m.photo ? await downloadPhoto(config.token, m) : null;
                        await sendFreeInput(freeText, photo);
                    }
                    // freeText가 비어있으면 아래 bare 0 로직으로 넘어감
                }
                const num = /^\d+$/.test(text) ? parseInt(text, 10) : -1;
                if (num >= 1 && num <= options.length) {
                    await say(`✅ ${num}번으로 진행합니다.`);
                    const out = { choice: num, text: options[num - 1] };
                    if (addr.to) out.to = addr.to;
                    if (ri) out.reply_to = ri;
                    if (u.edited_message) out.edited = true;
                    console.log(JSON.stringify(out));
                    await exitOk(config.token);
                }
                if (num === 0) {
                    awaitingFree = true;
                    await say('✏️ 내용을 입력해 주세요.');
                    continue;
                }
                // 숫자가 아닌 텍스트 → 즉시 자유 입력으로 처리
                if (num === -1) {
                    const photo = m.photo ? await downloadPhoto(config.token, m) : null;
                    await sendFreeInput(text, photo);
                }
                await say(`번호(0~${options.length})로 다시 보내주세요.`);
            } else {
                await say('✅ 입력 내용으로 진행합니다.');
                const out = { choice: 0, text: text };
                if (addr.to) out.to = addr.to;
                if (ri) out.reply_to = ri;
                if (u.edited_message) out.edited = true;
                console.log(JSON.stringify(out));
                await exitOk(config.token);
            }
        }
        await cleanupBacklog(config.token, updates, seen);
        await sleepPoll();
    }
}
// 인계 자동 확인: 이 PC에 이름(dna-host)이 있으면 listen이 기본으로 같은 폴더의 dna-handoff.js check를 주기적으로 실행한다.
// 끄려면 --no-watch-handoff (--watch-handoff는 옛 규칙 호환용으로 받기만 하고 아무 일도 하지 않는다)
const WATCH_MS = parseInt(process.env.DNA_HANDOFF_WATCH_MS, 10) > 0 ? parseInt(process.env.DNA_HANDOFF_WATCH_MS, 10) : 30000;
let lastWatch = 0;

function checkHandoff() {
    lastWatch = Date.now();
    try {
        const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, 'dna-handoff.js'), 'check'], {
            encoding: 'utf8', timeout: 20000, env: process.env
        });
        if (r.status === 0 && r.stdout) return JSON.parse(r.stdout);
    } catch {
        // 확인 실패는 무시하고 계속한다
    }
    return null;
}

async function cmdListen() {
    const config = readConfig();
    if (!config) {
        console.error(`설정이 없습니다. 먼저 실행: node "${path.resolve(__filename)}" setup`);
        process.exit(1);
    }

    deadline = parseTimeoutSec() ? Date.now() + parseTimeoutSec() * 1000 : 0;
    let seen = await initSeen(config.token);
    const timeoutSec = parseTimeoutSec();
    const startTime = Date.now();
    const watch = !process.argv.includes('--no-watch-handoff') && !!host;

    while (true) {
        if (timeoutSec > 0 && Date.now() - startTime > timeoutSec * 1000) {
            console.log(JSON.stringify({ timeout: true }));
            process.exit(2);
        }
        if (watch && Date.now() - lastWatch >= WATCH_MS) {
            const rec = checkHandoff();
            if (rec) {
                console.log(JSON.stringify({ handoff: rec }));
                await exitOk(config.token);
            }
        }
        const updates = await peekUpdates(config.token);
        pollCtx.ups = updates;
        for (const u of updates) {
            if (u.update_id <= seen) continue;
            seen = u.update_id;
            pollCtx.seen = seen;
            writeSeen(seen);
            const m = u.message || u.edited_message;
            if (!m || !(messageText(m) || m.photo)) continue;
            if (String(m.chat.id) !== String(config.chatId)) continue;
            if (isTooOld(m)) continue;
            const addr = parseAddress(messageText(m));
            const route = routeReply(m, addr, host);
            if (route.skip) continue;
            if (isForeign(route.to)) continue;
            const photo = await downloadPhoto(config.token, m);
            const out = { text: addr.text };
            if (photo) out.photo = photo;
            if (route.to) out.to = route.to;
            const ri = replyInfo(m);
            if (ri) out.reply_to = ri;
            if (u.edited_message) out.edited = true;
            console.log(JSON.stringify(out));
            await exitOk(config.token);
        }
        await cleanupBacklog(config.token, updates, seen);
        await sleepPoll();
    }
}

async function cmdSend() {
    const config = readConfig();
    if (!config) {
        console.error(`설정이 없습니다. 먼저 실행: node "${path.resolve(__filename)}" setup`);
        process.exit(1);
    }

    const text = await readStdin();
    if (!text) process.exit(1);
    await sendMessage(config.token, config.chatId, text);
    process.exit(0);
}

// photo 명령: 파일 목록을 검증한다. 반환: 오류 문자열 또는 null
function checkPhotoFiles(files) {
    if (!Array.isArray(files) || files.length === 0) return 'files 배열이 필요합니다';
    if (files.length > 10) return '사진은 최대 10장까지 보낼 수 있습니다';
    for (const f of files) {
        if (typeof f !== 'string' || !/\.(jpe?g|png|webp)$/i.test(f)) return `지원하지 않는 파일 형식(jpg/png): ${f}`;
        if (!fs.existsSync(f)) return `파일이 없습니다: ${f}`;
    }
    return null;
}

// 앨범 캡션: 모든 장에 PC 표시와 순번을 붙인다. 첫 장은 전체 캡션(첫 줄 뒤에 (1/n)), 나머지는 첫 줄만
function albumCaptions(caption, n, tagFn) {
    const lines = String(caption || '').split(/\r?\n/);
    const first = lines[0];
    const out = [];
    for (let k = 1; k <= n; k++) {
        if (k === 1) {
            lines[0] = (first + ` (1/${n})`).trim();
            out.push(tagFn(lines.join("\n")).slice(0, 1024));
        } else {
            out.push(tagFn((first.slice(0, 200) + ` (${k}/${n})`).trim()).slice(0, 1024));
        }
    }
    return out;
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// multipart 업로드. 오류에 URL(토큰)이 들어가지 않도록 메시지를 직접 만든다
async function uploadApi(method, form, token) {
    let res;
    try {
        res = await fetch(`${apiBase}/bot${token}/${method}`, { method: 'POST', body: form });
    } catch {
        throw new Error(`API ${method} 연결 실패`);
    }
    let data;
    try { data = await res.json(); } catch { throw new Error(`API ${method} 응답을 읽을 수 없습니다`); }
    if (!data.ok) throw new Error(data.description || 'API error');
    return data.result;
}

function fileBlob(f) {
    return new Blob([fs.readFileSync(f)], { type: MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
}

async function cmdPhoto() {
    const config = readConfig();
    if (!config) {
        console.error(`설정이 없습니다. 먼저 실행: node "${path.resolve(__filename)}" setup`);
        process.exit(1);
    }
    let input;
    try {
        input = JSON.parse(await readStdin());
    } catch {
        console.error('잘못된 JSON 입력');
        process.exit(1);
    }
    const err = checkPhotoFiles(input.files);
    if (err) {
        console.error(err);
        process.exit(1);
    }
    const files = input.files;
    const caption = tagText(String(input.caption || '')).slice(0, 1024);
    const form = new FormData();
    form.append('chat_id', String(config.chatId));
    let result;
    if (files.length === 1) {
        form.append('caption', caption);
        form.append('photo', fileBlob(files[0]), path.basename(files[0]));
        result = [await uploadApi('sendPhoto', form, config.token)];
    } else {
        const caps = albumCaptions(String(input.caption || ''), files.length, tagText);
        const media = files.map((f, i) => {
            const item = { type: 'photo', media: `attach://file${i}`, caption: caps[i] };
            form.append(`file${i}`, fileBlob(f), path.basename(f));
            return item;
        });
        form.append('media', JSON.stringify(media));
        result = await uploadApi('sendMediaGroup', form, config.token);
    }
    console.log(JSON.stringify({ ok: true, message_ids: result.map(r => r.message_id) }));
    process.exit(0);
}

function cmdWhoami() {
    const out = host ? { host: host.id, label: host.label } : { host: null };
    const names = readNameMap();
    if (Object.keys(names).length) out.names = names;
    console.log(JSON.stringify(out));
    process.exit(0);
}

function printUsage() {
    console.error(`사용법:
  node ask-telegram.js setup
  node ask-telegram.js ask    [--timeout <sec>] [--resume]   (JSON on stdin)
  node ask-telegram.js listen [--timeout <sec>] [--resume] [--no-watch-handoff]
                                                   (이 PC에 이름이 있으면 인계 자동 확인이 기본; --watch-handoff는 기본값이라 생략 가능)
  node ask-telegram.js send                       (text on stdin)
  node ask-telegram.js photo                      (JSON on stdin: {"caption":"..","files":["a.jpg","b.png"]}, 1~10장, jpg/png)
  node ask-telegram.js whoami                     (이 PC의 ~/.claude/dna-host 표시)
listen/ask 출력에는 답장한 메시지가 있으면 reply_to({message_id,text,photo,from_bot})가 붙을 수 있다
종료 코드: 0 정상, 1 오류, 2 시간 초과, 3 옛 버전(롱폴링) PC와 60초 넘게 충돌({"conflict":true}) — 그 PC의 dna-kit를 업데이트`);
}

async function main() {
    const cmd = process.argv[2];
    if (!cmd) { printUsage(); process.exit(1); }

    try {
        switch (cmd) {
            case 'setup': await cmdSetup(); break;
            case 'ask': await cmdAsk(); break;
            case 'listen': await cmdListen(); break;
            case 'send': await cmdSend(); break;
            case 'photo': await cmdPhoto(); break;
            case 'whoami': cmdWhoami(); break;
            default: printUsage(); process.exit(1);
        }
    } catch (e) {
        console.error('오류:', e.message);
        process.exit(1);
    }
}

if (require.main === module) main();
else module.exports = { replyInfo, hostTagOf, routeReply, checkPhotoFiles, albumCaptions };