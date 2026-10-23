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

function readState() {
    try {
        const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        return typeof st.offset === 'number' ? st : null;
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

// --resume이면 저장된 위치부터, 없으면 기존처럼 쌓인 메시지를 버린다
async function startOffset(token) {
    if (process.argv.includes('--resume')) {
        const st = readState();
        if (st) return st.offset;
    }
    const off = await ignoreOldMessages(token);
    if (off > 0) writeState(off);
    return off;
}

// 24시간보다 오래된 메시지인지 (--resume으로 오래된 대화를 재생하지 않기 위해)
function isTooOld(m) {
    return typeof m.date === 'number' && Date.now() / 1000 - m.date > 86400;
}

// 전체 마감 시각(ms, 0이면 무제한). 재시도 중에도 지키기 위해 전역으로 둔다
let deadline = 0;

async function callApi(method, params, token) {
    const url = `${apiBase}/bot${token}/${method}`;
    let apiErr = null;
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
            throw apiErr;
        } catch (e) {
            if (e === apiErr) throw e; // API 오류는 재시도 없이 전달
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
    const truncated = text.slice(0, 4000);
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
    let offset = await startOffset(config.token);
    await sendMessage(config.token, config.chatId, message);
    const timeoutSec = parseTimeoutSec();
    const startTime = Date.now();
    let awaitingFree = false;

    while (true) {
        if (timeoutSec > 0 && Date.now() - startTime > timeoutSec * 1000) {
            console.log(JSON.stringify({ timeout: true }));
            process.exit(2);
        }
        const updates = await getUpdates(config.token, offset, pollSec(timeoutSec, startTime));
        for (const u of updates) {
            offset = u.update_id + 1;
            writeState(offset);
            const m = u.message || u.edited_message;
            if (!m || !(messageText(m) || m.photo)) continue;
            if (String(m.chat.id) !== String(config.chatId)) continue;
            if (isTooOld(m)) continue;

            const text = messageText(m);
            if (m.photo || awaitingFree) {
                const photo = await downloadPhoto(config.token, m);
                const out = { choice: 0, text: text };
                if (photo) out.photo = photo;
                if (u.edited_message) out.edited = true;
                await sendMessage(config.token, config.chatId, '✅ 입력 내용으로 진행합니다.');
                console.log(JSON.stringify(out));
                process.exit(0);
            }
            if (options.length > 0) {
                const num = /^\d+$/.test(text) ? parseInt(text, 10) : -1;
                if (num >= 1 && num <= options.length) {
                    await sendMessage(config.token, config.chatId, `✅ ${num}번으로 진행합니다.`);
                    const out = { choice: num, text: options[num - 1] };
                    if (u.edited_message) out.edited = true;
                    console.log(JSON.stringify(out));
                    process.exit(0);
                }
                if (num === 0) {
                    awaitingFree = true;
                    await sendMessage(config.token, config.chatId, '✏️ 내용을 입력해 주세요.');
                    continue;
                }
                await sendMessage(config.token, config.chatId, `번호(0~${options.length})로 다시 보내주세요.`);
            } else {
                await sendMessage(config.token, config.chatId, '✅ 입력 내용으로 진행합니다.');
                const out = { choice: 0, text: text };
                if (u.edited_message) out.edited = true;
                console.log(JSON.stringify(out));
                process.exit(0);
            }
        }
    }
}
async function cmdListen() {
    const config = readConfig();
    if (!config) {
        console.error(`설정이 없습니다. 먼저 실행: node "${path.resolve(__filename)}" setup`);
        process.exit(1);
    }

    deadline = parseTimeoutSec() ? Date.now() + parseTimeoutSec() * 1000 : 0;
    let offset = await startOffset(config.token);
    const timeoutSec = parseTimeoutSec();
    const startTime = Date.now();

    while (true) {
        if (timeoutSec > 0 && Date.now() - startTime > timeoutSec * 1000) {
            console.log(JSON.stringify({ timeout: true }));
            process.exit(2);
        }
        const updates = await getUpdates(config.token, offset, pollSec(timeoutSec, startTime));
        for (const u of updates) {
            offset = u.update_id + 1;
            writeState(offset);
            const m = u.message || u.edited_message;
            if (!m || !(messageText(m) || m.photo)) continue;
            if (String(m.chat.id) !== String(config.chatId)) continue;
            if (isTooOld(m)) continue;
            const photo = await downloadPhoto(config.token, m);
            const out = { text: messageText(m) };
            if (photo) out.photo = photo;
            if (u.edited_message) out.edited = true;
            console.log(JSON.stringify(out));
            process.exit(0);
        }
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

function printUsage() {
    console.error(`사용법:
  node ask-telegram.js setup
  node ask-telegram.js ask    [--timeout <sec>] [--resume]   (JSON on stdin)
  node ask-telegram.js listen [--timeout <sec>] [--resume]
  node ask-telegram.js send                       (text on stdin)`);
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
            default: printUsage(); process.exit(1);
        }
    } catch (e) {
        console.error('오류:', e.message);
        process.exit(1);
    }
}

main();