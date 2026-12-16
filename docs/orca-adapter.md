# Orca 어댑터: 무엇이 되고 무엇이 빠졌나

조사 기준: 이 서버의 Orca CLI (`orca agent-context --json`, 명령 440개, schema v1), 2026-12-15.
읽기 전용 명령(`help`, `bot list`, `agent list/read/show`, `repo list`, `project list`, `status`)만 실제로 실행했습니다.
보내기 계열은 부작용이 있어 실행하지 않았고, `bridge/test/adapters.test.ts` 의 가짜 CLI 로 검증했습니다.

## 쓰는 명령

| 용도 | 명령 | 상태 |
|---|---|---|
| 봇 → 채팅 찾기 | `orca bot chats --bot <name> --json` | 이 서버에 봇이 없어 출력 모양 미확인. 어댑터는 `orcaSessionId`/`sessionId` 키를 찾고, "Home" 제목을 우선 |
| 보내기 | `orca agent send <orca_session_id> <text> --json` | 채팅 에이전트(봇 채팅 포함)에 보냄. 바쁘면 큐에 쌓임. 영수증의 request id 키 이름이 스키마에 없음 → `requestId`/`request_id`/`result.id` 순으로 찾음 |
| 끝 기다리기 | `orca agent wait <request-id> --timeout <s> --json` | 0=끝, 2=시간초과(계속 기다림), 1=그 외 |
| 답 읽기 | `orca agent read <id> --limit 100 --json` | 실제 실행 확인. `entries[] {kind: message\|tool, role, text, name, state}`. 어댑터는 "보낸 문장과 같은 마지막 user 메시지" 뒤를 이번 턴으로 봄 |
| 상태 | `orca agent show <id> --json` | `places[].state` = `working\|blocked\|waiting\|done`. `blocked`/`waiting` 을 "사람 필요"로 안경에 표시 |
| 워커 목록 | `orca orchestration worker-list --limit 100 --json` | `coordinatedFrom` 이 없는 것 = 이 서버의 코디네이터(Glass)가 띄운 워커. `workspace`(worktree id)로 `agent list` 와 맞춰 제목·상태·마지막 말을 씀 |
| 워커 끄기 | `orca orchestration worker-stop --dispatch <ctx>` / `worker-release --dispatch <ctx>` | 작업 중이면 stop(Dispatch 를 막고 그 에이전트 터미널과 헬퍼만 닫음, worktree 는 그대로), 끝났으면 release(Orca 가 쥔 터미널만 닫음. 소유자가 열어 둔 것은 안 닫음 → `canStop` 아님). 없는 dispatch 는 `dispatch_not_found` |
| 소유자를 기다리는 항목 | `orca bot item list --bot <봇> --status needs-you --limit 50 --json` | 실제 실행 확인(읽기만). 아래 "Needs you 항목" |
| 중단 | `orca agent send <id> "STOP: …" --now` | 채팅 턴을 끊는 명령이 없어 `--now` 로 진행 중인 턴을 조종하는 것이 최선 |

## Needs you 항목

봇의 Orca 항목(Item) 가운데 **Needs you** 인 것을 안경·폰의 "확인 필요 (n)" 에 같이 보여 줍니다 (`bridge/src/items.ts`).

- **읽기**: 질문과 선택지는 `item list` 에 함께 옵니다(`question.text`, `question.decisions[].replies[]`). 선택지가 없는 항목은
  글에서 번호 목록이나 "~할까요?" 를 찾아 버튼을 만들고, 그것도 없으면 말로 답합니다. 봇마다 15초 동안 기억하고,
  한 PC 에 동시에 3개까지만 묻습니다. 실패하거나 명령이 없는 옛 Orca 여도 목록은 그대로 나오고, 이유를 한 줄로 알립니다.
- **빼는 것**: 미뤄 둔 항목(`snoozedUntil` 전), 같은 질문이 채팅에 이미 열려 있는 항목.
- **답하기**: 소유자의 답을 항목에 적는 공개 명령이 Orca 에 없습니다. `item comment`·`item set` 은 **봇 이름으로** 남으므로 쓰지
  않습니다. 대신 그 봇의 Home Chat 에 소유자의 메시지로 보냅니다(`agent send`):
  `항목 답변 (#12 「제목」): <답>` 과 질문, 그리고 항목 상태를 직접 바꿔 달라는 말. 그래서 Orca 화면의 항목은
  **봇이 바꿀 때까지** Needs you 로 남고, 항목 기록에 소유자의 댓글이 생기지 않습니다.
