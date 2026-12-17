# Beta integrations audit, 2026-12-16

Scope: the eight tools the site labels "beta" (`website/site/content/index.mjs:13-20`), at Scinco 0.8.10 (`1efac30`).
Nothing in the product was changed.

**Status 2026-12-17:** P3, P4 and P9 were fixed after this audit (`08370e4`). The rest describes 0.8.10 as it was tested.

## Summary

1. **On a PC without Orca none of the eight can be set up by following our docs.** `scinco setup` stops at the Orca check.
2. **The bot level is never skipped.** Every PC shows an invented default bot ("Scinco"), a bot list, "+ 새 봇" and worker wording.
3. Past the installer (bridge started by hand with `BRIDGE_ADAPTER=<tool>`, which no user doc mentions), Claude Code works in
   every step. Codex, OpenCode and Gemini CLI each have gaps. The editor extension works in all four editors.

## How it was tested

- Linux x64, Node 22.23.1. Throwaway bridges with temporary HOME and state folders, free ports, no tunnel and no relay.
- No Orca on the bridge's PATH. For the "Orca and a CLI" case, `scripts/fake-orca.mjs` stood in for Orca (mock).
- Driven through the same HTTP API the glasses use, plus the EvenHub simulator for the screens. No physical glasses, no voice.
- Claude Code and Codex used their existing sign-in. OpenCode used its free models, with no account. Gemini CLI had no account:
  the real CLI talked to a local mock of the Gemini API.
- Editors: official Linux builds, the `.vsix` built from `vscode/`, and `vscode/e2e/run.mjs`. For the forks, a scratch copy of that
  script was pointed at the other editor, with a bridge restart and a terminal command added.

Evidence levels: **REAL** = real tool and real model or editor. **MOCK** = real CLI, mock model. **NOT TESTED**. **BROKEN**.

## Results: CLIs

"Install by our docs" is on a PC without Orca. The other rows are after starting the bridge by hand with that tool as its backend.

| Step | Claude Code 2.1.348 | Codex 0.146.0 | OpenCode 1.19.6 | Gemini CLI 0.74.0 |
|---|---|---|---|---|
| Install by our docs, no Orca | BROKEN (P1) | BROKEN (P1) | BROKEN (P1) | BROKEN (P1) |
| Tool found by the bridge | REAL ok | REAL ok | REAL ok | REAL ok |
| Start a session, get a reply | REAL ok | REAL ok | REAL ok (slow free models) | MOCK ok; real account NOT TESTED |
| Permission: deny and allow | REAL ok | REAL ok | BROKEN by default (P3); ok when OpenCode is set to ask | MOCK ok |
| Numbered question | REAL ok | REAL ok | BROKEN: arrives as plain text (P7) | BROKEN: tool not offered over ACP (P7) |
| Follow-up keeps context | REAL ok | REAL ok | REAL ok (seen after a restart) | MOCK ok |
| Stop | REAL ok | REAL ok | REAL partly: can stay stuck (P6) | MOCK ok |
| Main conversation resumes after a bridge restart | REAL ok | REAL ok, but approvals change (P4) | REAL ok | MOCK ok |
| "+ 새 세션" sessions after a bridge restart | BROKEN (P5) | BROKEN (P5) | BROKEN (P5) | Same shared code; NOT TESTED |
| Bot level skipped | **No** | **No** | **No** | **No** |

Gemini CLI without a sign-in gives a clear message ("로그인이 필요해요 ..."). Claude's `acceptEdits` mode runs simple file commands such
as `touch` without asking; other commands ask.

## Results: editors

| Step | VS Code 1.151.0 | Cursor 3.34.23 | Windsurf (now "Devin" 3.17.21) | Antigravity IDE 2.10.0 |
|---|---|---|---|---|
| Install by our docs, no Orca | BROKEN (P1) | BROKEN (P1) | BROKEN (P1) | BROKEN (P1) |
| `.vsix` builds and installs | REAL ok | REAL ok | REAL ok | REAL ok |
| Pair with a code | REAL ok* | REAL ok* | REAL ok* | REAL ok* |
| Problems, open files, tasks, open at line, notify | REAL ok | REAL ok** | REAL ok | REAL ok |
| Reconnects after a bridge restart | REAL ok | REAL ok | REAL ok | REAL ok |
| e2e checks | 16/16 | 16/16 | 16/16 | 16/16 |
| Session, reply, questions, follow-up, stop | Not offered | Not offered | Not offered | Not offered |
| Bot level skipped | **No** | **No** | **No** | **No** |

