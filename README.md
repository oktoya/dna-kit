# dna-kit

Claude Code를 **지휘관(설계·판정)**으로, OpenRouter 무료 모델을 **작업자(코드 작성)**로, Sonnet을 **검수자**로 쓰는 AI 오케스트레이션 설정 키트입니다.

| 단계 | 담당 | 역할 |
|---|---|---|
| 1단계 | Claude Code (Opus) | 사용자와 대화, 설계, 지시서 작성, 최종 판정 |
| 3단계 | Cline CLI + OpenRouter 무료 모델 | 코드 작성 ($0) |
| 검수 | `reviewer` 에이전트 (Sonnet) | 리뷰·테스트·작은 수정 |
| 2단계(선택) | 안티그래비티 | 대형 작업의 분석·분해 |

**파워 모드 (기기별):** 채팅이나 텔레그램에 `풀파워 ON` / `중간파워 ON` / `약한파워 ON`이라고 입력해 바꿉니다. `파워?`로 현재 모드를 확인합니다. 설정은 `~/.claude/dna-mode`에 저장되며 기기마다 따로이고, 설정이 없으면 약입니다.

| 모드 | 코드 작성 | 검수 | 쓰는 곳 |
|---|---|---|---|
| 강 (풀파워) | `coder` 에이전트 (Sonnet) | Opus 메인 세션 | Claude 사용량 많음, 기기를 오래 켜 둘 필요 없음 |
| 중 (효율) | `coder` 에이전트 (Sonnet) | `reviewer` (Sonnet) | Claude 사용량 보통, 기기를 오래 켜 둘 필요 없음 |
| 약 | Cline + OpenRouter 무료 모델 | `reviewer` (Sonnet) | Claude 사용량 적음, Cline이 도는 동안 기기를 켜 둬야 함 |

외출 중 결정이 필요하면 **텔레그램**으로 번호 선택형 질문이 옵니다.

## 빠른 시작