- **보내기 직전에** 항목을 다시 읽어 질문이 바뀌었거나 이미 처리됐으면 보내지 않습니다(409). 같은 답은 한 번만 보냅니다. 봇이
  대화에서 다른 것을 묻고 있으면 그 질문에 먼저 답해야 합니다. 새 메시지가 그 질문을 닫아 버리기 때문입니다.
- **보낸 뒤** 봇이 일하는 동안 항목을 숨깁니다. 전달에 실패하면 바로, 봇이 10분이 지나도 그대로 두면 그때 다시 나옵니다.
- **안 되는 곳**: 봇에게 말하기만 되는 PC(`limited`), 꺼진 PC, Scinco 가 폴더에 만든 봇(`home:<dir>`, Orca 의 봇이 아님).

## 빠진 것 ("안경 → Orca 봇"에 필요한 것)

1. **채팅 에이전트의 권한 프롬프트에 답하는 CLI 가 없음.** `orchestration deny --dispatch --prompt` 는
   감독 워커(Dispatch)용이고 거부만 됩니다. **해결(2026-12-15):** 권한 프롬프트 대신 에이전트가 답 끝에
   `확인 필요:` 블록으로 묻고(README "확인 규칙"), 브리지가 그것을 안경 버튼으로 띄운 뒤 고른 선택지를
   `확인 응답: <선택지>` 로 같은 채팅에 보냅니다. Glass 세션은 Orca 가 `--dangerously-skip-permissions` 로
   띄우므로 실제 권한 창은 뜨지 않습니다. 그래도 `blocked/waiting` 이 보이면 도구 줄로만 알립니다.
2. **채팅 턴 중단 명령이 없음.** `orchestration send --interrupt` 는 워커용. 필요: `orca agent interrupt <session>`.
3. **스트리밍이 없음.** `agent read` 는 완성된 항목만 주므로 1.5초 폴링으로 메시지·도구 단위 갱신만 됩니다.
   필요: `orca agent read --follow` (또는 `agent wait --stream`) 같은 이벤트 스트림.
4. **`orchestration send --to bot:<name>` 은 보내는 쪽 메일함이 필요.** 답은 보낸 에이전트의
   `orchestration check` 로 돌아오므로, 메일함이 없는 HTTP 브리지는 답을 받을 곳이 없습니다.
   그래서 `agent send/read/wait` 경로를 씁니다. 봇의 "다른 채팅/새 채팅"(`--chat new`)을 쓰려면
   브리지 전용 정체성(예: `orca bot` 이 아닌 외부 클라이언트용 메일함)이 필요합니다.
5. **봇은 이 헤드리스 서버에서 만들 수 없음** ("sign in to Orca on AI Native OS first"). 그래서 `home:<dir>`
   대상을 추가: 그 폴더의 Claude 채팅을 `orca agent launch --surface chat` 으로 띄우고, 세션 id 를 파일에
   기억하고, 죽었으면(`agent show` 에 places 없음) 다시 띄웁니다. 실제로 확인한 응답 모양: `agent send` 영수증의
   `requestId`, `agent launch` 의 `orcaSessionId`, `agent read` 의 `entries[]`.
6. **원격 Orca(서버에 Orca 설치 → 봇 상주) 시나리오:** `--environment <host>` 로 같은 명령을 원격에 보낼 수 있어
   브리지는 그대로 쓰고 `ORCA_BIN` 대신 실행 인자에 `--environment` 를 붙이면 됩니다(다음 단계에서 옵션 추가).
7. **소유자가 항목에 답하는 CLI 가 없음.** 필요: 예를 들어 `orca bot item answer <번호>`. 지금은 위처럼 봇에게 메시지로 보냅니다.

## 프로젝트 추가·제거 (봇이 할 일)

봇이 터미널에서 직접 하면 되는 명령은 이미 있습니다. 안경에서는 빠른 명령 문장으로 봇에게 시키면 됩니다.

- 추가: `orca repo add --path <dir>`, `orca project setup-clone`, `orca project setup-existing-folder`
- 작업 공간: `orca worktree create`, `orca agent launch`, `orca orchestration worker-start`
- 제거·정리: `orca repo hide`, `orca worktree rm`, `orca project setup-delete`
