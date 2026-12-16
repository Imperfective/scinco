# Scinco 연동 설계 (Integrations design)

## 한국어 요약

- **목표**: 안경(Scinco)에서 Orca 말고도 Claude Code, Codex, OpenCode, IDE 속 에이전트들을 같은 화면(봇/세션 목록,
  답변 필요/작업 중/완료, 보기 버튼, 승인, 멈춤, 모델·노력 변경)으로 다루기.
- **인터페이스**: `bridge/src/integrations/types.ts` 의 `AgentProvider` / `AgentSession` 하나. 세션은 지금 브리지가 쓰는
  이벤트(delta/tool/approval_request/done)를 그대로 내보내고, `SessionAdapter` 가 세션을 기존 `Adapter` 로 바꿔
  주므로 TurnManager·HTTP API·안경 플러그인은 바뀌지 않습니다. `BRIDGE_ADAPTER=claude-code|codex` 로 켭니다.
- **이미 된 것 (이 브랜치)**: Claude Code(`claude -p` stream-json + stdio 제어 프로토콜: 도구 승인, AskUserQuestion 을
  보기 버튼으로, 중단, 모델/노력 변경 시 `--resume` 재시작)와 Codex(`codex app-server` JSON-RPC: 명령/파일 승인,
  request_user_input 질문, steer, 중단, 모델 목록). 이 서버의 실제 CLI(Claude Code 2.1.318, codex-cli 0.146.0, 둘 다
  소유자 계정 로그인)로 확인했고, 가짜 CLI 로 브리지 전체 테스트도 있습니다. VS Code 확장 스파이크(`vscode/`)도 있음.
- **공통 계층은 ACP**: Agent Client Protocol 은 *에이전트 쪽* 표준입니다. 브리지가 Zed 처럼 ACP **클라이언트**가 되면
  Gemini CLI, Antigravity CLI(`agy acp`), OpenCode, Copilot CLI, Junie, Claude Code(어댑터), Codex(어댑터) 등을 한 번에
  붙일 수 있습니다. 다음 작업으로 가장 이득이 큽니다.
- **IDE 는 두 갈래**: (1) 에디터 조작(파일 열기, 작업·터미널 실행, 알림)은 VS Code 확장 하나로 VS Code·Cursor·
  Antigravity·Devin Desktop(Windsurf) 모두 커버(Open VSX 배포). (2) IDE 내장 에이전트(Copilot 에이전트 모드, Cursor
  에이전트, Devin Local/Cascade, Antigravity 에이전트)를 밖에서 조종하는 공개 API 는 대부분 **없습니다** → 같은
  회사의 CLI(Cursor CLI, agy, Devin CLI, Copilot CLI)나 ACP 로 우회합니다.
- **추천 순서**: ① Claude Code·Codex(완료) → ② 범용 ACP 클라이언트(OpenCode·Antigravity·Gemini·Copilot CLI·Junie)
  → ③ 디스크의 기존 세션 찾아 이어받기(책상에서 시작한 Claude/Codex 세션을 안경에서) → ④ VS Code 확장 정식판
  (Cursor·Antigravity·Devin Desktop 포함) → ⑤ Cursor CLI 전용 어댑터 → ⑥ JetBrains·Neovim·Zed 에디터 조작.
- **약관 확인 (전략 v1.1)**: 각 연동은 그 도구의 API 와 이용 약관을 확인한 뒤에만 공개 기능으로 확정합니다(아래
  §5 표). 모든 연동은 무료·오픈소스 코어에 들어가며 결제 기능은 없습니다.
- **인증**: 항상 사용자 본인 계정. 브리지는 사용자 PC 에서 사용자가 로그인해 둔 CLI 를 실행할 뿐, 토큰을 보관하거나
  대신 로그인하지 않습니다.

---

## 1. What the glasses need

The glasses UI (plugin) already speaks one bridge API: bot list → sessions (answer / working / done) → a
conversation of turns with streamed text, tool lines, approval requests with fixed choices
(`once | session | always | deny`) or free-text options, stop, steer, model/effort. Everything below
plugs in *under* that API.

