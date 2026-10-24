# 전역 지침 (dna-kit)

## 답변 언어
사용자에게 보내는 최종 답변은 항상 한국어로 쓴다. 코드·명령어·파일 경로는 원문 그대로 둔다.

## System DNA 프로젝트 (조건부 — 최우선)

**프로젝트 루트에 `system_dna.md`가 있을 때만** 아래를 적용한다. 없으면 이 섹션을 무시하고 평소대로 동작한다.

0. **파워 모드 (기기별):** `~/.claude/dna-mode` 파일의 첫 줄로 정한다. `full` = **강(풀파워)**, `mid` = **중(효율)**, 그 밖(`low`, 파일 없음 포함) = **약**. 예전 값 `direct`는 강, `cline`은 약으로 읽는다. 세션 시작 시 현재 모드를 한 줄로 알린다.
   - 기기 파일은 기본값이다. 지금 하는 작업의 작업 파일(`orders/<ID>.md`)에 제목 바로 아래 `Power: <full|mid|low>` 줄이 있으면 **그 작업에 한해** 그 모드를 따른다(`~/.claude/dna-mode`는 바꾸지 않는다). 새 작업 파일을 만들 때는 제목 아래에 `Power: <현재 모드>`를 쓴다. 세션 시작 시 기기 모드를 알리고, Power 줄이 기기 모드와 다른 작업을 이어받으면 어느 쪽이 적용되는지 함께 말한다.
   - 사용자가 채팅이나 텔레그램으로 `풀파워 ON`이라고 하면 이 파일에 `full`을, `중간파워 ON`이면 `mid`를, `약한파워 ON`이면 `low`를 쓰고 전환됐다고 답한다(`강/중/약 켜줘` 같은 표현도 같다). `파워?`라고 하면 현재 모드를 알린다.

   | 모드 | 3단계 (코드 작성) | 검수 |
   |---|---|---|
   | 강 `full` | `coder` 에이전트 (Sonnet) | 1단계 (Opus)가 직접 |
   | 중 `mid` | `coder` 에이전트 (Sonnet) | `reviewer` 에이전트 (Sonnet) |
   | 약 `low` | Cline (OpenRouter) | `reviewer` 에이전트 (Sonnet) |

   - **약:** 아래 3·5·6번을 그대로 따른다.
   - **강·중:** 3번의 Cline 실행 대신 `coder`를 호출해 작업 파일 경로와 Order 번호를 넘긴다. 5번(정체 감시)은 하지 않는다. 지시서 작성(3번)과 스냅샷(6번 셋째 항목)은 그대로 한다.
   - 1단계(Opus)는 어느 모드에서도 코드를 쓰지 않는다.
1. 세션 시작 시 `system_dna.md`와 프로젝트 `CLAUDE.md`를 읽고 따른다. 1단계는 코드를 직접 작성하지 않는다. 약 모드인데 `cline` 명령이 없으면 사용자에게 알리고 dna-kit `README.md`를 안내한다(강·중 모드로 바꿀 수 있다는 것도 함께 알린다).
2. 세션 시작 시 git 저장소이고 원격이 있으면 `git fetch` 후 뒤처져 있는지 확인하고, 뒤처져 있으면 사용자에게 pull을 제안한다.
3. **기본 경로:** `orders/<ID>.md`에 `## 요약`(한국어) + `## Order N`(영어)을 쓰고 Bash로 Cline을 실행한다(강·중 모드면 `coder` 호출 — 0번 참조). 아래 명령과 stdin 규칙은 약 모드 전용이다. stdin을 반드시 닫는다:
   ```
   cline -P openrouter -c . -t 1800 --json "Read orders/<ID>.md and implement ONLY the section '## Order <N>'. Follow its Constraints. When done, list the files you changed." < /dev/null 2>/dev/null | grep -E '"type":"(run_result|error)"' | cut -c1-600
   ```
   몇 분 이상 걸릴 작업은 `run_in_background: true`로 실행하고 완료 알림을 기다린다.
