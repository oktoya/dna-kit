# 전역 지침 (dna-kit)

## 답변 언어
사용자에게 보내는 최종 답변은 항상 한국어로 쓴다. 코드·명령어·파일 경로는 원문 그대로 둔다.

## System DNA 프로젝트 (조건부 — 최우선)

**프로젝트 루트에 `system_dna.md`가 있을 때만** 아래를 적용한다. 없으면 이 섹션을 무시하고 평소대로 동작한다.

1. 세션 시작 시 `system_dna.md`와 프로젝트 `CLAUDE.md`를 읽고 따른다. 1단계는 코드를 직접 작성하지 않는다. `cline` 명령이 없으면 사용자에게 알리고 dna-kit `README.md`를 안내한다.
2. 세션 시작 시 git 저장소이고 원격이 있으면 `git fetch` 후 뒤처져 있는지 확인하고, 뒤처져 있으면 사용자에게 pull을 제안한다.
3. **기본 경로:** `orders/<ID>.md`에 `## 요약`(한국어) + `## Order N`(영어)을 쓰고 Bash로 Cline을 실행한다. stdin을 반드시 닫는다:
   ```
   cline -P openrouter -c . -t 1800 --json "Read orders/<ID>.md and implement ONLY the section '## Order <N>'. Follow its Constraints. When done, list the files you changed." < /dev/null 2>/dev/null | grep -E '"type":"(run_result|error)"' | cut -c1-600
   ```
   몇 분 이상 걸릴 작업은 `run_in_background: true`로 실행하고 완료 알림을 기다린다.
4. **검수:** Cline이 끝나면 `reviewer` 에이전트(Sonnet)를 호출해 작업 파일 경로와 Order 번호를 넘긴다. FAIL이면 리뷰어가 쓴 다음 Order를 다시 Cline에 위임한다. PASS면 사용자에게 `[PASS]`와 짧은 요약을 보고한다.
5. **Cline 정체 감시:** Cline을 백그라운드로 실행하면 Monitor로 정체 감시를 함께 건다. 정상 작업 중에는 아무것도 출력하지 않고(토큰 절약), 10분간 파일 변경(`git diff` + `git status` 해시)이 없을 때만 "정체 의심"을 출력하며, Cline 프로세스가 끝나면 조용히 종료한다. 30분 만료 알림이 오면 Cline이 아직 실행 중일 때만 다시 건다.
6. **Cline 약점 대응 (지시서 작성·실행 시):**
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
- `listen --timeout <초>` — 사용자의 다음 메시지를 기다려 `{"text":"..."}` 출력. 시간 초과면 종료 코드 2
- `send` — stdin 텍스트를 그대로 전송

규칙:
1. 사용자 결정이 필요하면 채팅에 **번호 선택지 + `0. 직접 입력`** 형식으로 묻는다. 턴을 마치기 직전에 `listen --timeout 600`을 `run_in_background: true`로 켜 둔다.
2. 사용자가 채팅에서 먼저 답하면 텔레그램 대기를 중지하고 진행한다.
3. `listen` 결과 처리:
   - **시간 초과(10분 무응답)** 또는 **`외출모드`** → 외출 모드로 전환하고, 같은 질문을 `ask`로 보내 백그라운드로 기다린다.
   - 질문의 선택지 번호 → 그 답으로 진행한다.
   - `복귀` → 외출 모드 해제. `상태` → 진행 상황을 `send`로 보낸다. 그 밖의 텍스트 → 사용자 메시지로 받아들인다.
4. **외출 모드 중:** 결정은 처음부터 `ask`로 묻는다. 작업이 끝나면 결과 요약을 `send`로 보내고, 대기 중에는 `listen`(`--timeout 0`)을 백그라운드로 켜 두어 `복귀`·`상태`·새 지시를 받는다. 채팅창에 사용자가 다시 말하면 외출 모드를 해제한다.
5. 텔레그램 명령은 한 번에 하나만 실행한다 (새로 켜기 전에 이전 대기를 중지).
6. 텔레그램에는 짧은 요약만 보낸다. 비밀값·키·긴 코드·diff는 보내지 않는다.