### 1.1 The interface (`bridge/src/integrations/types.ts`)

```ts
interface AgentProvider {               // one per tool: claude-code, codex, opencode, acp:<agent>, vscode ...
  id; label; capabilities: { questions, approvals, steer, settings, resume }
  status(): Promise<{ installed, version?, signedIn?, note? }>
  start({ cwd, prompt?, model?, effort?, title?, resume? }): Promise<AgentSession>
  sessions(): AgentSession[]; get(id); dispose()
}
interface AgentSession {
  provider; id; cwd; title; state: 'answer' | 'working' | 'done' | 'idle'
  lastReply(); summary(); transcript(): { role, text, at }[]
  on(listener: (ev: SessionEvent) => void): () => void       // stream
  send(text)        // idle: new turn; working: steer when supported, else BusyError (HTTP 409)
  answer(requestId, { choice, option? })                      // approvals and questions alike
  interrupt(); close()
  settings?(); setSettings?({ model?, effort? })
}
type SessionEvent = AdapterEvent /* delta | tool | approval_request | approval_resolved | error | done */
  | { type: 'turn_start' } | { type: 'state' } | { type: 'session_id' }
```

Design choices:

- **Same events as today.** `approval_request` already carries both kinds of prompts the glasses can
  show: fixed choices (approve once / for the session / deny) and `options` (a question with labeled
  answers). A provider maps its own prompts onto these; nothing new is needed in the plugin.
- **Questions and approvals are one call** (`answer`), because the glasses answer both with the same
  buttons and the bridge's approval timeout / allowlist logic already handles both.
- **`command` on approvals** lets the bridge allowlist (`policy.ts`) auto-approve safe commands
  (`git status`, `rg foo`) for every provider, not just Orca.
- **Bot = one session in one folder** (`SessionAdapter`). The bot registry, per-bot turn history,
  "+ 새 봇", "봇 끄기/삭제" all work unchanged. A later UI step can list several sessions per bot
  (the interface already allows `sessions()` per provider).
- **Self-contained module.** `bridge/src/integrations/` imports only wire types and the model-label
  helper; `main.ts` has a 3-line hook. This keeps the merge with the public-edition branch small.

### 1.2 The existing Orca adapter mapped onto it