\* Through the `scinco.connectWith` script command. The two input boxes of "Scinco: Connect" were NOT TESTED by hand; see P8.
\** The window showed only a log-in page. The extension worked behind it; the notification itself was not seen on screen.

The glasses offer four things for an editor: 문제, 열린 파일, 작업 실행, 알림 보내기 (`plugin/src/screens.ts:874`). They do not reach the
editor's own AI agent (Copilot, Cursor agent, Cascade, Antigravity agent). The Antigravity *CLI* (`agy` 1.5.32) is a separate ACP agent in
our list; it downloads and has an `acp` command, but needs a Google sign-in: NOT TESTED.

## Question 2: the actual screens

The owner expects PC → sessions → content. What happens (●● = double tap):

| Case | Opening the app | Going down | ●● going up |
|---|---|---|---|
| One PC, CLI only | Conversation of the bot "Scinco" | 5 전체 세션 보기 → session list → content | content → list → bot → **bot list** → exit |
| Several PCs, CLI only | Conversation of the bot "Scinco" on the first PC | PC list → **bot list** → bot → list → content | content → list → bot → **bot list** → PC list → exit |
| Orca and a CLI (mock Orca) | Conversation of the Orca bot | CLI sessions are listed under that Orca bot | same as one PC |
| Editor | Same bot conversation first | ●● → **bot list** → ▣ 에디터 → menu | menu → **bot list** → exit |

What a CLI-only user sees that does not apply to them:

- Bot list: "봇 1", the invented bot with "기본 봇 · 코딩 요청과 워커 세션 관리", and "+ 새 봇". PC cards say "봇 1 · Scinco".
- "연결된 기기" says "이 **Orca** 에 연결된 폰·브라우저".
- "+ 새 세션" says "할 일을 말하면 Scinco 가 워커를 시작해요". The agent picker focuses **"Scinco 워커"** first. With Claude Code that choice made
  no session: the text went into the bot's own conversation.
- "+ 새 봇" would offer "Orca 봇 (기본)" (read in code). Over the API, that choice made a Claude Code bot, not an Orca one.
- With no CLI installed the invented bot still appears, and answers "spawn claude ENOENT".

Code: the default bot is always created (`bridge/src/main.ts:217`, `bridge/src/bots.ts:124`). The app opens on it
(`plugin/src/main.ts:2503`). Opening a PC always goes to the bot list (`plugin/src/main.ts:914`, `1021`). ●● always passes through it
(`plugin/src/screens.ts:1865`, `1876`). Wording: `plugin/src/screens.ts:761-769`, `897-898`, `960`.

## Problems by severity

Sizes: S = a few lines in one file, M = several files with tests, L = a design decision plus bridge, app and docs.

### Critical

**P1. Setup requires Orca, so no beta tool can be used without it.**
Reproduce: run `install.sh` with no `orca` on PATH. It prints "Orca CLI 를 찾지 못했어요" and exits 1; `scinco pair` and `scinco run` then fail too.
Code: `cli/scinco.mjs:103` and `426` (check), `441` (`BRIDGE_ADAPTER: 'orca'` is fixed). The eight docs pages never say Orca is needed.
Fix: make Orca optional, detect installed CLIs, write the right backend, allow an editor-only PC. **M**. Until then, say "needs Orca" on the
site and the eight pages: **S**.

### High

**P2. The bot level is not skipped** (see above).
Fix: let `GET /bots` and `GET /pcs` say a PC has no bots; the app then uses the session list as that PC's root, ●● goes to the PC list or
exit, and "+ 새 세션" opens the agent picker without "워커". Move ▣ 에디터 and 연결된 기기 to that list. **L**. For a PC with both, the owner
must choose: CLI sessions under the Orca bot (today) or in their own row.