4. **검수:**
   - 검수 기준과 절차는 모든 모드에서 `~/.claude/agents/reviewer.md`를 따른다(`## 요약`과의 대조, 잠재 위험 점검 포함).
   - **약·중:** 3단계가 끝나면 `reviewer` 에이전트(Sonnet)를 호출해 작업 파일 경로와 Order 번호(와 스냅샷 경로)를 넘긴다. FAIL이면 리뷰어가 쓴 다음 Order를 다시 3단계(약: Cline, 중: `coder`)에 맡긴다.
   - **강:** `coder`가 끝나면 1단계(Opus)가 직접 검수한다. 1단계는 코드를 고치지 않으므로, 작은 문제든 큰 문제든 고칠 것이 있으면 `## Review <N>`에 FAIL로 기록하고 `## Order <N+1>`을 써서 다시 `coder`에 맡긴다. 문제가 없으면 `## Review <N>`에 PASS로 기록한다.
   - PASS면 사용자에게 `[PASS]`와 짧은 요약을 보고한다. 검수에서 나온 **참고** 사항(잠재 위험)은 판단을 사용자에게 맡기도록 함께 알린다.
5. **Cline 정체 감시 (약 모드 전용):** Cline을 백그라운드로 실행하면 Monitor로 정체 감시를 함께 건다. 정상 작업 중에는 아무것도 출력하지 않고(토큰 절약), 10분간 파일 변경(`git diff` + `git status` 해시)이 없을 때만 "정체 의심"을 출력하며, Cline 프로세스가 끝나면 조용히 종료한다. 30분 만료 알림이 오면 Cline이 아직 실행 중일 때만 다시 건다.
6. **Cline 약점 대응 (지시서 작성·실행 시; 스냅샷 항목은 모든 모드 공통, 나머지는 약 모드 기준):**
   - Cline은 파일을 쓸 때 `&amp;` 같은 HTML 엔티티를 일반 문자로 풀어버린다. 지시서에 엔티티가 필요하면 `'&' + 'amp;'`처럼 이어 붙이게 하거나 DOM API(`textContent`, `createElement`)를 쓰게 한다. `&nbsp;`도 쓰지 않는다.
   - 큰 작업은 작은 Order로 나눈다. 큰 지시서에서는 뒷부분 항목을 건너뛰는 경향이 있다. 각 Order의 Constraints에 "Never rewrite or regenerate a whole file"을 넣는다.
   - 실행 전에 OS 임시 폴더에 스냅샷을 남긴다: 현재 `git diff` 출력과, 이번 Order가 건드릴 파일·이미 수정된 파일의 복사본. `reviewer`를 호출할 때 스냅샷 경로를 함께 넘긴다.
7. **선택 경로 (안티그래비티, 사용자 확인 후):** `orders/<ID>.md`에 `## 요약` + `## Request`를 쓰고 "안티그래비티 채팅에 '해' 입력"을 안내한 뒤, `run_in_background: true`로 완료 표시를 감시한다:
   ```
   bash -c 'for i in $(seq 3600); do grep -q "STAGE2-DONE" "orders/<ID>.md" 2>/dev/null && { echo FOUND; exit 0; }; sleep 1; done; echo TIMEOUT'
   ```
   FOUND면 검수를 맡기고, TIMEOUT이면 진행 상황(Cline 프로세스·git diff)을 확인해 알린다. 프로젝트에 `.agent/rules/2단계_관리자.md`가 없으면 `~/.claude/dna-template/.agent/rules/`에서 복사한다.
8. **미검수 확인:** 세션 시작 시 `orders/*.md` 중 마지막 `## Order`나 `STAGE2-DONE` 뒤에 `## Review`가 없는 파일이 있으면 알리고 검수를 맡긴다.

## 텔레그램 결정 요청 (외출 대응)