| 상황 | 할 일 |
|---|---|
| **새 PC 처음 세팅** | 아래 1~5번 (설치·키 등록은 직접, 키트 설치는 Claude Code가) |
| **세팅된 PC에서 새 프로젝트** | `system_dna.md`를 프로젝트 루트에 복사하고, 프로젝트 `CLAUDE.md`에 프로젝트별 규칙 작성 ([7번](#7-새-프로젝트에-적용)) |
| **키트 업데이트 반영** | `cd ~/dna-kit && git pull && node install.js` |

> 🍎 맥북은 1~4번을 [맥북(macOS) 설정](#맥북macos-설정)으로 진행합니다. 5번부터는 같습니다.

---

## 1. 기본 프로그램 설치 (Windows)

| 프로그램 | 받는 곳 | 비고 |
|---|---|---|
| Node.js (LTS, 18 이상) | https://nodejs.org | 설치 후 `node -v`로 확인 |
| Git | https://git-scm.com | Git Bash 포함 설치 |
| VS Code | https://code.visualstudio.com | |
| Claude Code 확장 | VS Code 확장 탭에서 `Claude Code` 검색 | 게시자가 Anthropic인지 확인 후 설치·로그인 |

## 2. OpenRouter 계정·충전·키 발급

1. https://openrouter.ai 가입
2. **크레딧 $10 충전**: https://openrouter.ai/settings/credits → Add Credits → 크레딧 10 구매
   - 누적 구매 10 크레딧 이상이면 무료 모델 한도가 **하루 50회 → 1,000회** (분당 20회는 동일). 더 충전해도 더 늘지 않음
   - **Auto Top-Up은 꺼둠** (기본값 꺼짐)
   - 다른 PC에서 이미 충전한 계정이면 다시 충전할 필요 없음
3. **API 키 발급**: https://openrouter.ai/keys → Create
   - **Credit limit: $1 정도로 작게** — 실수로 유료 모델을 써도 피해가 여기서 멈춤
   - 생성 직후 **키가 한 번만 표시**되므로 바로 복사

## 3. Cline CLI 설치 및 OpenRouter 등록

```powershell
npm install -g cline
cline auth openrouter -k <키> -m nvidia/nemotron-3-ultra-550b-a55b:free
```

`Provider configured: openrouter (...)`가 나오면 성공입니다.

> ⚠️ **키 앞부분 중복 주의**: `<키>` 자리에 `sk-or-v1-...` 키 **전체**를 붙여넣습니다. 앞에 `sk-or-`를 또 붙이면 `Missing Authentication header` 오류가 납니다.
>
> ℹ️ `warn: ignoring extra certs ...` 경고는 무시해도 됩니다.

## 4. 동작 확인

```powershell
$null | cline -P openrouter -p -t 60 "한 단어로 대답해: 안녕"
```

답이 오면 정상입니다. `cline history`에서 비용이 `$0.00`인지 확인합니다.

> ⚠️ **무한 대기 주의**: 프로그램이 Cline을 실행할 때는 입력 통로를 닫아야 합니다. PowerShell은 앞에 `$null |`, Bash는 뒤에 `< /dev/null`.

**무료 모델이 사라졌을 때** — 현재 무료 + 도구 호출 지원 모델 확인 후, 3번의 `cline auth`를 `-m <모델ID>`로 다시 실행:

```powershell
node -e "fetch('https://openrouter.ai/api/v1/models').then(r=>r.json()).then(d=>d.data.filter(m=>m.id.endsWith(':free')&&(m.supported_parameters||[]).includes('tools')).forEach(m=>console.log(m.id,m.context_length)))"
```

## 5. dna-kit 설치

```powershell
git clone https://github.com/oktoya/dna-kit.git ~/dna-kit
```

그다음 Claude Code에게 **"dna-kit 설치해줘"**라고 하면 됩니다. (직접 하려면 PowerShell은 `node "$HOME\dna-kit\install.js"`, macOS·Git Bash는 `node ~/dna-kit/install.js`)

설치기가 하는 일:
- `~/.claude/CLAUDE.md`에 전역 지침 블록 설치 (기존 내용은 유지, 블록만 교체)
- `~/.claude/agents/reviewer.md` (Sonnet 검수자), `~/.claude/tools/ask-telegram.js` (텔레그램 도구), `~/.claude/tools/dna-handoff.js` (PC 간 작업 인계 도구) 복사
- `~/.claude/dna-kit.json` 작성, `--host "@1 노트북"`을 주면 `~/.claude/dna-host` 작성
- `~/.claude/dna-template/`에 DNA·안티그래비티 규칙 원본 복사
- `cline`, 텔레그램 설정 여부 점검

## 6. 텔레그램 연결 (선택, PC마다 1회)

1. 텔레그램에서 `@BotFather` 검색 → `/newbot` → 이름과 아이디 입력 → **토큰** 복사
   - 다른 용도(예: 앱 알림)로 쓰는 봇과 **별개의 봇**을 만듭니다.
   - 여러 PC는 봇 하나를 함께 씁니다(PC마다 `setup`은 같은 토큰으로). 여러 PC가 동시에 들을 수 있습니다 ([인계](#여러-pc에서-작업-이어서-하기-인계) 참고).
2. 터미널에서 실행하고 토큰을 붙여넣습니다 (토큰은 채팅에 붙여넣지 않습니다):
   ```powershell
   # Windows PowerShell (PowerShell은 ~ 를 node에 넘길 때 홈 폴더로 바꾸지 않습니다)
   node "$HOME\.claude\tools\ask-telegram.js" setup
   ```
   ```bash
   # macOS / Git Bash
   node ~/.claude/tools/ask-telegram.js setup
   ```
3. 안내에 따라 봇에게 `/start`를 보내면 연결 완료 메시지가 옵니다.

**사용법**
- 결정이 필요한 질문에 **10분** 동안 채팅창 답이 없으면 텔레그램으로 같은 질문이 옵니다. 번호로 답하고, `0`을 보내면 직접 입력할 수 있습니다.
- 사진(스크린샷)에 설명을 붙여 보내도 받습니다.
- 특정 메시지(예: Claude가 보낸 번호 붙은 사진)에 **답장**으로 지시하면 어느 메시지에 단 답장인지 함께 전달됩니다(`reply_to`). 다른 PC의 `[@N 라벨]` 메시지에 단 답장은 그 PC가 받습니다. Claude가 사진을 보낼 때는 `photo` 명령(1~10장, jpg/png)을 씁니다.
- 메시지를 수정해도 수정된 내용이 전달됩니다.
- 급하게 나갈 때는 텔레그램에 `외출모드`, 돌아와서는 `복귀` 또는 채팅창에 아무 말이나 하면 됩니다. `상태`를 보내면 진행 상황을 알려줍니다.
- **PC와 Claude Code 세션이 켜져 있어야 합니다.** 외출 시 절전 모드를 끄고, Claude Code 권한 모드는 자동 승인으로 둡니다 (권한 확인 창은 텔레그램으로 승인할 수 없습니다).

## 7. 새 프로젝트에 적용

1. 프로젝트 루트에 `system_dna.md`를 복사합니다 (`~/dna-kit/system_dna.md` 또는 `~/.claude/dna-template/system_dna.md`).
2. git 저장소가 아니면 `git init` 후 첫 커밋 (3단계가 파일을 자동으로 고치므로 되돌릴 수 있게). `.gitignore`에 `node_modules/`, 빌드 산출물, 실데이터 폴더를 넣습니다.
3. 프로젝트 `CLAUDE.md`에 **프로젝트별 규칙**을 적습니다. 예:
   ```markdown
   @system_dna.md

   ## 프로젝트별 규칙
   - 실데이터 폴더: `db/` (테스트·3단계 작업에서 절대 파일 생성 금지)
   - 문서 동기화: 변경마다 `CHANGELOG.md`의 [미배포]에 기록, 사용자에게 보이는 변경은 `docs/manual.md` 확인
   - 테스트 방법: `npm test`
   ```
4. 작업 기록 폴더 `orders/`는 첫 작업 때 자동으로 생깁니다.

## 여러 PC에서 작업 이어서 하기 (인계)

노트북·집 PC·사무실처럼 PC가 여러 대일 때 하던 작업을 다른 PC로 넘길 수 있습니다.

1. **PC마다 호스트 이름 등록**: `node ~/dna-kit/install.js`를 터미널에서 실행하면 이 PC의 번호와 이름을 물어봅니다(예 `@1 노트북`, PC마다 다른 번호 1~99, 이름은 공백 없이 권장). 묻지 않고 정하려면 `--host "@1 노트북"`. 다른 PC에서 이름을 정하거나 바꾸려면 그 PC에서 `git pull` 후 `node install.js`(또는 `--host`)를 다시 실행합니다. 이름은 `~/.claude/dna-host`에 저장되고 이 PC의 이름→번호가 `~/.claude/dna-hosts.json`에 합쳐집니다. `@이름`으로 다른 PC를 부르려면 그 PC의 이름을 이 PC의 `dna-hosts.json`(예 `{ "옥북에어": 1, "집PC": 2 }`)에 직접 적어 두세요(`@번호`는 적지 않아도 됩니다). 설치기가 `~/.claude/dna-kit.json`(키트 위치·원격 주소)도 함께 씁니다.
2. **프로젝트 폴더 등록**: PC마다 폴더 위치가 다르므로 `~/.claude/dna-projects.json`에 `{ "프로젝트이름": "/그 PC의 경로" }`를 적습니다. 폴더는 이름이 아니라 저장소 주소(remote)로 찾으므로(`node ~/.claude/tools/dna-handoff.js find-dir <id|latest>`) 키나 폴더 이름이 PC마다 달라도 됩니다. 없으면 인계받을 때 Claude Code가 물어보고 저장합니다.
3. **넘기기**: 작업하던 PC에서 `인계해` (받을 PC를 정하려면 `@2에 인계해`, 텔레그램은 `/handoff`). 푸시 안 한 커밋과 커밋하지 않은 변경까지 프로젝트 저장소의 `handoff/<시각>` 브랜치로 올라가고, 인계 기록(요약·남은 일·다음 할 일)은 dna-kit 저장소의 `handoffs` 브랜치에 남습니다. 이 PC의 브랜치는 그대로이고, 올린 커밋하지 않은 변경은 `git stash`에 보관되어 작업 폴더가 깨끗해집니다(나중에 pull이 막히지 않음). 이어서 하려면 `git stash pop`으로 되살리고, `--keep`을 주면 폴더에 그대로 둡니다.
4. **받기**: 다른 PC에서 `인계받아` (텔레그램은 `@2 인계받아` 또는 `/take`). 받는 PC의 작업 트리에 변경이 있으면 거절됩니다.

- **보관과 다시 받기**: 받은 뒤에도 원격 `handoff/<시각>` 브랜치는 7일(`DNA_HANDOFF_KEEP_DAYS`) 남아 있다가 다음 인계 때 자동 정리됩니다. 받은 PC가 고장 나면 다른 PC에서 `인계 다시 받아`(`take <id> --again`)로 인계 시점의 상태를 다시 받을 수 있습니다(그 뒤 한 작업은 포함되지 않음).
- **전달되는 것**: git으로 올라가는 것(푸시 안 한 커밋, 커밋하지 않은 변경, `orders/` 작업 파일), 작업의 파워 모드(작업 파일 `Power:` 줄).
- **전달되지 않는 것**: `.gitignore`된 파일, 로컬 DB, 환경 설정·키. 받은 변경은 모두 unstaged로 복원됩니다(내용은 같고 staged 구분만 사라짐).
- **텔레그램은 봇 하나를 공유**하고 보내는 메시지에 `[@1 노트북]`이 붙습니다. **여러 PC가 동시에 들을 수 있습니다.** 메시지 맨 앞에 `@2 `, `@집PC `(이름), `@all `을 붙이면 그 PC용이고, 주소가 없으면 듣는 모든 PC가 받습니다. 다른 PC 앞 메시지는 읽음 처리되지 않고 서버에 남아 그 PC가 가져가며, 약 6시간이 지나면 정리됩니다. 여러 PC가 질문에 답을 기다리고 있으면 질문 메시지에 텔레그램 **답장**으로 답하거나 `@번호 `를 붙이세요. 인계한 PC는 외출 모드를 해제하지 않고 "인계 후 대기" 상태로 듣기를 이어 가며, 자기 앞으로 온 메시지(`@번호`, `@이름`, `@all`)만 처리합니다. 주소 없는 메시지는 작업을 받은 PC가 처리합니다. 충돌(종료 코드 3)은 어떤 PC가 아직 옛 버전이라는 뜻이니 **모든 PC를 업데이트**(`git pull` 후 `node install.js`)하세요.
- **자동 받기**: `@2에 인계해`처럼 받을 PC를 지정했고 그 PC가 외출 모드(`listen`으로 듣는 중)이면, 약 30초 안에 `인계받아`를 입력하지 않아도 자동으로 받아 이어 갑니다(PC 이름이 있으면 `listen`이 옵션 없이 자동으로 확인하고, `--no-watch-handoff`로 끕니다). 단 `listen`으로 기다리는 세션만 해당하며, 채팅에서 쉬고 있는 세션은 깨울 수 없으니 그때는 `인계받아`를 입력하세요. dna-kit를 업데이트한 뒤에는 `node install.js`를 실행하고 새 Claude 세션을 시작해야 새 도구·규칙이 적용됩니다. 받을 PC를 지정하지 않은 인계는 자동으로 받지 않으니 `인계받아`를 입력하세요.
- 인계 기록은 dna-kit 저장소에 올라가므로 비밀값·키·비밀번호를 적지 않습니다. 저장소를 공개로 바꾸지 마세요.
- BotFather `/setcommands`에 `handoff`(인계해), `take`(인계받아)를 추가하면 텔레그램 명령 메뉴로 쓸 수 있습니다.

## 8. 사용 방법

- Claude Code와만 대화합니다. 작업을 요청하면 설계 → 지시서 → Cline 실행 → Sonnet 검수까지 진행되고, `[PASS]`와 요약으로 보고됩니다.
- 기록: 작업 하나당 `orders/<날짜-시간_작업명>.md` 하나. `## 요약`과 `## Review`만 읽어도 이력을 파악할 수 있습니다.
- 두 PC에서 같은 프로젝트를 쓰면 작업 전 `git pull`, 작업 후 커밋·push (Claude Code가 세션 시작 때 뒤처짐을 확인해 알려줍니다).
- 대화가 길어지면 작업이 끝날 때마다 `/clear`로 비우면 토큰이 절약됩니다 (규칙과 기록은 파일에 있습니다).

---

## 맥북(macOS) 설정

1~4번을 아래처럼 진행합니다. 터미널은 **응용 프로그램 → 유틸리티 → 터미널**(zsh).

**M1. 기본 프로그램 설치** — Homebrew 먼저 (이미 있으면 건너뜀):
```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```
설치 후 화면 마지막 **"Next steps"의 명령 2줄**(PATH 등록)을 실행하고 터미널을 껐다 켭니다.
```bash
brew install node git
brew install --cask visual-studio-code
```
- "명령어 라인 개발자 도구 설치" 창이 뜨면 **설치**. VS Code 첫 실행 경고는 **열기**.
- VS Code 확장 탭에서 `Claude Code`(게시자 Anthropic) 설치 후 로그인.

> ⚠️ Node.js를 nodejs.org `.pkg`로 설치했다면 `npm install -g`가 권한 오류(`EACCES`)를 냅니다. `sudo` 대신 `brew install node`로 다시 설치하세요.

**M2.** OpenRouter는 2번과 같습니다.

**M3. Cline CLI**
```bash
npm install -g cline
cline auth openrouter -k <키> -m nvidia/nemotron-3-ultra-550b-a55b:free
```
"확인되지 않은 개발자" 경고가 뜨면 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 허용** 후 다시 실행.

**M4. 동작 확인** — 맥은 뒤에 `< /dev/null`:
```bash
cline -P openrouter -p -t 60 "한 단어로 대답해: 안녕" < /dev/null
node -e 'fetch("https://openrouter.ai/api/v1/models").then(r=>r.json()).then(d=>d.data.filter(m=>m.id.endsWith(":free")&&(m.supported_parameters||[]).includes("tools")).forEach(m=>console.log(m.id,m.context_length)))'
```

| 항목 | Windows | macOS |
|---|---|---|
| 설치 | 각 사이트 설치 파일 | `brew install` |
| Cline 입력 통로 닫기 | 앞에 `$null \|` | 뒤에 `< /dev/null` |
| 전역 설정 위치 | `C:\Users\<사용자>\.claude\` | `~/.claude/` |
| 숨김 폴더 보기 | 탐색기 → 보기 → 숨긴 항목 | Finder `Cmd+Shift+.` |
| `.bat` 파일 | 실행 가능 | 실행 불가 |

---

## (선택) VS Code Cline 확장

키트에는 필요 없고, Cline을 직접 채팅으로 쓰고 싶을 때만 설치합니다 (CLI와 설정이 따로).
1. 확장 탭에서 `Cline` → 게시자 **saoudrizwan** 확인 후 설치
2. 로봇 아이콘 → **Bring my own API key** → Continue (Login to Cline은 누르지 않음)
3. Provider `OpenRouter`, 키 붙여넣기, Model 검색창을 비우고 `...:free` 모델 ID를 직접 입력
4. "Try ClinePass" 광고는 무시

## 참고: 비용과 주의

- 3단계(OpenRouter 무료 모델)는 **$0**. 요청 횟수 제한(하루 1,000회, 분당 20회)이 있고, Cline은 작업 하나에 요청을 여러 번 씁니다.
- 무료 모델 제공자는 입력을 학습에 쓸 수 있으니 민감한 데이터·키는 넣지 않습니다.
- 검수(Sonnet)는 Opus보다 사용량이 적습니다. 설계·대화는 Opus 메인 세션이 맡습니다.

## 키트 구조

```
dna-kit/
  README.md              이 문서
  install.js             설치기 (~/.claude/에 복사)
  system_dna.md          공통 DNA (프로젝트 루트에 복사해서 사용)
  global/
    CLAUDE.md            전역 지침 → ~/.claude/CLAUDE.md (블록 단위 설치)
    agents/reviewer.md   Sonnet 검수자 → ~/.claude/agents/
    tools/ask-telegram.js 텔레그램 도구 → ~/.claude/tools/
    tools/dna-handoff.js  PC 간 작업 인계 도구 → ~/.claude/tools/
  antigravity/
    2단계_관리자.md       (선택) 안티그래비티 행동지침 → 프로젝트 .agent/rules/
  orders/                키트 자체의 작업 기록
```
