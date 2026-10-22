'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

function main() {
    const args = process.argv.slice(2);
    let homeDir = os.homedir();

    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--home' && i + 1 < args.length) {
            homeDir = args[i + 1];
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

    // 8. Print summary
    for (const line of results) {
        console.log(line);
    }
    process.exit(0);
}

main();