`~/.claude/telegram.json`이 있을 때만 적용한다. 도구: `node ~/.claude/tools/ask-telegram.js <명령>`
- `ask` — stdin으로 `{"project":"...","question":"...","options":["...","..."]}` → 답을 기다려 `{"choice":N,"text":"..."}` 출력 (0 = 직접 입력)
- `listen --timeout <초>` — 사용자의 다음 메시지를 기다려 `{"text":"..."}` 출력. 시간 초과면 종료 코드 2. `listen`/`ask` 출력에 사진 메시지면 `"photo":"<경로>"`가 포함될 수 있다 — 답하기 전에 Read 도구로 그 이미지 파일을 읽는다
- `--resume` — `listen`/`ask`에 붙이면 마지막으로 처리한 위치(`~/.claude/telegram-state.json`) 다음부터 받아 그 사이에 온 메시지를 놓치지 않는다. 수정한 메시지는 출력에 `"edited":true`가 붙는다
- `send` — stdin 텍스트를 그대로 전송
- `whoami` — 이 PC의 호스트 표시를 `{"host":"@1","label":"노트북"}`으로 출력 (`~/.claude/dna-host`가 없으면 `{"host":null}`)
- `whoami`는 `~/.claude/dna-hosts.json`(이름→번호)이 있으면 `names`도 출력한다.
- 종료 코드: 2 = 시간 초과, 3 = 어떤 PC가 아직 옛 버전 dna-kit(롱폴링)이라 60초 넘게 충돌(`{"conflict":true}`) — 그 PC의 dna-kit를 업데이트하게 알린다

규칙:
1. 사용자 결정이 필요하면 채팅에 **번호 선택지 + `0. 직접 입력`** 형식으로 묻는다. 턴을 마치기 직전에 `listen --timeout 600`을 `run_in_background: true`로 켜 둔다.
2. 사용자가 채팅에서 먼저 답하면 텔레그램 대기를 중지하고 진행한다.
3. `listen` 결과 처리:
   - **시간 초과(10분 무응답)** 또는 **`외출모드`** → 외출 모드로 전환하고, 같은 질문을 `ask`로 보내 백그라운드로 기다린다.
   - 질문의 선택지 번호 → 그 답으로 진행한다.
   - `복귀` → 외출 모드 해제. `상태` → 진행 상황을 `send`로 보낸다. `풀파워 ON`·`중간파워 ON`·`약한파워 ON` → 파워 모드 전환(System DNA 0번) 후 `send`로 알린다. `파워?` → 현재 모드를 `send`로 알린다. 그 밖의 텍스트 → 사용자 메시지로 받아들인다.
   - `edited: true`인 메시지는 사용자가 앞선 메시지를 고쳐 보낸 것이다 — 그 텍스트를 사용자의 최신 의도로 본다.
   - 텔레그램 명령 메뉴(BotFather `/setcommands`)로 온 영문 명령도 같은 뜻으로 받는다(뒤에 `@봇이름`이 붙어도 같다): `/status` = `상태`, `/power` = `파워?`, `/full` = `풀파워 ON`, `/mid` = `중간파워 ON`, `/low` = `약한파워 ON`, `/handoff` = `인계해`, `/take` = `인계받아`. 복귀는 채팅창에 다시 말하면 되므로 명령을 두지 않는다.
4. **외출 모드 중:** 결정은 처음부터 `ask`로 묻는다. 작업이 끝나면 결과 요약을 `send`로 보내고, 대기 중에는 `listen`(`--timeout 0`)을 백그라운드로 켜 두어 `복귀`·`상태`·새 지시를 받는다. 채팅창에 사용자가 다시 말하면 외출 모드를 해제한다. 외출 모드 중에는 `listen`·`ask`를 항상 `--resume`으로 실행한다. 텔레그램 메시지(답 포함)를 받으면 그것을 처리하기 **전에** 먼저 `listen --resume --timeout 0`을 백그라운드로 다시 켠다(대기가 끊긴 사이에 온 메시지를 놓치지 않기 위해). 질문을 `ask`로 보낼 때는 먼저 켜 둔 `listen`을 중지한다(규칙 5).
5. 텔레그램 명령은 한 번에 하나만 실행한다 (새로 켜기 전에 이전 대기를 중지).
6. 텔레그램에는 짧은 요약만 보낸다. 비밀값·키·긴 코드·diff는 보내지 않는다.