**P3. OpenCode runs commands without asking.** Our docs promise approvals as numbered buttons.
Reproduce: default OpenCode, ask for `touch denied-file.txt` and deny every request. No request arrives and the file exists. OpenCode's log
shows its default rule is allow for everything.
Code: `bridge/src/integrations/acp.ts:36`. Fix: start it with `OPENCODE_PERMISSION={"bash":"ask","edit":"ask"}`. Tested from outside the
code: the request appeared and denying it worked. **S**. Check that it does not override a user's stricter rules.

**P4. Codex approvals change after a bridge restart.**
Reproduce: start a thread, restart the bridge, ask for a command. `thread/start` reports `approvalPolicy: untrusted`; `thread/resume`
reports `on-request`, the CLI's default. No request reached the glasses in four tries after a restart. The commands failed only because
Codex's sandbox cannot start on this server; where it can, they would run without asking.
Code: `bridge/src/integrations/codex.ts:147` and `168` pass only `threadId`. Fix: pass the same policy, sandbox and folder on resume, with
a test. **S**.

**P5. Sessions started with "+ 새 세션" disappear after a bridge restart.**
Reproduce: start one, restart the bridge, open the list: only the main row is left. This is the path our docs tell users to use.
Code: `bridge/src/integrations/hub.ts:49`, the list is only in memory. Fix: save id, agent, folder and title, and resume on first use. **M**.

### Medium

**P6. A stopped OpenCode turn can stay "still running" for good.**
Seen in 2 of 7 stops during a tool call. A second stop did not help, and new messages got 409. OpenCode's stream also stalled without our
bridge, so the trigger is probably OpenCode or its free models; the missing recovery is ours.
Code: `bridge/src/integrations/acp.ts:269`. Fix: end the turn after a few seconds without an answer and restart the agent process. **S-M**.

**P7. OpenCode and Gemini CLI cannot ask numbered questions.**
Over ACP, OpenCode wrote the question as text and Gemini CLI did not offer its `ask_user` tool. Setting
`OPENCODE_ENABLE_QUESTION_TOOL=1` is not a fix: the turn hung. Fix: correct the docs (**S**); turn a text question with choices into
buttons later (**M**).

**P8. The editor docs do not say which address to enter, and the default is wrong.**
The extension suggests port 8787 (`vscode/extension.js:198`); an installed bridge listens on 8790 (`cli/scinco.mjs:37`). The address
`scinco pair` prints is normally a relay id, which is not a URL. Found by reading the code. Fix: default to 8790 and add the address and the
build command (`npm run package`) to the four pages. **S**.

**P9. The command allowlist approves some writes.** Found by calling the policy function: `find . -name x -delete`, `cat a > b.txt` and
`ls $(touch pwned)` are all auto-approved. Code: `bridge/src/policy.ts` (`classify`). Fix: ask on redirects, command substitution and
`find -delete/-exec`. **S**.

### Low

- **P10.** The docs mention terminal commands from the glasses, but no glasses screen offers them (only the API). **S**.
- **P11.** The editor problem list draws "?" in place of the error mark ✕ in the simulator. `plugin/src/main.ts`, `editorList`. **S**.
- **P12.** Windsurf's current build calls itself "Devin". Name both on the site. **S**.
- **P13.** The session screen shows a raw session id. **S**.

## Is the "beta" label fair?

| Tool | Fair? | Why |
|---|---|---|
| Claude Code | Only with "needs Orca" | Every conversation step works; setup without Orca does not |
| OpenAI Codex | Only with "needs Orca", after P4 | Works until a restart changes its approvals |
| OpenCode | Not yet | Runs commands without asking, against our docs; fix P3 first |
| Gemini CLI | Not proven | Never run with a real account here; no numbered questions |
| VS Code | Yes, as "editor link" and with "needs Orca" | All offered functions work; no AI sessions |
| Cursor | Yes, same wording | Same, but not checked past the log-in page |
| Windsurf | Yes, same wording | Same; the product name has changed |
| Antigravity | Yes, same wording | Same; its CLI agent is not tested |

Suggested order: P1 wording, P3 and P4 (small, and about safety), then P5, then P1 and P2 together as the real no-Orca flow.

## Not tested

Physical glasses and voice input; macOS; a real Gemini, Cursor, Windsurf or Antigravity account; the hand-typed pairing boxes in the editors;
a real Orca next to a CLI; pairing through the tunnel or relay.