| Interface | Orca adapter today (`adapters/orca.ts`, `bots.ts`) |
|---|---|
| list bots | `BotRegistry`: one Orca chat per bot in its home folder (`orca bot chats`, home:<dir>) |
| sessions + status | `orca orchestration worker-list` rows → `SessionInfo` (answer/working/done), Glass's chat as main |
| latest reply / transcript | `orca agent read <session> --limit n` |
| send / instruction | `orca agent send` (+ `--now` = steer); to a worker: `direct()` via chat or terminal input |
| answer question | no CLI verb: the bot writes a `확인 필요:` block (confirm.ts); the bridge sends `확인 응답: <option>` |
| approve / deny | same convention (Orca chat permission prompts can't be answered from the CLI) |
| new session | Glass is asked to `orchestration worker-start` |
| stop / close | `stopSession`: fence the worker + close its terminal |
| model / effort | Orca runtime socket RPC (chat options), `orca agent models` |
| stream | poll `orca agent wait/read`; `watch()` for messages outside turns |

So Orca is "a provider whose questions are text conventions"; Claude Code and Codex are providers whose
questions are native protocol messages, which is strictly better for the glasses.

## 2. Per-tool integration

Legend: **Now** = can be built today with public, documented interfaces · **Partial** = some
features only, or relies on unstable/experimental surfaces · **Blocked** = no external control
surface. Effort: S (≤2 days), M (≤1 week), L (more).

### Top priority

**Orca** — Now, done (0.7.x). See §1.2. Next: run against Orca on the owner's home PC through the
public-edition relay instead of this server's CLI (BotBackend already swappable).

**Claude Code** — **Now, built** (`integrations/claude-code.ts`).
- Surface: `claude -p --input-format stream-json --output-format stream-json --verbose
  --permission-prompt-tool stdio`. This is the same stdio "control protocol" the official Agent SDKs
  (TS `@anthropic-ai/claude-agent-sdk`, Python `claude-agent-sdk`) speak to the CLI: `can_use_tool`
  requests become approvals; `AskUserQuestion` arrives as `can_use_tool` with `questions[]` and is
  answered with `updatedInput.answers`; `interrupt` control request; `--resume <session_id>`.
  Verified live on this server (Claude Code 2.1.318): denial, question answer, follow-up memory.
- Alternatives considered: the Agent SDK npm package (same protocol, adds a dependency — keep as an
  option if the raw protocol drifts); hooks (`PreToolUse`/`Notification`/`Stop` in settings.json) to
  *observe* interactive sessions the user started at the desk (useful for item ③ below, not to drive).
- Install: Claude Code CLI, signed in (`claude` once; Pro/Max or API key). Auth never leaves the PC.
- Gaps: a message while a turn runs is refused (409) rather than queued (Claude Code queues it but
  emits a second `result`; the one-turn model can't place it yet). Model/effort change restarts the
  process with `--resume` at the next turn. Default permission mode `acceptEdits` (edits run, shell
  commands ask) — configurable via `CLAUDE_PERMISSION_MODE`.

**OpenAI Codex CLI** — **Now, built** (`integrations/codex.ts`).
- Surface: `codex app-server` — JSON-RPC 2.0 over stdio, the protocol the Codex IDE extension uses;
  schema from `codex app-server generate-ts`. `thread/start|resume`, `turn/start|steer|interrupt`,
  `model/list`; server requests `item/commandExecution/requestApproval`,
  `item/fileChange/requestApproval`, `item/tool/requestUserInput` (questions with options), legacy
  `execCommandApproval`/`applyPatchApproval`. One app-server process serves every bot (threads).
  Verified live (codex-cli 0.146.0, ChatGPT login): command approval declined, follow-up memory.
- Not used: `codex exec --json` (JSONL events but no approvals — fine for fire-and-forget only);
  `codex mcp-server` (Codex as an MCP tool; less event detail).
- Install: Codex CLI + `codex login` (ChatGPT plan or API key). On Linux bubblewrap is recommended for
  the sandbox (Codex falls back to a bundled one and warns).
- Gaps: `request_user_input` is experimental (mostly plan mode); `item/permissions/requestApproval`
  (sandbox widening) is refused for now; MCP elicitations are declined.

**VS Code** — Partial (editor control now; driving Copilot's agent: blocked).
- An extension ("Scinco Link", spike in `vscode/`) connects out to the bridge and registers the
  editor: workspace folders, open file; executes commands from the glasses: open a file, run a task,
  run a terminal command, show a notification. Uses only stable VS Code APIs.
- Copilot Chat / agent mode: no API lets another extension start or steer an agent-mode session or
  answer its tool confirmations (chat participants are deprecated for the Copilot harness; the
  extension surface is *tools* and *agent plugins* that Copilot calls). Options: (a) the extension
  exposes a language-model tool `scinco_ask` so a Copilot agent can ask the owner on the glasses
  (Partial, S); (b) run our own small agent loop on `vscode.lm` (user's Copilot models) — possible but
  a second-class agent; (c) **Copilot CLI** speaks ACP → covered by the ACP provider.
- Install: the extension (Marketplace + Open VSX), pairing via the bridge's device code.

### High priority

**Cursor** — Partial.
- The Scinco VS Code extension works in Cursor (VS Code fork; install from Open VSX or VSIX).
- Cursor's in-IDE agent has no public control API. The **Cursor CLI** (`cursor-agent` / `agent`) has a
  headless mode: `-p --output-format stream-json [--stream-partial-output] [--force] --resume`, NDJSON
  events similar to Claude Code's. No interactive approval channel in print mode (`--force` or a
  restrictive allowlist), so approvals are coarse. ACP support for Cursor CLI: check before building.
- Install: Cursor CLI, `cursor-agent login` (user's Cursor plan). Teams can disable headless mode.
- Effort: M (stream-json provider modeled on Claude Code's, without approvals).

**Antigravity (Google)** — Now via ACP; IDE agent blocked.
- Antigravity 2.0 (I/O 2026) has a desktop app, IDE (VS Code-based → our extension works for editor
  control), an SDK, and the **`agy` CLI** with an official `agy acp` ACP server and `agy -p
  --output-format json`. → Use the ACP provider. Auth: user's Google account cached by `agy`.
  Google's forum has open questions about third-party orchestration of account-based usage: since
  Scinco only drives the user's own CLI on the user's own PC, it is the same as an editor using ACP,
  but re-check the terms before shipping.
- Effort: S once the ACP provider exists.

**Devin Desktop (formerly Windsurf)** — Partial.
- Renamed June 2026; Cascade retired July 2026 in favor of **Devin Local** (same architecture as Devin
  CLI). The VS Code extension works for editor control (VS Code fork). Devin advertises ACP support
  (live ACP over WebSocket on api.devin.ai for cloud sessions). Local agent control: use Devin CLI
  through ACP if it exposes `--acp`; otherwise blocked. Auth: user's Devin/Windsurf account.
- Effort: S–M after ACP (needs verification on a real install).

**OpenCode** — Now.
- `opencode serve` runs a headless HTTP server with an OpenAPI spec (`/doc`) and SSE events; sessions,
  `POST /session/:id/message` (or `prompt_async`), permission replies
  (`POST /session/:id/permissions/:permissionID {response, remember}`), abort; optional basic auth
  (`OPENCODE_SERVER_PASSWORD`). Also `opencode acp`.
- Plan: start with ACP (no extra code); add a native provider only if multi-session listing or
  richer permission metadata is wanted. Auth: whatever providers the user configured in OpenCode.
- Effort: S (ACP) / M (native).

### Normal priority

**JetBrains IDEs** — Partial. JetBrains AI Assistant is an ACP *client* (Junie, Claude Agent, Codex
via the ACP registry) — that doesn't give us control of its chat. For agents, Scinco runs the same
ACP agents itself (Junie: `junie --acp=true`). For editor control, a small IntelliJ Platform plugin
(Kotlin) mirroring the VS Code extension's protocol. Effort: M.

**Zed** — Partial/blocked for agent control. Zed is the reference ACP client; its agent panel has no
external API, and Zed extensions are WASM with a narrow API (no general sockets), so an editor-control
extension is limited. Agents used in Zed are ACP agents, which Scinco can run directly. Effort: —
(skip unless Zed adds a remote API).

**Gemini CLI** — Now via ACP, with a caveat. `gemini --experimental-acp` (ACP's first agent) and
`gemini -p --output-format stream-json`. Google sunset consumer Gemini CLI access on 18 June 2026 in
favor of Antigravity CLI; API-key / Vertex users can still run it. Treat Antigravity as the primary
Google target. Effort: S after ACP.

**Neovim** — Partial. Neovim ACP clients exist (CodeCompanion, avante.nvim, agentic.nvim) — again they
are clients, so agent control goes through Scinco's own ACP provider. Editor control: a ~200-line Lua
plugin (`vim.uv` TCP/WebSocket to the bridge) for open-file / run-command / notify. Effort: S–M.

## 3. ACP as the common layer

ACP (agentclientprotocol.com) is JSON-RPC over stdio between an editor (client) and an agent:
`initialize`, `session/new {cwd, mcpServers}`, `session/load`, `session/prompt` → streamed
`session/update` notifications (agent message chunks, tool calls with status, plans),
`session/request_permission` (options with kinds `allow_once | allow_always | reject_once |
reject_always`) and `session/cancel`; `session/set_mode`, and model selection in newer versions. The
ACP registry (Jan 2026) lists Claude Code (via `@agentclientprotocol/claude-agent-acp`), Codex (adapter),
Gemini CLI, OpenCode, Copilot CLI, Junie, Antigravity (`agy acp`) and dozens more.

Mapping to our interface is direct: `session/update` → delta/tool, `request_permission` →
`approval_request` (`allow_once`→once, `allow_always`→session/always, `reject_*`→deny),
`session/cancel` → interrupt. Questions with free-text options are weaker than Claude's
AskUserQuestion (ACP has no first-class "question" yet; agents use permission options or plain text,
which the bridge already parses with `confirm.ts`).

Recommendation: build **one `AcpProvider`** (client side, M effort) configured by a small table
(`{ id, label, command, args, env }`), seeded from the ACP registry for installed agents. Keep the
native Claude Code / Codex providers: they expose more (AskUserQuestion, steer, model lists, exact
command text for the allowlist) than their ACP adapters.

## 4. Recommended build order

1. ✅ Claude Code, Codex native providers (this branch).
2. **ACP provider** → OpenCode, Antigravity `agy`, Gemini CLI, Copilot CLI, Junie, Devin CLI (if ACP).
3. **Pick up existing sessions**: list Claude Code sessions (`~/.claude/projects/*/*.jsonl`) and Codex
   threads (`thread/list`) so a session started at the desk can be continued from the glasses
   (`--resume` / `thread/resume`), plus a folder picker for "새 세션" (needs a plugin screen).
4. **VS Code extension v1** (from the spike): pairing, reconnect, Open VSX publish → VS Code, Cursor,
   Antigravity IDE, Devin Desktop; `scinco_ask` LM tool so Copilot agents can ask on the glasses.
5. Cursor CLI stream-json provider (if Cursor CLI has no ACP by then).
6. Editor control for JetBrains, Neovim; Zed only if it gains a remote API.

## 5. Security and auth

- Every provider runs the user's own CLI under the user's OS account on the user's PC; Scinco never
  holds AI credentials. Sign-in is done once in the tool itself (`claude`, `codex login`, `agy acp
  --login`, ...); `status()` reports installed / signed-in for the phone's setup screen.
- Child processes get the bridge's environment minus `ORCA_*` (so the user's Orca hooks don't report
  bridge-run sessions as Orca panes).
- Approvals default to asking (Claude `acceptEdits` = shell asks; Codex `untrusted` + `workspace-write`
  sandbox, sent again on every thread/resume; OpenCode: `opencode-rules.ts`, the user's own rules with
  blanket allows turned into ask). Not checked live: codex-acp (its Codex default, on-request, runs
  sandboxed commands without asking), Copilot CLI and `agy`. The bridge allowlist auto-approves only commands that certainly just read (rules at the top of
  `policy.ts`); tests, builds and commits are asked unless the owner lists them in `BRIDGE_ALLOWLIST`;
  unanswered approvals are denied after `BRIDGE_APPROVAL_TIMEOUT_S`.
- The VS Code extension connects *out* to the bridge with a paired-device token (0.7.1 device model),
  so editors never open a port; commands it accepts are a fixed list (open, task, terminal, notify)
  and terminal commands are shown in a notification before they run unless the user allows it.

### Terms check before an integration ships (strategy v1.1)

Each integration is confirmed only after checking that tool's API status and terms. Status today:

| Tool | Surface used | Stability | Terms to check before public release |
|---|---|---|---|
| Claude Code | `claude -p` stream-json + stdio control protocol (what the Agent SDK uses) | documented headless mode; control protocol is SDK-internal | Anthropic Consumer/Commercial terms for driving a subscription login from a local app; Agent SDK license. Fallback: the official Agent SDK package |
| Codex CLI | `codex app-server` | marked experimental in `--help` | Codex/OpenAI terms for ChatGPT-plan use from third-party local clients; Codex CLI is Apache-2.0 |
| ACP agents | `agy acp`, `opencode acp`, `gemini --experimental-acp`, Copilot CLI, Junie | ACP is an open spec (Apache-2.0) | per agent: Google forum shows open questions on orchestrating account-based `agy`; Copilot and Junie plan terms |
| VS Code family | own extension, stable API only | stable | Marketplace / Open VSX publisher terms; no use of Copilot internals |
| Cursor CLI | `-p --output-format stream-json` | documented, schema still evolving | Cursor terms; team admins can disable headless mode |

All of these run the user's own tool under the user's own login on the user's PC, the same way
editors integrate them; none of them is resold or proxied. Integrations stay in the free core
(no payment features).

## 6. Status after round 2 (2026-12-16)

All behind `bridge/src/integrations/`:

| Piece | Where | Checked live on this server |
|---|---|---|
| ACP client provider (`acp:<agent>`) | `acp.ts` | **Claude Code via `claude-agent-acp` 0.118**: works (tool call, follow-up memory, model list from config options). **OpenCode 1.19** (free `opencode/big-pickle`, no login): works; with `permission: ask` its bash prompt reached the approval flow and the denial went back. **Gemini CLI 0.74**: starts, `session/new` refuses with auth required (not signed in here), reported as "로그인이 필요해요 (…)". **codex-acp 0.16**: runs, but its bundled Codex is too old for this account's only model (`gpt-5.6-luna` "requires a newer version"); the native Codex provider is the path. **Zed**: an ACP *client*, nothing to drive (not installed). |
| "+ 새 세션" with agents | `hub.ts` (`/agents`, `/folders`, `/sessions/start`) + plugin `where` screen | Real Claude Code from a throwaway bridge (fake backend, temp state): session on the bot's list, its approval as a "확인 필요" block, "허용" by 직접 지시 ran the command, folder added to recent. |
| Agent per bot | `POST /bots {agent, folder}`, `withAgentBots`, plugin picker after the purpose | Fake ACP agent in tests; the chosen folder is `folder`, never the trashable `home`. |
| Editor screen | plugin `editor` screen, extension `diagnostics` / `files` | Stubbed `vscode` module against a real bridge; simulator shots `shots/ed-*.png`. No real VS Code window here. |
| .vsix | `vscode/scinco-link-0.1.0.vsix` via `vsce package` | Built (6 KB), not published. |
| Claude steer | `claude-code.ts` | Real CLI: a message sent mid-turn is taken in at the next tool boundary, one `result` ("FIRST\nSECOND"). A steer still queued at `result` keeps the bridge turn open for the next round (tested with the fake). |

Config: `ACP_PATH` (extra bin dirs for agents), `ACP_ARGS_<AGENT>` (JSON args, e.g. a model override
for codex-acp), `AGENT_ROOTS` (folders the glasses may browse, default home), `BRIDGE_AGENTS=0` /
`BRIDGE_EDITORS=0` to turn the hubs off.

## Sources

- Claude Code headless / Agent SDK: code.claude.com docs (headless, SDK), verified against the CLI.
- Codex app-server: `codex app-server generate-ts`, developers.openai.com/codex (IDE extension works in
  Cursor/Windsurf, id `openai.chatgpt`).
- [ACP registry announcement](https://zed.dev/blog/acp-registry), [ACP agents](https://agentclientprotocol.com/overview/agents), [ACP clients](https://agentclientprotocol.com/overview/clients)
- [Cursor CLI headless](https://cursor.com/docs/cli/headless), [output format](https://cursor.com/docs/cli/reference/output-format)
- [Antigravity surfaces](https://cloud.google.com/blog/topics/developers-practitioners/choosing-your-surface-antigravity-20-antigravity-cli-antigravity-ide-or-antigravity-sdk), [agy ACP](https://antigravity.google/docs/cli/acp/), [agy headless](https://antigravity.google/docs/cli/headless)
- [Devin Desktop FAQ](https://docs.devin.ai/desktop/devin-desktop-faq)
- [OpenCode server](https://opencode.ai/docs/server/)
- [VS Code AI extensibility](https://code.visualstudio.com/api/extension-guides/ai/ai-extensibility-overview), [Chat participants (deprecated for Copilot)](https://code.visualstudio.com/api/extension-guides/ai/chat)
- [JetBrains AI Assistant ACP](https://www.jetbrains.com/help/ai-assistant/acp.html), [Junie ACP](https://junie.jetbrains.com/docs/junie-cli-acp.html)
- [CodeCompanion ACP](https://codecompanion.olimorris.dev/agent-client-protocol)