## 여러 PC 작업 인계

`~/.claude/dna-host`(형식 `@N 라벨`, N은 1~99, 예 `@1 노트북`)가 있을 때만 적용한다. 도구: `node ~/.claude/tools/dna-handoff.js <명령>`, `node ~/.claude/tools/ask-telegram.js whoami`. 종료 코드: 0 성공, 1 오류, 4 인계 기록 없음.
- **`인계해`** (채팅 또는 텔레그램, `/handoff`; `@2에게 인계해` / `인계해 @2`처럼 대상 PC를 말하면 `create --to @2`):
  1. 실행 중인 서브에이전트가 있으면 끝나기를 기다린다. 기다릴 수 없으면 `pending`에 "진행 중 — 결과 확인 필요"로 적는다.
  2. 작업 파일의 현재 상태(Review 기록 등)를 파일에 써 둔다.
  3. **프로젝트 폴더에서** `node ~/.claude/tools/dna-handoff.js create [--to @N]`을 실행한다. stdin은 JSON `{power, orders, summary, pending, next, notes}`(한국어; `orders`는 작업 파일 ID 배열)이고 `power`는 그 작업의 Power(`full|mid|low`)다. 커밋하지 않은 변경까지 프로젝트 저장소의 `handoff/<시각>` 브랜치로 올라가고 기록은 dna-kit 저장소의 `handoffs` 브랜치에 남는다. 실행한 PC의 작업 폴더와 브랜치는 그대로다.
  4. 텔레그램을 쓰고 있으면 `📦 인계: <프로젝트> → @N (중 모드) — <한 줄 요약>`을 `send`로 보낸다.
  5. 사용자가 이 PC를 떠나므로 **외출 모드를 해제**한다(`listen`을 다시 켜지 않는다). 정확성을 위해 듣기를 멈출 필요는 없다(여러 PC가 동시에 들을 수 있다). 결과는 채팅으로 보고한다.
  - 대상을 지정하면 @2가 `listen --watch-handoff`로 듣고 있을 때(외출 모드) 약 30초 안에 자동으로 받는다고 사용자에게 알린다. 듣고 있지 않으면 @2에서 `인계받아`를 입력해야 한다.
  - `notes`를 포함한 기록은 dna-kit 저장소(현재 비공개)에 올라가므로 비밀값·키·비밀번호를 쓰지 않는다. `create`는 저장소가 아니거나 `origin`이 없거나 분리된 HEAD이거나 병합·리베이스 중이거나 푸시에 실패하면 종료 코드 1로 거절한다.
- **`인계받아`** (채팅, 또는 텔레그램 `@N 인계받아` / `/take`):
  1. `~/.claude/dna-projects.json`(`{ "sto-ok": "/path/…" }`, 프로젝트별 이 PC의 폴더)에서 프로젝트 폴더를 찾는다. 파일이나 항목이 없으면 사용자에게 경로를 묻거나 기록의 remote를 clone할지 제안하고, 알게 된 경로를 저장한다. 먼저 `dna-handoff.js list`로 기록을 볼 수 있다.
  2. 그 폴더에서 `node ~/.claude/tools/dna-handoff.js take latest`를 실행한다(`take <id>`는 대상 PC 지정을 무시하고 그 기록을 가져온다). 종료 코드 4는 가져올 기록이 없는 것이다.
  3. 종료 코드 1이면 이유와 수행된 단계를 사용자에게 보이고 어떻게 할지 묻는다(작업 중인 변경이 있는 트리는 덮어쓰지 않는다).
  4. 성공하면 기록의 summary·pending·next와 작업 파일을 읽고, 작업 파일의 Power 줄을 적용한다. 무엇을 넘겨받았는지 알리고 작업을 이어 간다(대기 중이던 질문은 다시 묻는다). 텔레그램으로 받았거나 외출 모드였다면 `listen --resume`으로 듣기를 다시 시작한다(종료 코드 3이면 아래 공유 규칙대로 알린다). notes에 git에 오르지 않는 것(ignore된 산출물, 로컬 DB, 환경 설정 등)이 있으면 알린다.
  - 가져온 변경은 모두 unstaged로 복원된다(staged 구분과 이름 변경 표시는 사라지고 내용은 같다).
  - 드물게 변경은 적용됐는데 기록 푸시가 실패하면 기록이 `open`으로 남는다. 사용자에게 알리고 수동으로 정리한다(변경이 있는 트리에서 `take`를 다시 실행하지 않는다).
- **자동 받기(`listen --watch-handoff`):** `~/.claude/dna-host`가 있으면 외출 모드 중이든 텔레그램을 `listen`으로 기다릴 때든 `listen --resume --watch-handoff`를 쓴다. 이 옵션은 `DNA_HANDOFF_WATCH_MS`(기본 30초)마다 `dna-handoff.js check`를 돌려, **이 PC 앞으로 지정된**(`--to`) 새 열린 인계가 있으면 `{"handoff": <기록>}`을 출력하고 끝난다(지정 없는 인계는 자동으로 받지 않고 `인계받아`가 필요하다). `{"handoff": …}`를 받으면: 먼저 `listen --resume --watch-handoff`를 백그라운드로 다시 켠 뒤(메시지를 받았을 때와 같은 규칙), 위 `인계받아` 절차대로 `dna-projects.json`의 프로젝트 폴더에서 `take <id>`를 실행한다. 성공하면 `📥 <프로젝트> 인계받음 (from @N, <모드>) — 이어서 진행합니다`를 `send`로 보내고 작업을 이어 간다. `take`가 실패하거나 프로젝트 폴더를 알 수 없으면 경로를 추측하지 말고 이유를 `send`로 보낸 뒤 지시를 기다린다. (같은 인계는 자동으로 다시 알리지 않으므로, 원인을 해결한 뒤 사용자가 `인계받아`를 입력해야 한다.)
- **텔레그램 공유:** 봇은 모든 PC가 하나를 함께 쓰고, 보내는 메시지에는 `[@N 라벨]`이 붙는다. 여러 PC가 동시에 들을 수 있다. 도구는 서버를 "엿보기"만 하므로 다른 PC 앞 메시지는 읽음 처리되지 않고 서버에 남아 그 PC가 가져간다(약 6시간 뒤에는 정리되어 사라진다). 메시지 맨 앞에 `@번호 `, `@이름 `, `@all ` (전각 `＠`도 가능)이 있으면 그 PC용이고, 주소가 없으면 듣는 모든 PC가 받는다. 여러 PC가 질문(`ask`)에 답을 기다리는 중이면 사용자는 질문 메시지에 텔레그램 **답장(reply)** 으로 답하거나 `@번호 `를 붙인다. 결과 JSON에 `to`가 붙을 수 있다. 종료 코드 3은 어떤 PC가 아직 옛 버전 dna-kit라는 뜻이므로 그 PC에서 dna-kit를 업데이트(`git pull` 후 `node install.js`)하라고 알린다.
- **PC 이름 설정(세션 시작 시):** `~/.claude/dna-kit.json`은 있는데 `~/.claude/dna-host`가 없으면 사용자에게 이 PC의 번호와 이름을 한 번 묻는다(번호 선택지 없이 자유 입력, 예 `@2 집PC`). 받은 값을 `~/.claude/dna-host`에 쓰고 `~/.claude/dna-hosts.json`(이름→번호)에 반영한다(또는 `node <kitRoot>/install.js --host "<값>"` 실행, kitRoot는 `dna-kit.json`에 있다). 이름에 공백이 있으면 `@이름` 주소 지정이 되지 않는다고 알린다.
