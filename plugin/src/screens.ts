// The owner's glasses UI (design mockups, 0.4.0; numbered choice buttons 0.4.1; three levels 0.6.0;
// several bots 0.7.0):
//   Bots (root, 0.7.0) = the bot list ('bots': bot cards, "+ 새 봇"); the app opens in the last bot
//   Level 1 = one bot's conversation ('convo' / 'result'), with "세션 N" and "모델·노력"
//   Level 2 = the sessions Glass started ('list': "+ 새 세션", live, past, "지난 세션 모두 닫기")
//   Level 3 = one session's content ('session': 직접 지시 / Glass에게 묻기 / 세션 끄기·닫기)
// plus a paged full view, the model picker ('model') and the voice screens. Pure: UI state in, a
// page of positioned text containers out. glasses.ts diffs pages and pushes them.
//
// Layout (576x288): header y 0-28, footer (gesture hint) y 261-288. Conversation: left column
// x 8-368, my last message as a bordered bubble (x 68-368, y 38-75), the agent's text below; right
// column x 384-572, up to 4 bordered buttons 50 px high from y 38. Focused button: "▶ " and the
// brightest text. Every string is wrapped or cut to its container's inner width (view.ts).

import { BODY_LINES, META, clean, fit, px, replyLines, window, wrap, type Approval } from './view.ts'
import { EDITION, t as tr } from './i18n.ts'
import { ownPc, type LimitSwitch, type MergedPc } from './pcs.ts'
import type { WakeView } from './wake-control.ts'
import { sessionText, stamp, type MemBot, type MemSession, type MemorySnapshot } from './memory.ts'

export type SessionState = 'answer' | 'working' | 'done'

export interface Session {
  id: string
  name: string
  state: SessionState
  summary: string
  text?: string
  main?: boolean
  /** The button test card (bridge /test-question): opens like Glass, straight to the buttons. */
  test?: boolean
  updatedAt?: number
  /** A worker Glass started (orchestration Dispatch). */
  dispatchId?: string
  /** A session on another PC that takes a direct instruction without being a worker (pcs.ts). */
  canDirect?: boolean
  /** Can be stopped/closed from here (bridge POST /sessions/stop). */
  canStop?: boolean
  /** Finished hours ago (bridge flag; 0.6.0 lists every finished session as past). */
  old?: boolean
  /** Session-list rows that are not sessions: "+ 새 세션", "지난 세션 모두 닫기". */
  kind?: 'new' | 'closeall'
  /** The agent CLI (`claude`, `codex`; bridge 0.8.5). */
  agent?: string
  /** 0.8.5: its model / effort can be changed here (bridge GET/POST /sessions/settings). */
  settings?: 'chat' | 'terminal'
  /** Not a session: an Orca Item in "Needs you" (bridge items.ts), answered like a question. */
  item?: OrcaItem
}

export interface ItemDecision {
  question: string
  options: Array<{ label: string; detail?: string }>
  recommended?: number
  /** Several options may be chosen: said, not tapped. */
  multi?: boolean
}
export interface OrcaItem {
  number: number
  /** None: the item is answered in the owner's own words. */
  decisions: ItemDecision[]
  /** What it says before the question. */
  body: string
}

export type ScreenId = 'pcs' | 'bots' | 'list' | 'convo' | 'full' | 'speak' | 'heard' | 'result' | 'stop' | 'session' | 'model' | 'botdel' | 'devices' | 'where' | 'editor' | 'status' | 'botoff' | 'history' | 'asks' | 'botset' | 'wake' | 'wakerec'

/** An agent this PC can run (bridge GET /agents; Scinco integrations). */
export interface AgentChoice {
  id: string
  label: string
  installed: boolean
  note?: string
}

/**
 * "어디서 시작할까요" (Scinco integrations): which agent, then which project folder, for "+ 새 세션"
 * (`for: 'session'`) or "+ 새 봇" (`for: 'bot'`, after the purpose). Recent folders first, then browse.
 */
export interface Where {
  for: 'session' | 'bot'
  step: 'agent' | 'folder'
  /** null while loading. */
  agents: AgentChoice[] | null
  agent?: string
  /** null: the recent folders; a path: browsing that folder. */
  path: string | null
  parent?: string | null
  dirs: Array<{ name: string; path: string }>
  recent: Array<{ path: string; agent?: string }>
  roots: string[]
  /** Chosen folder (then the voice screens ask for the task). */
  cwd?: string
}

/** Short name of a folder path ("/home/me/projects/app" -> "app"). */
export const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** One paired device (bridge GET /devices, 0.7.1). */
export interface DeviceInfo {
  id: string
  name: string
  ua: string
  client: string
  first: number
  last: number
  legacy: boolean
  self: boolean
}

/** One card of the bot list (bridge GET /bots). */
export interface BotCard {
  id: string
  name: string
  purpose: string
  default?: boolean
  /** answer: it or one of its sessions waits for the owner; working: it or a session works. */
  state: 'answer' | 'working' | 'idle'
  /** Live sessions it started. */
  live: number
  asks?: number
  /** Its latest reply, one line. */
  last: string
  updatedAt?: number
  notice?: { turnId: string; at: number }
  /** Bot-list rows that are not bots: "+ 새 봇", "연결된 기기". */
  kind?: 'new' | 'devices' | 'editors' | 'history'
  /**
   * 0.7.2: a group of sessions no bot started (one per coordinator elsewhere, e.g. "Even2 (Mac)").
   * No conversation: it opens on its sessions; only 직접 지시 and 세션 끄기/닫기 per session.
   */
  group?: boolean
  /** Groups: finished sessions on its list. */
  past?: number
  /** Scinco integrations: the agent the bot runs on (`claude-code`, `codex`, `acp:<agent>`). */
  agent?: string
  /** Groups (0.7.4): can its bot be talked to from this server; `reason` (one line) when not. */
  /** `open`: the PC or bot (`pc-…`) to open instead. */
  reach?: { ok: boolean; reason?: string; open?: string }
  /** A bot on another PC: talked to from here, turned off / deleted / set up on that PC. */
  remote?: boolean
  /** Why its Orca Items may be missing from 확인 필요 (an older Orca, a PC that only shares its bots). */
  itemsNote?: string
}

/**
 * What the voice screens are for: a message to Glass, a new worker session, a question to Glass
 * about one session ("Glass에게 묻기"), or an instruction straight to that session ("직접 지시").
 */
export type Intent = 'glass' | 'new' | 'tell' | 'direct' | 'botname' | 'botpurpose' | 'notify'

/** A VS Code-family editor registered with the bridge (GET /editors; Scinco Link extension). */
export interface EditorInfo {
  id: string
  name: string
  app: string
  workspace: string[]
  activeFile?: string
  diagnostics?: { errors: number; warnings: number }
  connected: boolean
  lastSeen: number
}

/** The editor screen: its menu, or one of its lists (problems, open files, tasks). */
export interface EditorView {
  id: string
  mode: 'menu' | 'problems' | 'files' | 'tasks'
  /** List rows: label + what a tap sends to the editor. */
  items?: Array<{ label: string; detail?: string; action: 'open' | 'task'; args: Record<string, unknown> }>
  /** The last result ("열었어요: a.ts:5"). */
  note?: string
  loading?: boolean
}

/** One limit window of the AI account (bridge usage.ts). `left` is percent; `model`: that model family's own limit. */
export interface UsageWindow {
  kind: 'session' | 'weekly' | 'monthly' | 'model'
  model?: string
  left: number
  minutes: number
  resetsAt: number | null
  /** It limits the model in use. */
  applies: boolean
}

/** Model / effort of the Glass conversation (bridge GET /agent-settings). */
export interface AgentSettings {
  model: string | null
  effort: string | null
  models: Array<{ id: string; label: string }>
  efforts: string[]
  /** The current model with its version ("Opus 5.5"; bridge 0.7.0). */
  modelLabel?: string | null
  /** 0.8.5, a session's settings: why it cannot change right now (it is working or asking). */
  busy?: string
  /** What is left of the account this model runs on, read at `at`; absent: not known (older Orca, other tools). */
  usage?: { at: number; windows: UsageWindow[] }
}

/** "작업 현황 정리" (bridge GET /bots/status, 0.7.3): ≤6 short lines, waiting on the owner first. */
export interface BotStatus {
  lines: string[]
  counts: { answer: number; working: number; done: number }
  at: number
}

/** Connection screens (shown while not connected): no token yet, first try, lost and retrying, gave up. */
export type Link = 'pair' | 'connecting' | 'retry' | 'offline'

export interface Done {
  prompt?: string
  text: string
  status?: 'completed' | 'failed' | 'cancelled'
  changedFiles?: string[]
  tests?: { passed: number; failed: number } | null
}

export interface Ui {
  screen: ScreenId
  connected: boolean
  /** 0.7.0: the bots on the list, the one open now, and the cursor on the bot list. */
  bots: BotCard[]
  bot: { id: string; name: string; default?: boolean; group?: boolean; remote?: boolean }
  /** Every PC (one level above the bots), the one `bots` belongs to (its key), the cursor. */
  pcs?: MergedPc[]
  pc?: string
  pcFocus?: number
  botFocus: number
  /** "+ 새 봇" in progress: the spoken name, then the purpose. */
  newBot?: { name?: string; purpose?: string }
  /** The bridge can make bots (orca / fake backends). */
  canCreate?: boolean
  sessions: Session[]
  listFocus: number
  /** The opened session (header name, full-view text for read-only sessions). */
  session?: Session
  /** Focused button on button screens. */
  focus: number
  /** Full-view page (0-based). */
  page: number
  /** Second confirm: the dangerous button was tapped once. */
  armed: boolean
  // The Glass conversation (main session).
  prompt?: string
  /** Streaming reply with META-prefixed tool lines. */
  reply: string
  active: boolean
  lastTool?: string
  approval?: Approval
  /** Last finished answer of the main session. */
  done?: Done
  /** Connection screen while `connected` is false (default 'connecting'). */
  link?: Link
  /** Bridge host shown on the connection screens. */
  host?: string
  /** Reconnect attempt (1-based) and seconds until the next one. */
  attempt?: number
  retryIn?: number
  /**
   * Something needs the owner elsewhere: a bordered banner replaces the footer for a few seconds.
   * `bot` = it comes from that bot (another bot asks / sent a notice); else a session of this bot.
   */
  banner?: { id: string; name: string; bot?: string; botName: string; kind?: 'answer' | 'notice'; pc?: string }
  /** An open Orca Item with several questions: the answers so far (`id`: the item's row). */
  picks?: { id: string; list: string[] }
  /** The voice screens start a new request from the list instead of replying in a session. */
  fresh?: boolean
  /** Voice: new worker session / instruction about `session` (default: talk to Glass). */
  intent?: Intent
  /** "연결된 기기" (0.7.1): the paired devices (null while loading). */
  devices?: DeviceInfo[] | null
  /** The app version. Not drawn on the glasses: the header has the usage left; the phone page shows the version. */
  version?: string
  /** "작업 현황 정리" (0.7.3): the bridge's short status of the open bot (null while loading). */
  status?: BotStatus | null
  /** "봇 끄기" confirm (0.7.3): live sessions that would be stopped. */
  offCount?: number
  /** Model picker (Level 1 "모델·노력"): what Glass runs on, and which list is open. */
  settings?: AgentSettings
  pick?: 'model' | 'effort'
  /**
   * 0.8.5: the model screen is about this session (its id), not the bot; `sessionSettings` holds
   * that session's model (also shown on the session screen's header).
   */
  settingsFor?: string
  sessionSettings?: AgentSettings & { id?: string }
  /**
   * 1.0.7: what is left of the account of a bot or session on another PC (bridge GET /limit, that PC's own report),
   * by `limitKey`; null: asked, none known.
   */
  remoteLimits?: Record<string, AgentSettings['usage'] | null>
  /**
   * 1.0.8: the switch for a paired PC's limits ("한도 보내기"), by the PC's `key`; null: asked, that PC has none (it never
   * sent its limits, or its hub's bridge is older). Only for PCs another bridge reaches; a PC's own bridge reads its
   * accounts itself.
   */
  pcLimits?: Record<string, LimitSwitch | null>
  /** Agent / folder picker for "+ 새 세션" and "+ 새 봇" (screen 'where'). */
  where?: Where
  /** Editors attached to the bridge (Scinco Link), and the open editor screen. */
  editors?: EditorInfo[]
  editor?: EditorView
  /** Continuity: the saved history the phone keeps (readable with the PC off), and where the history screen is. */
  memory?: MemorySnapshot
  history?: { level: 'bots' | 'sessions' | 'read'; bot?: string; session?: string }
  /** The wake word's settings (public edition): the app's own, the same state as on the phone page. */
  wake?: WakeView
  // Voice.
  levels: number[]
  heard: string
  voiceNote?: string
  toast?: string
  error?: string
}

export interface Box {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
  text: string
  /** Text brightness 0-4. */
  color: number
  border?: boolean
  capture?: boolean
}

export interface Button {
  label: string
  action: string
  /** Option number on choice buttons ("1", "2", …). */
  n?: number
  /** The agent's recommended option. */
  rec?: boolean
  /** Runs only on a second tap (dangerous). */
  arm?: boolean
  /** Shorter label for the narrow right column. */
  short?: string
  /** 0.8.2: a work item ("#1 …") drawn in the left list of the bot screen, not in the right column. */
  left?: boolean
  /** 0.8.7: drawn dimmer (확인 필요 (0): nothing waits, but it keeps its place). */
  dim?: boolean
}

// Geometry.
const W = 576
const HEADER = { x: 8, y: 0, w: 560, h: 28 }
const FOOTER = { x: 8, y: 261, w: 560, h: 27 }
const LEFT_X = 8
const LEFT_W = 360
export const LEFT_TEXT_W = LEFT_W - 8
/** Shown when a voice clip held no usable speech (silence, noise, Whisper's made-up lines). */
export const NOT_HEARD = tr('못 알아들었어요, 다시 말해 주세요')
const BUBBLE = { x: 68, y: 38, w: 300, h: 37 }
const BUBBLE_TEXT_W = BUBBLE.w - 2 * (1 + 4) - 6
const BTN = { x: 384, y: 38, w: 188, h: 50, gap: 6 }
const BTN_TEXT_W = BTN.w - 2 * (1 + 10) - 6
export const MAX_BUTTONS = 4
const CARD = { x: 4, y: 34, w: W - 8, h: 70, gap: 6 }
const CARD_TEXT_W = CARD.w - 2 * (1 + 7) - 6
export const CARDS = 3
// Bot cards (0.7.0): three lines (name + state, purpose, last words), two per screen.
// 1.0.6: two lines (mark, name and state; last words), three per screen like the session and PC cards.
const BOT_CARD_H = CARD.h
const BOT_CARD_TEXT_W = CARD_TEXT_W
export const BOT_CARDS = 3
const FULL = { x: 8, y: 34, w: 560, h: 224 }
// 1.0.6: under the shared header + text container's fourth line (the voice screens are grid screens).
const BOX = { x: 8, y: 112, w: LEFT_W, h: 146 }
const BOX_TEXT_W = BOX.w - 2 * (1 + 6) - 6
const BOX_LINES = 4
const BANNER = { x: 4, y: 258, w: W - 8, h: 30 }
// Full-width choice list (option labels too long for the right column): question on top, then
// one bordered row per option (1-2 lines), paged when they do not all fit.
const Q = { x: 8, y: 32, w: 560 }
const OPT = { x: 8, w: 560, gap: 3, bottom: 256 }
const OPT_PAD = 3
const OPT_TEXT_W = OPT.w - 2 * (1 + OPT_PAD) - 6
const optH = (lines: number) => lines * 27 + 2 * (1 + OPT_PAD)

/** Border/padding of bordered boxes, by container role (glasses.ts). */
export const PADDING: Record<string, number> = { col: 2, bubble: 4, btn: 10, card: 7, bot: 7, box: 6, banner: 0, opt: OPT_PAD, key: 4 }

// 0.8.10 (owner): every button is its own bordered box, always in the same six slots. The G2 draws at
// most MAX_BOXES text containers per page (Even docs, Display), so on these screens the header and
// the left text share one container ('left'); with the footer that leaves six for the buttons.
// More than six: a window of six that follows ▶; the footer's right end, under the column, says what is
// out of view and which way: "▼ 7 작업 멈추기" (one button) or "▼ 3개 더" (several).
export const MAX_BOXES = 8
export const KEYS = 6
const KEY = { x: BTN.x, y: 4, w: BTN.w, h: 38, gap: 4 }
const KEY_TEXT_W = KEY.w - 2 * (1 + 4) - 6
/** The shared header + text container: the header line, an empty line, then up to GRID_LINES lines. */
const SIDE = { x: LEFT_X, y: 0, w: LEFT_W, h: 258 }
export const GRID_LINES = 7

/** Screens drawn with the six button slots (by screen, never by how many buttons there are now). */
export function gridScreen(ui: Ui): boolean {
  if (ui.screen === 'history') return ui.history?.level !== 'read'
  // 1.0.6: every screen with buttons in the right column draws them in the same six slots.
  if (!ui.connected) return true
  // 1.0.6: an approval too, so its buttons sit where every other screen's do.
  if (ui.screen === 'convo') return convoKind(ui) !== 'ask' || askLayout(ui) === 'column'
  return ['result', 'session', 'botset', 'asks', 'status', 'model', 'devices', 'editor', 'where', 'wake', 'wakerec', 'stop', 'botoff', 'botdel', 'speak', 'heard'].includes(ui.screen)
}

/** First button shown in the six slots: the one after ▶ stays visible; on a left item, the last six. */
export function keysTop(count: number, focus: number): number {
  const last = Math.max(0, count - KEYS)
  return focus < 0 ? last : Math.max(0, Math.min(focus - (KEYS - 2), last))
}

/** Recordings of the wake phrase (wake-control.ts TAKES). */
const WAKE_TAKES = 3

const BRIGHT = 4
const DIM = 2

// 1.0.6 (glasses readable): one meaning per mark on every screen and in the Widget: ● waits on the owner,
// ○ works, ■ done or idle. The footer's ● / ●● are taps; nothing else uses ● (no "on", no recorded take).
const ICON: Record<SessionState, string> = { answer: '●', working: '○', done: '■' }
const STATE_LABEL: Record<SessionState, string> = { answer: tr('답변 필요'), working: tr('작업 중'), done: tr('완료') }

/** Ends a sentence ("…했어요.", "끝났습니다", "Done.", "몇 번으로 할까요?"). */
const SENTENCE_END = /([.!?。？！]["')\]]?|[다요죠까])$/

/**
 * At most `max` lines of `lines` (one paragraph's wrapped lines or several): whole, or cut where a sentence
 * ends when that keeps at least half of them, else the last line ends in "…". A glance reads whole sentences.
 */
export function cutLines(lines: string[], max: number, width = LEFT_TEXT_W, keep = Math.ceil(max / 2)): string[] {
  if (max <= 0) return []
  if (lines.length <= max) return lines
  for (let n = max; n >= Math.max(1, keep); n--) {
    if (SENTENCE_END.test(lines[n - 1].trim())) return trimBlank(lines.slice(0, n))
  }
  // A sentence that ends inside a line ("…payments. Today a…"): cut the line after it.
  for (let n = max; n >= Math.max(1, keep); n--) {
    const at = [...lines[n - 1].matchAll(/[.!?。？！]["')\]]?(?=\s)/g)].at(-1)
    if (at && at.index! > 0) return [...lines.slice(0, n - 1), lines[n - 1].slice(0, at.index! + at[0].length)]
  }
  const head = lines.slice(0, max)
  // Not on an empty line: the "…" goes after the last words shown.
  while (head.length > 1 && !head.at(-1)!.trim()) head.pop()
  head[head.length - 1] = fit(head.at(-1)! + ' …', width)
  return head
}

const trimBlank = (l: string[]) => {
  const out = [...l]
  while (out.length && !out.at(-1)!.trim()) out.pop()
  return out
}

/** Questions that ask to run something hard to undo get the "approve" screen and a second tap. */
const DANGER = /push|배포|deploy|merge|머지|삭제|지우|delete|remove|\brm\b|reset|force|drop|publish|release|릴리스|운영|prod/i

export function isDangerous(a: Approval): boolean {
  return !a.options || DANGER.test(`${a.summary} ${a.command ?? ''}`)
}

/** Options that decline or put off ("취소/보류", "나중에", "아니요") never need a second tap. */
const SAFE_OPTION = /취소|보류|나중|아니|안\s?함|안 ?해|하지\s?않|그만|멈추|중단|건너|그대로|유지|대기|기다|no\b|cancel|skip|later|hold/i

/** A dangerous question's non-declining option runs only on a second tap. */
export function riskyOption(a: Approval, option: string): boolean {
  return !!a.options && DANGER.test(`${a.summary} ${a.command ?? ''}`) && !SAFE_OPTION.test(option)
}

/** "1 진행 (추천)": the text of a choice button. */
export function choiceText(b: Button): string {
  return b.n ? `${b.n} ${b.label}${b.rec ? tr(' (추천)') : ''}` : b.label
}

/** 'column': every option fits one right-column button; 'list': full-width rows (long labels). */
export function askLayout(ui: Ui): 'column' | 'list' {
  const list = buttons(ui)
  return list.every((b) => !b.n || px('▶ ' + clean(choiceText(b))) <= BTN_TEXT_W) ? 'column' : 'list'
}

/** What the approve button does, said as a person would ("배포하기"); the question's words count before the command's. */
const ACTION_WORDS: Array<[RegExp, string]> = [
  [/배포|deploy|publish|release|릴리스/i, '배포하기'],
  [/push/i, '푸시하기'],
  [/merge|머지|합치/i, '합치기'],
  [/삭제|지우|delete|remove|\brm\b/i, '삭제하기'],
  [/reset|되돌/i, '되돌리기'],
]

/** "배포하기" from the question or command; the first option otherwise. */
export function actionLabel(a: Approval): string {
  for (const text of [a.summary, a.command ?? '']) {
    const hit = ACTION_WORDS.find(([re]) => re.test(text))
    if (hit) return tr(hit[1])
  }
  return a.options?.[0] ?? tr('실행하기')
}

export type ConvoKind = 'ask' | 'approve' | 'work'

export function convoKind(ui: Ui): ConvoKind {
  // A question with options always shows them as numbered buttons (dangerous ones need a second
  // tap); only a backend permission prompt without options gets the approve screen.
  if (ui.approval) return ui.approval.options?.length ? 'ask' : 'approve'
  return 'work'
}

/** The reply has text before the question (worth a "전체 보기" button). */
function hasPreface(ui: Ui): boolean {
  return ui.reply.split('\n').some((l) => l.trim() && !l.startsWith(META))
}

/** Buttons of the connection screens (+ "기록 보기" when the phone keeps saved history). */
function linkButtons(ui: Ui): Button[] {
  const hist: Button[] = hasMemory(ui) ? [{ label: tr('기록 보기'), action: 'hist:open' }] : []
  switch (ui.link ?? 'connecting') {
    case 'pair': return [{ label: tr('다시 확인'), action: 'retry' }, ...hist]
    case 'retry': return [{ label: tr('지금 다시 시도'), action: 'retry' }, ...hist]
    case 'offline': return [{ label: tr('다시 시도'), action: 'retry' }, ...hist, { label: tr('연결 코드 다시 넣기'), action: 'repair' }]
    default: return []
  }
}

export const hasMemory = (ui: Ui) => !!ui.memory?.bots.some((b) => b.sessions.length)

// ── Saved history (Continuity) ──────────────────────────────────────────────────────────────
export function historyBot(ui: Ui): MemBot | undefined {
  return ui.memory?.bots.find((b) => b.id === ui.history?.bot)
}
export function historySession(ui: Ui): MemSession | undefined {
  return historyBot(ui)?.sessions.find((x) => x.id === ui.history?.session)
}
export function historyLines(ui: Ui): string[] {
  const b = historyBot(ui), x = historySession(ui)
  if (!b || !x) return [tr('(기록 없음)')]
  // 1.0.6: the owner's lines say "Me" in English too (memory.ts writes "나").
  return sessionText(x, b.name).map((l) => l.replace(/^나 · /, `${tr('나')} · `)).flatMap((l) => (l ? wrap(clean(l), W - 20) : ['']))
}
export const historyPages = (ui: Ui) => pageStarts(historyLines(ui)).length

function historyButtons(ui: Ui): Button[] {
  const h = ui.history
  if (!ui.memory || !h) return [{ label: tr('닫기'), action: 'hist:back' }]
  // 1.0.6: names only, so a box does not end in "…" after a date; the left side has when and how many.
  if (h.level === 'bots') return ui.memory.bots.filter((b) => b.sessions.length).map((b) => ({ label: b.name, action: `hist:bot:${b.id}` }))
  if (h.level === 'sessions') return (historyBot(ui)?.sessions ?? []).map((x) => ({ label: x.title, action: `hist:read:${x.id}` }))
  return []
}

/** A session of its own: not the bot's conversation, the button test or an Orca Item. */
const isSession = (s: Session): boolean => !s.main && !s.test && !s.item

/** Live (needs-answer or working) sessions Glass started. */
export function liveSessions(ui: Ui): Session[] {
  return ui.sessions.filter((s) => isSession(s) && s.state !== 'done')
}

/** Finished sessions ("지난 세션"), newest first. */
export function pastSessions(ui: Ui): Session[] {
  return ui.sessions.filter((s) => isSession(s) && s.state === 'done').sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

/** "세션 2 ●": live sessions, ● when one needs an answer, ○ when they only work. */
export function sessionsLabel(ui: Ui): string {
  const live = liveSessions(ui)
  const mark = live.some((s) => s.state === 'answer') ? ' ●' : live.length ? ' ○' : ''
  return tr('세션 {0}{1}', live.length, mark)
}

/**
 * The session Glass's latest words are about (a worker it started or one that finished): its
 * dispatch id, or failing that its name, appears in the reply. The newest such session wins.
 */
export function relatedSession(ui: Ui): Session | undefined {
  const text = ui.active || ui.approval ? `${ui.reply}\n${ui.approval?.summary ?? ''}` : (ui.done?.text ?? '')
  if (!text.trim()) return undefined
  const others = ui.sessions.filter(isSession).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  return others.find((s) => s.dispatchId && text.includes(s.dispatchId))
    ?? others.find((s) => s.name.trim().length >= 2 && text.includes(s.name.trim()))
}

/** Level 1 buttons that are always there: the sessions, the session Glass just talked about. */
function botNav(ui: Ui): Button[] {
  const rel = relatedSession(ui)
  return [
    // 1.0.6: the same words as on the bot screen (was "세션 2 ●").
    { label: tr('전체 세션 보기'), action: 'sessions' },
    ...(rel ? [{ label: tr('세션 보기'), action: 'related' }] : []),
  ]
}

const SETTINGS_BTN: Button = { label: tr('모델·노력'), action: 'settings' }
/** 0.8.5: the session screen's "모델·노력" (same label and picker as the bot's). */
const SESSION_SETTINGS_BTN: Button = { label: tr('모델·노력'), action: 'ssettings' }

/** The model / effort the model screen shows: the open session's (0.8.5) or the bot's. */
export function pickSettings(ui: Ui): AgentSettings | undefined {
  if (!ui.settingsFor) return ui.settings
  return ui.sessionSettings?.id === ui.settingsFor ? ui.sessionSettings : undefined
}

/** The open session's header right side, once loaded: what is left (1.0.6; its model is in 설정). */
export function sessionModelText(ui: Ui): string {
  const st = ui.sessionSettings
  if (st && ui.session && st.id === ui.session.id && st.models) return usageRight(st)
  return ui.session ? usageRight(remoteUsage(ui, ui.session.id)) : ''
}

/** A bot, or a PC's sessions, that run on another PC behind this bridge (a hub's `pc-<hex8>[.<bot>]`). */
export const onOtherPc = (ui: Pick<Ui, 'bot'>): boolean => !!ui.bot?.remote || /^pc-[0-9a-f]{8}$/.test(ui.bot?.id ?? '')
export const limitKey = (bot: string, session?: string): string => (session ? `${bot}#${session}` : bot)
/**
 * 1.0.7: what is left of the account a bot (or `session`) on another PC runs on, once loaded: that PC's own, for
 * that bot's tool. Undefined for this PC's bots (theirs is in their settings) and while not known.
 */
export function remoteUsage(ui: Ui, session?: string): Pick<AgentSettings, 'usage'> | undefined {
  if (!ui.bot || !onOtherPc(ui) || (!session && isGroup(ui))) return undefined
  const u = ui.remoteLimits?.[limitKey(ui.bot.id, session)]
  return u ? { usage: u } : undefined
}

// ── Usage left (owner: in place of the version) ───────────────────────────────────────────────
/** Older than this, the numbers are shown as unknown. */
export const USAGE_OLD_MS = 30 * 60_000
/**
 * At or below this percent the number is marked with "!" (1.0.6: 25, owner; the same everywhere: the glasses'
 * headers, 설정, the phone page and the Widget, relay/worker.js LIMIT_LOW).
 */
export const USAGE_LOW = 25

/**
 * What can be said now: the windows still running, and the tightest one that limits the model in use.
 * `tight` undefined = unknown (old data, or every window has been reset since). Null: no data at all,
 * then nothing is shown.
 */
export function usageNow(st?: Pick<AgentSettings, 'usage'>, now = Date.now()): { windows: UsageWindow[]; tight?: UsageWindow } | null {
  const u = st?.usage
  if (!u?.windows.some((w) => w.applies)) return null
  const windows = now - u.at > USAGE_OLD_MS ? [] : u.windows.filter((w) => !w.resetsAt || w.resetsAt > now)
  // Equally tight: the longer one, it stays that way longer.
  const tight = windows.filter((w) => w.applies).sort((a, b) => a.left - b.left || b.minutes - a.minutes)[0]
  return { windows, tight }
}

/** "주간 6% 남음", "5시간 95% 남음", "Fable 주간 40% 남음"; "! " in front when little is left. */
export function windowText(w: UsageWindow): string {
  const name = w.kind === 'session' ? (w.minutes >= 60 ? tr('{0}시간', Math.round(w.minutes / 60)) : tr('세션')) : w.kind === 'monthly' ? tr('월간') : w.kind === 'model' ? tr('{0} 주간', w.model) : tr('주간')
  return (w.left <= USAGE_LOW ? '! ' : '') + tr('{0} {1}% 남음', name, w.left)
}

/** Every window with its reset in local time, the model's own limits first (설정, phone page); [] without data. */
export function usageLines(st?: Pick<AgentSettings, 'usage'>, now = Date.now()): string[] {
  const u = usageNow(st, now)
  if (!u) return []
  if (!u.tight) return [tr('남은 한도: 알 수 없음 (오래된 정보)')]
  return [...u.windows].sort((a, b) => Number(b.applies) - Number(a.applies))
    .map((w) => (w.resetsAt ? tr('{0} · {1} 리셋', windowText(w), shortTime(w.resetsAt)) : windowText(w)))
}

/** The bot screen's own buttons (0.7.3), always these four first and in this order. */
export const BOT_BUTTONS: readonly Button[] = [
  { label: tr('직접 말하기'), action: 'speak' },
  { label: tr('작업 현황 정리'), action: 'status', short: tr('작업 현황') },
  { label: tr('전체 세션 보기'), action: 'sessions' },
  { label: tr('봇 끄기'), action: 'offask' },
]

/** 0.8.5 "글보기": the reader (the latest reply, scrolled to the end); always the first button. */
export const READ_BUTTON: Button = { label: tr('글보기'), action: 'full' }

/** 0.8.7 "설정": the second level of the bot screen (모델·노력, 봇 끄기, 봇 삭제) and of a session (모델·노력). */
export const SET_BUTTON: Button = { label: tr('설정'), action: 'botset' }

/**
 * 0.8.7 (owner): the bot screen's fixed order, numbered: 1 글보기, 2 확인 필요 (n) (always there,
 * dim at 0, so nothing shifts), 3 직접 말하기, 4 작업 현황, 5 전체 세션 보기, 6 설정; then 7 작업 멈추기
 * while it works or 7 다시 시도 after a failure.
 * After 0.9.2 (owner): the numbers count the buttons that are shown, from 1 with no gap. A group has no
 * 글보기, so it reads 1 확인 필요 … 5 설정. The order stays; the number is a label (the action goes by
 * the button, never by its number).
 */
export function botColumn(ui: Ui, first: Button | null): Button[] {
  const n = askItems(ui).length
  const list: Button[] = [
    ...(first ? [first] : []),
    { label: tr('확인 필요 ({0})', n), action: 'asks', ...(n ? {} : { dim: true }) },
    ...BOT_BUTTONS.filter((b) => b.action !== 'offask'),
    SET_BUTTON,
    ...(!isGroup(ui) && ui.active ? [{ label: tr('작업 멈추기'), action: 'stopask' }] : []),
    ...(!isGroup(ui) && !ui.active && ui.done?.status === 'failed' ? [{ label: tr('다시 시도'), action: 'rerun' }] : []),
  ]
  return list.map((b, i) => ({ ...b, n: i + 1 }))
}

/** The wake word's settings: 켜기·끄기, 녹음, 녹음 지우기 (second tap; only when there is one). */
export function wakeButtons(ui: Ui): Button[] {
  const w = ui.wake
  const list: Button[] = !w ? [] : [
    { label: w.on ? tr('끄기') : tr('켜기'), action: w.on ? 'wake:off' : 'wake:on' },
    { label: w.takes >= WAKE_TAKES ? tr('다시 녹음') : tr('녹음하기 ({0}/3)', w.takes), action: 'wake:rec' },
    ...(w.takes ? [{ label: tr('녹음 지우기'), action: 'wake:clear', arm: true }] : []),
  ]
  return [...list.map((b, i) => ({ ...b, n: i + 1 })), { label: tr('돌아가기'), action: 'botset' }]
}

/** While recording: how to stop; after a take that was not heard also once more. */
function wakeRecButtons(ui: Ui): Button[] {
  const p = ui.wake?.rec?.phase
  return [...(p === 'missed' || p === 'nomic' ? [{ label: tr('다시 녹음'), action: 'wake:again' }] : []), { label: tr('그만하기'), action: 'wake:cancel' }]
}

/** What "설정" holds: the bot's 모델·노력 / 봇 끄기 / 봇 삭제 (never Glass), or the open session's 모델·노력. */
export function setButtons(ui: Ui): Button[] {
  const session = !!ui.session && !ui.session.main && !ui.session.test
  const s = ui.session
  const live = s && s.state !== 'done'
  const list: Button[] = session ? [
        ...(s?.settings ? [SESSION_SETTINGS_BTN] : []),
        // Its two-step confirm: the first tap arms, the second closes.
        ...(s && (!live || s.canStop) ? [{ label: ui.armed ? tr('한 번 더 누름') : live ? tr('세션 끄기') : tr('세션 닫기'), action: 'kill', arm: true }] : []),
      ]
    // A bot (or the sessions) of another PC is set up and turned off on that PC.
    : !ownBot(ui) ? [] : [
        ...(isGroup(ui) ? [] : [SETTINGS_BTN]),
        { label: tr('봇 끄기'), action: 'offask' },
        // 0.7.1: delete for good (a warning screen first); never Glass.
        ...(!isGroup(ui) && ui.bot && !ui.bot.default ? [{ label: tr('봇 삭제'), action: 'botdel' }] : []),
      ]
  // The wake word is the app's own setting: under 설정 of every bot, a group and another PC's bot too.
  if (!session && ui.wake) list.push({ label: tr('헤이 신코'), action: 'wake' })
  return [...list.map((b, i) => ({ ...b, n: i + 1 })), { label: tr('돌아가기'), action: 'setback' }]
}

/** One session's actions: the numbered options of its question, 직접 지시, 묻기, 끄기·닫기 (second tap). */
function sessionActions(ui: Ui): Button[] {
  const s = ui.session
  if (s?.item) {
    const d = itemQuestion(ui)
    return [
      ...(d?.options ?? []).map((o, i) => ({ label: o.label, action: `sopt:${i}`, n: i + 1, rec: i === d!.recommended, arm: riskyPick(s, d!, o) })),
      d ? { label: tr('기타 · 말로 답하기'), short: tr('기타 · 말로'), action: 'direct' } : { label: tr('말로 답하기'), action: 'direct' },
    ]
  }
  const live = s && s.state !== 'done'
  // 0.8.2: a worker's question with numbered options gets the numbered choice buttons first.
  const c = sessionChoices(s)
  const a = s ? { summary: s.summary, options: c.options } as Approval : undefined
  return [
    ...c.options.map((o, i) => ({ label: o, action: `sopt:${i}`, n: i + 1, rec: i === c.recommended, arm: riskyOption(a!, o) })),
    ...(takesDirect(s) ? [{ label: tr('직접 지시'), action: 'direct' }] : []),
    // A group has no bot to ask.
    // On the glasses "봇에게 묻기": a long bot name would leave "결제 서버 유지보…" in the box.
    ...(isGroup(ui) ? [] : [{ label: tr('{0}에게 묻기', botName(ui)), short: tr('봇에게 묻기'), action: 'tell' }]),
    // 0.8.7: the last is 설정 (this session's 모델·노력 and 세션 끄기·닫기), like the bot's.
    ...(s && (s.settings || !live || s.canStop) ? [SET_BUTTON] : []),
  ]
}

// ── Orca Items in "Needs you": answered on the session screen, one question after another ───────
/** How many of the open item's questions are answered already. */
export const itemStep = (ui: Ui): number => (ui.picks && ui.picks.id === ui.session?.id ? ui.picks.list.length : 0)

/** The question the open item asks now (none: it is answered in the owner's own words). */
export function itemQuestion(ui: Ui): ItemDecision | undefined {
  return ui.session?.item?.decisions[itemStep(ui)]
}

/** An option that deletes, ships or overwrites something, going by everything said about it. */
function riskyPick(s: Session, d: ItemDecision, o: { label: string; detail?: string }): boolean {
  return DANGER.test([s.name, d.question, o.label, o.detail ?? ''].join(' ')) && !SAFE_OPTION.test(o.label)
}

/** One answer to the open item: more questions to go (`picks`), or everything to send (`text`). */
export function itemAnswer(ui: Ui, s: Session, answer: string): { picks: NonNullable<Ui['picks']> } | { text: string } {
  const ds = s.item?.decisions ?? []
  const list = [...(ui.picks?.id === s.id ? ui.picks.list : []), answer]
  if (list.length < ds.length) return { picks: { id: s.id, list } }
  return { text: ds.length > 1 ? ds.map((d, i) => `${d.question} → ${list[i]}`).join('\n') : answer }
}

/** The item screen's left side: the question, then what it says, or the whole option under ▶. */
function itemLeft(ui: Ui, s: Session): string[] {
  const d = itemQuestion(ui)
  const n = s.item!.decisions.length
  const q = d ? `${n > 1 ? `${itemStep(ui) + 1}/${n} ` : ''}${d.question}${d.multi ? ` ${tr('(여러 개면 말로)')}` : ''}` : s.summary
  const cutTo = (lines: string[], max: number) => (lines.length > max ? [...lines.slice(0, max - 1), fit(lines[max - 1] + ' …', LEFT_TEXT_W)] : lines)
  const top = cutTo(wrap(clean(q).replace(/\s+/g, ' '), LEFT_TEXT_W), 3)
  const at = buttons(ui)[ui.focus]
  const o0 = at?.action.startsWith('sopt:') ? d?.options[Number(at.action.slice(5))] : undefined
  // 1.0.6: the option under ▶ only when its box cuts it or it says more; else the item's own words.
  const o = o0 && (o0.detail || px('▶ ' + clean(choiceText(at!))) > KEY_TEXT_W) ? o0 : undefined
  const more = o
    ? [...wrap(`${at!.n} ${clean(o.label)}${at!.rec ? tr(' (추천)') : ''}`, LEFT_TEXT_W), ...(o.detail ? wrap(clean(o.detail), LEFT_TEXT_W) : [])]
    // The question is on top already: not once more as the text's last line.
    : saidLines((s.item!.body || s.text || '').split('\n').filter((l, i, all) => i < all.length - 1 || clean(l).trim() !== clean(q).trim()).join('\n'), LEFT_TEXT_W).filter((l) => l)
  return [...top, '', ...cutTo(more, GRID_LINES - top.length - 1)]
}

/**
 * A session screen's left side (1.0.6). Asking with options: its question first (the options are the buttons),
 * then what came before it. Working: how far (bar and step), then its latest words. Else its words, cut at a
 * sentence's end.
 */
function sessionLeft(s: Session): string[] {
  const raw = (s.text || s.summary || tr('(아직 내용이 없어요)')).replace(/\r\n?/g, '\n')
  const options = sessionChoices(s).options
  if (options.length) {
    const lines = raw.split('\n')
    while (lines.length && !lines.at(-1)!.trim()) lines.pop()
    const rest = lines.slice(0, Math.max(0, lines.length - options.length))
    while (rest.length && !rest.at(-1)!.trim()) rest.pop()
    const cut = rest.map((l) => l.trim()).lastIndexOf('')
    const q = rest.slice(cut + 1).join(' ').replace(/^\s*(확인 필요|Needs you)\s*:\s*/i, '') || s.summary
    const ask = cutLines(wrap(clean(q).replace(/\s+/g, ' ').trim(), LEFT_TEXT_W), 4)
    const before = saidLines(rest.slice(0, Math.max(0, cut)).join('\n'), LEFT_TEXT_W)
    return [...ask, ...(before.length ? ['', ...cutLines(before, GRID_LINES - ask.length - 1)] : [])]
  }
  const said = saidLines(raw, LEFT_TEXT_W)
  const prog = s.state === 'done' ? null : progressOf(s.text ?? '')
  const how = prog ? [fit(`${bar(prog.done, prog.total, 8)}  ${prog.done}/${prog.total}`, LEFT_TEXT_W), ...(prog.step ? [fit(clean(prog.step), LEFT_TEXT_W)] : [])] : []
  return [...how, ...(how.length && said.length ? [''] : []), ...cutLines(said, GRID_LINES - (how.length ? how.length + 1 : 0))]
}

// ── Work items (0.8.2): the bot's sessions as a numbered list "#1 …", like the status summary ──

/**
 * The bot's work items, numbered #1..n in this order: needs the owner (the bot's own question
 * first), then working, then done; newest first inside each. The bot's own row only while it asks.
 */
export function workItems(ui: Ui): Session[] {
  return sortSessions(ui.sessions.filter((s) => !s.kind && !s.test && (!s.main || s.state === 'answer')))
}

/** The items that need the owner (questions, approvals): #1..n, the same numbers as on the bot screen. */
export function askItems(ui: Ui): Session[] {
  return workItems(ui).filter((s) => s.state === 'answer')
}

/** "● #1 리서치 — 어느 쪽으로 할까요?": one line of the numbered list (icon, number, name, summary). */
export function itemText(ui: Ui, s: Session, i: number): string {
  const name = clean(s.main ? botName(ui) : s.name).replace(/\s+/g, ' ').trim()
  const sum = clean(s.summary || '').replace(/\s+/g, ' ').trim()
  return `${ICON[s.state]} #${i + 1} ${name}${sum ? ` — ${sum}` : ''}`
}

/** "확인 필요 (2)": only when something waits on the owner (hidden at 0). */
function asksButton(ui: Ui): Button[] {
  const n = askItems(ui).length
  return n ? [{ label: tr('확인 필요 ({0})', n), action: 'asks' }] : []
}

/** "● 결제 재시도 정책 정리": one work on the bot screen, its mark and name (its words are one tap away). */
export function itemRow(ui: Ui, s: Session): string {
  return fit(`${ICON[s.state]} ${clean(s.main ? botName(ui) : s.name).replace(/\s+/g, ' ').trim()}`, LEFT_TEXT_W - px('▶ '))
}

/**
 * 0.8.5: the bot screen's left side, fixed: a short preview (the reply's start, or a group's
 * purpose and reach line), then as many works as fit, one line each; the rest is "외 N건".
 * 1.0.6: the preview is whole sentences (up to three lines), the works are a board like the Widget's:
 * mark and name, no number (the numbers on the screen are the buttons'), no cut summary.
 */
export function botLeft(ui: Ui): { top: string[]; items: Session[]; more: number } {
  const all = workItems(ui)
  let top: string[] = []
  if (isGroup(ui)) {
    const card = groupCard(ui)
    const blocked = groupBlocked(ui)
    // 1.0.6: what it is in full (two lines) when nothing else needs saying; one line beside the reason it cannot be reached.
    const what = clean(card?.purpose || tr('다른 곳에서 띄운 세션'))
    top = blocked
      ? [fit(what, LEFT_TEXT_W), ...wrap(tr('말하기 불가: {0}', blocked), LEFT_TEXT_W).slice(0, 2)]
      : cutLines(wrap(what, LEFT_TEXT_W), 2, LEFT_TEXT_W, 1)
  } else if (ui.done) {
    const lines = resultAll(ui.done)
    // The answer's first paragraph; a short one gets the next too.
    const blank = (from: number) => {
      const i = lines.indexOf('', from)
      return i < 0 ? lines.length : i
    }
    let end = blank(0)
    if (end < 2 && end < lines.length) end = blank(end + 1)
    top = all.length ? cutLines(lines.slice(0, end).filter((l) => l), 3, LEFT_TEXT_W, 1) : cutLines(lines, GRID_LINES)
  }
  const room = GRID_LINES - top.length - (top.length && all.length ? 1 : 0)
  const fits = all.length <= room ? all.length : Math.max(0, room - 1)
  return { top, items: all.slice(0, fits), more: all.length - fits }
}

/** The visible numbered items as focusable rows of the bot screen's left list. */
function itemButtons(ui: Ui): Button[] {
  return botLeft(ui).items.map((s, i) => ({ label: itemText(ui, s, i), action: `item:${s.id}`, left: true }))
}

/**
 * Numbered options at the end of a worker's question ("1. 진행" / "2) 보류"): the "확인 필요"
 * choice buttons of a session that waits on the owner (sent to it as a direct instruction).
 */
export function sessionOptions(s?: Session): string[] {
  return sessionChoices(s).options
}

/** The options and the recommended one ("(추천)") of a worker's question; bullets only right under a "?" line. */
export function sessionChoices(s?: Session): { options: string[]; recommended?: number } {
  const none = { options: [] }
  if (s?.item) {
    const d = s.item.decisions[0]
    return d ? { options: d.options.map((o) => o.label), ...(d.recommended !== undefined ? { recommended: d.recommended } : {}) } : none
  }
  if (!s || s.state !== 'answer' || !takesDirect(s)) return none
  const lines = (s.text || s.summary || '').split('\n').map((l) => l.trim())
  while (lines.length && !lines.at(-1)) lines.pop()
  const out: string[] = []
  let bullets = false
  let i = lines.length - 1
  for (; i >= 0; i--) {
    const m = /^(?:[-*]\s*)?\(?(\d{1,2})[.)]\s+(.+)$/.exec(lines[i])
    const d = m ? null : /^[-*•]\s+(.+)$/.exec(lines[i])
    if (!m && !d) break
    if (d) bullets = true
    out.unshift((m ? m[2] : d![1]).replace(/[*`]/g, '').trim())
    if (m && Number(m[1]) === 1) { i--; break }
  }
  if (bullets && !/[?？]\s*$/.test(lines[i] ?? '')) return none
  if (out.length < 2 || out.length > 6) return none
  const rec = out.findIndex((o) => /\((추천|recommended)\)/i.test(o))
  return { options: out.map((o) => o.replace(/\s*\((추천|recommended)\)\s*/i, ' ').trim()), ...(rec >= 0 ? { recommended: rec } : {}) }
}

/**
 * The bot screen header's right side: what is left of the AI account, always (1.0.6, owner), in the same
 * place and words: the tightest limit, "주간 38% 남음", "! 주간 6% 남음" when low. No model name: it is in
 * 설정 with every limit, and the corner stays short. A group has none (its account is on another PC).
 */
export function headRight(ui: Ui): string {
  if (isGroup(ui)) return ''
  return ui.settings ? usageRight(ui.settings) : usageRight(remoteUsage(ui))
}

/**
 * "주간 38% 남음" (the tightest limit), "한도 ?" when the reading is too old; '' without any. It stays on the
 * header's right end; the name gives way to it, never the state (render).
 */
function usageRight(st?: Pick<AgentSettings, 'usage'>): string {
  const u = usageNow(st)
  if (!u) return ''
  return ['', '', u.tight ? windowText(u.tight) : tr('한도 ?')].join('\t')
}

/** The open group's card (0.7.4: its reach line). */
export function groupCard(ui: Ui): BotCard | undefined {
  return isGroup(ui) ? ui.bots.find((b) => b.id === ui.bot.id) : undefined
}

/** Why the group's bot cannot be talked to from here, or null when it can (0.7.4). */
export function groupBlocked(ui: Ui): string | null {
  if (!isGroup(ui)) return null
  const r = groupCard(ui)?.reach
  return r?.ok ? null : (r?.reason ?? tr('이 봇은 이 서버에서 닿지 않아요. 세션은 그대로 볼 수 있어요'))
}

/** "세션 보기": the session the bot's latest words are about. */
function related(ui: Ui): Button[] {
  return relatedSession(ui) ? [{ label: tr('세션 보기'), action: 'related' }] : []
}

/** "대화 넘겨보기 1/3": the latest conversation, paged (the full view), when it does not fit. */
function readMore(ui: Ui): Button[] {
  const n = fullPages(ui)
  const said = ui.active || ui.approval ? ui.reply : (ui.done?.text ?? '')
  return said.trim() ? [{ label: tr('대화 넘겨보기{0}', n > 1 ? tr(' ({0}쪽)', n) : ''), short: n > 1 ? tr('대화 {0}쪽 보기', n) : tr('대화 보기'), action: 'full' }] : []
}

/** The open bot is this bridge's own (not one of another PC's). */
export const ownBot = (ui: Ui): boolean => !ui.bot?.remote && ownPc(currentPc(ui))
/** "직접 지시" works on it: a worker, or any session of a paired PC. */
export const takesDirect = (s?: Session): boolean => !!(s?.dispatchId || s?.canDirect)

// ── PCs (one level above the bots) ──────────────────────────────────────────────────────────
/** There is more than this PC: the PC list is the root. */
export const severalPcs = (ui: Pick<Ui, 'pcs'>): boolean => (ui.pcs?.length ?? 0) > 1
/** The PC whose bots are listed. */
export const currentPc = (ui: Pick<Ui, 'pcs' | 'pc'>): MergedPc | undefined => ui.pcs?.find((p) => p.key === ui.pc)
export const PC_ICON = { on: '●', limited: '◇', off: '○' } as const
const PC_WORD = { on: tr('켜짐'), limited: tr('말하기만'), off: tr('꺼짐') } as const

/** A PC card's right end on the glasses: only what is not "on and fine" ("● 답변 필요 1", "말하기만", "꺼짐 · 12/14 09:10"). */
function pcRight(p: MergedPc): string {
  if (p.asks) return tr('● 답변 필요 {0}', p.asks)
  if (p.state === 'off') return [PC_WORD.off, p.lastSeen ? shortTime(p.lastSeen) : ''].filter(Boolean).join(' · ')
  return p.state === 'limited' ? PC_WORD.limited : ''
}

/** A card's first line: `left`, and `right` at the card's right end. */
function cardHead(left: string, right: string): string {
  return right ? spreadIn(left, right, CARD_TEXT_W) : fit(left, CARD_TEXT_W)
}

/** "켜짐 · 답변 필요 1 · 세션 2" / "꺼짐 · 12/14 09:10". */
export function pcCardState(p: MergedPc): string {
  return [PC_WORD[p.state], p.asks ? tr('답변 필요 {0}', p.asks) : '', p.live ? tr('세션 {0}', p.live) : '', p.state === 'off' && p.lastSeen ? shortTime(p.lastSeen) : ''].filter(Boolean).join(' · ')
}

/** The second line of a PC card: its bots, or why there are none. */
export function pcCardLine(p: MergedPc): string {
  const bots = p.bots.filter((b) => !b.group)
  if (bots.length) return tr('봇 {0}', bots.length) + ' · ' + bots.map((b) => b.name).join(', ')
  return p.note ?? (p.bots.length ? tr('봇 없음 · 세션만') : tr('봇 없음'))
}

/** Why nothing can be said to the open bot (its PC is off), or null. Groups: groupBlocked. */
export function remoteBlocked(ui: Ui): string | null {
  if (!ui.bot?.remote || isGroup(ui)) return null
  const r = ui.bots.find((b) => b.id === ui.bot.id)?.reach
  return r && !r.ok ? (r.reason ?? tr('이 PC 는 꺼져 있어요')) : null
}

/** "집사 · 집 PC": the open bot's name with its PC when that is not the first one. */
function whereName(ui: Ui, name: string): string {
  const p = severalPcs(ui) ? currentPc(ui) : undefined
  return p && p.kind !== 'here' && !name.includes(p.name) ? `${name} · ${clean(p.name)}` : name
}

/** The open entry is a group of other sessions (0.7.2), not a bot. */
export function isGroup(ui: Pick<Ui, 'bot'>): boolean {
  return !!ui.bot?.group
}

/** "작업 중 · 세션 2" on a bot card; a group also counts its finished ones ("· 지난 38"). */
export function botCardState(b: BotCard): string {
  if (b.group) return [b.state === 'idle' ? tr('끝난 세션만') : BOT_STATE[b.state], b.live ? tr('세션 {0}', b.live) : '', b.past ? tr('지난 {0}', b.past) : ''].filter(Boolean).join(' · ')
  return `${BOT_STATE[b.state]}${b.live ? tr(' · 세션 {0}', b.live) : ''}`
}

/** The open bot's name ("Glass" until the bot list says otherwise). */
export function botName(ui: Pick<Ui, 'bot'>): string {
  return ui.bot?.name || 'Glass'
}

/** "Opus 5.5": the current model with its version (bridge label, else from the model list). */
export function modelText(st?: AgentSettings): string {
  if (!st) return '…'
  return st.modelLabel ?? st.models.find((x) => x.id === st.model)?.label ?? st.model ?? tr('기본')
}

/** "Opus 5.5 · high" for the model screen header and the phone. */
export function settingsText(st?: AgentSettings): string {
  if (!st) return '…'
  const m = modelText(st)
  return st.effort ? `${m} · ${st.effort}` : m
}

const BOT_ICON: Record<BotCard['state'], string> = { answer: '●', working: '○', idle: '■' }
const BOT_STATE: Record<BotCard['state'], string> = { answer: tr('답변 필요'), working: tr('작업 중'), idle: tr('쉬는 중') }

/** Bot list rows: the bots (Glass first, then in the order they were made), then "+ 새 봇". */
export function botItems(ui: Ui): BotCard[] {
  // Another PC's bots are made, and its devices listed, on that PC.
  if (!ownPc(currentPc(ui))) return [...ui.bots]
  return [
    ...ui.bots,
    ...(ui.canCreate === false ? [] : [{ id: '+newbot', kind: 'new' as const, name: tr('새 봇'), purpose: '', state: 'idle' as const, live: 0, last: tr('이름과 할 일을 말하면 봇을 만들어요') }]),
    ...(ui.editors?.length ? [{ id: '+editors', kind: 'editors' as const, name: tr('에디터'), purpose: '', state: 'idle' as const, live: 0, last: editorsLine(ui.editors) }] : []),
    ...(hasMemory(ui) ? [{ id: '+history', kind: 'history' as const, name: tr('기록'), purpose: '', state: 'idle' as const, live: 0, last: tr('저장된 봇·세션 (PC 가 꺼져도 읽기)') }] : []),
    { id: '+devices', kind: 'devices' as const, name: tr('연결된 기기'), purpose: '', state: 'idle' as const, live: 0, last: tr('이 PC에 연결된 폰과 브라우저') },
  ]
}

function editorsLine(list: EditorInfo[]): string {
  const on = list.filter((e) => e.connected)
  const errors = on.reduce((n, e) => n + (e.diagnostics?.errors ?? 0), 0)
  return `${on.length ? on.map((e) => e.name).join(', ') : tr('연결 끊김')}${errors ? tr(' · 오류 {0}', errors) : ''}`
}

/** The editor the editor screen shows. */
export function currentEditor(ui: Ui): EditorInfo | undefined {
  return ui.editors?.find((e) => e.id === ui.editor?.id) ?? ui.editors?.find((e) => e.connected) ?? ui.editors?.[0]
}

/** "MM/DD HH:MM" (device list). */
export function shortTime(t: number): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** The "봇 삭제" warning (glasses, phone page and /chat say the same). */
export function deleteWarning(name: string): string {
  return tr('봇 삭제: {0}. 대화, 규칙, 메모 폴더가 모두 지워지고 되돌릴 수 없어요.', name)
}

/** The open bot runs on an agent (Claude Code, Codex, ACP), not on Orca. */
export function agentBot(ui: Ui): string | undefined {
  return ui.bots?.find((b) => b.id === ui.bot?.id)?.agent
}

export function buttons(ui: Ui): Button[] {
  if (ui.screen === 'history') return historyButtons(ui)
  if (!ui.connected) return linkButtons(ui)
  switch (ui.screen) {
    case 'convo': {
      const kind = convoKind(ui)
      if (kind === 'ask') {
        const a = ui.approval!
        const opts = a.options ?? []
        return [
          ...opts.map((o, i) => ({ label: o, action: `opt:${i}`, n: i + 1, rec: i === a.recommended, arm: riskyOption(a, o) })),
          { label: tr('기타 · 말로 답하기'), action: 'speak', short: tr('기타 · 말로') },
          ...(hasPreface(ui) ? [{ label: tr('글보기'), action: 'full' }] : []),
          ...botNav(ui),
        ]
      }
      if (kind === 'approve') {
        return [
          { label: tr('나중에'), action: 'later' },
          { label: ui.armed ? tr('한 번 더 누름') : actionLabel(ui.approval!), action: 'do', arm: true },
          { label: tr('말로 답하기'), action: 'speak' },
        ]
      }
      // 0.7.3: the bot screen while the bot works: the four bot buttons, then stop and the rest.
      // 0.8.5: 글보기 first, the bot buttons, then stop; a fixed column (no paging entries).
      // 0.8.7: the owner's numbered order (botColumn).
      return botColumn(ui, READ_BUTTON)
    }
    case 'result':
      // 0.7.4: a group (a bot elsewhere, e.g. on the Mac) gets the same four buttons; nothing else.
      // 0.8.2: then "확인 필요 (n)" and the numbered work items (the left list, ▼ past the buttons).
      if (isGroup(ui)) return [...botColumn(ui, null), ...itemButtons(ui)]
      // 0.8.5: 글보기 first, then the actions (a fixed column), then the numbered items on the left.
      // 0.7.3 bot screen: 직접 말하기, 작업 현황 정리, 전체 보기 (its sessions), 봇 끄기 (a confirm
      // first), in this order; 0.8.2: "확인 필요 (n)", the work items; then the rest further down.
      // 0.8.7: the owner's numbered order, 글보기 always first (the order never shifts).
      return [...botColumn(ui, READ_BUTTON), ...itemButtons(ui)]
    case 'botset':
      return setButtons(ui)
    case 'wake':
      return wakeButtons(ui)
    case 'wakerec':
      return wakeRecButtons(ui)
    case 'asks':
      // 0.8.2 "확인 필요": only the items waiting on the owner, numbered as on the bot screen.
      return [
        ...askItems(ui).map((s) => ({ label: clean(s.main ? botName(ui) : s.name), action: `item:${s.id}` })),
        { label: tr('돌아가기'), action: 'back' },
      ]
    case 'status':
      return [
        { label: tr('직접 말하기'), action: 'speak' },
        { label: tr('전체 보기'), action: 'sessions' },
        { label: tr('돌아가기'), action: 'back' },
      ]
    case 'botoff':
      // The "확인 필요" pattern: numbered options, the safe one first (focused, recommended).
      return [
        { label: tr('취소'), action: 'offcancel', n: 1, rec: true },
        { label: tr('봇 끄기'), action: 'botoff', n: 2 },
      ]
    case 'botdel':
      // 취소 is first (focused); 삭제 runs only on a second tap.
      return [
        { label: tr('취소'), action: 'delcancel' },
        { label: ui.armed ? tr('한 번 더 누르면 삭제') : tr('삭제'), short: ui.armed ? tr('한 번 더: 삭제') : tr('삭제'), action: 'botdelete', arm: true },
      ]
    case 'devices':
      if (!ui.devices) return [{ label: tr('닫기'), action: 'devclose' }]
      return [
        ...ui.devices.map((d, i) => ({ label: ui.armed && i === ui.focus ? tr('한 번 더: 연결 끊기') : `${d.name}${d.self ? tr(' (이 기기)') : ''}`, action: `devoff:${d.id}`, arm: true })),
        { label: tr('닫기'), action: 'devclose' },
      ]
    case 'session': {
      // 0.8.5: 글보기 first, like the bot screen.
      return [READ_BUTTON, ...sessionActions(ui)]
    }
    case 'editor': {
      const ed = ui.editor
      const e = currentEditor(ui)
      if (!ed || !e) return [{ label: tr('닫기'), action: 'ed:close' }]
      if (ed.mode !== 'menu') {
        if (ed.loading) return [{ label: tr('뒤로'), action: 'ed:menu' }]
        return [...(ed.items ?? []).map((it, i) => ({ label: it.label, action: `ed:item:${i}` })), { label: tr('뒤로'), action: 'ed:menu' }]
      }
      const d = e.diagnostics
      return [
        { label: d ? tr('문제 {0}', d.errors + d.warnings) : tr('문제 보기'), action: 'ed:problems' },
        { label: tr('열린 파일'), action: 'ed:files' },
        { label: tr('작업 실행'), action: 'ed:tasks' },
        { label: tr('알림 보내기'), action: 'ed:notify' },
        ...((ui.editors?.length ?? 0) > 1 ? [{ label: tr('다음 에디터'), action: 'ed:next' }] : []),
      ]
    }
    case 'where': {
      const w = ui.where
      if (!w || (w.step === 'agent' && !w.agents)) return [{ label: tr('닫기'), action: 'where:close' }]
      if (w.step === 'agent') {
        return [
          // The bot's own way first: Glass starts an Orca worker / the bot is an Orca chat.
          ...(w.for === 'session' && !agentBot(ui) ? [{ label: tr('{0} 워커', botName(ui)), action: 'where:orca' }] : []),
          ...(w.for === 'bot' ? [{ label: tr('Orca 봇 (기본)'), short: tr('Orca 봇'), action: 'where:orca' }] : []),
          ...w.agents!.filter((a) => a.installed).map((a) => ({ label: a.label, action: `where:agent:${a.id}` })),
        ]
      }
      if (w.path === null) {
        return [
          ...w.recent.map((r) => ({ label: folderName(r.path), action: `where:pick:${r.path}` })),
          ...w.roots.map((r, i) => ({ label: w.roots.length > 1 ? tr('찾아보기: {0}', folderName(r)) : tr('찾아보기…'), action: `where:browse:${r}`, ...(i ? {} : {}) })),
        ]
      }
      return [
        { label: tr('여기서 시작'), action: `where:pick:${w.path}` },
        ...(w.parent ? [{ label: tr('.. 위 폴더'), action: `where:browse:${w.parent}` }] : [{ label: tr('.. 최근 폴더'), action: 'where:recent' }]),
        ...w.dirs.map((d) => ({ label: `${d.name}/`, action: `where:browse:${d.path}` })),
      ]
    }
    case 'model': {
      const st = pickSettings(ui)
      if (!st) return [{ label: tr('닫기'), action: 'back' }]
      if (ui.pick === 'effort') {
        return [
          ...st.efforts.map((e) => ({ label: e === st.effort ? tr('{0} (지금)', e) : e, action: `effort:${e}`, ...(e === st.effort ? { short: `${e} ◀` } : {}) })),
          { label: tr('모델 고르기'), action: 'pick:model' },
        ]
      }
      return [
        // The current one: "(지금)"; on the narrow glasses button "◀" (as on the bot list).
        ...st.models.map((m) => {
          const name = m.id === st.model && st.modelLabel ? st.modelLabel : m.label
          return m.id === st.model ? { label: tr('{0} (지금)', name), short: `${name} ◀`, action: `model:${m.id}` } : { label: name, action: `model:${m.id}` }
        }),
        ...(st.efforts.length ? [{ label: tr('노력 {0}', st.effort ?? '').trim(), action: 'pick:effort' }] : []),
      ]
    }
    case 'stop':
      return [
        { label: tr('계속하기'), action: 'resume' },
        { label: ui.armed ? tr('한 번 더 누름') : tr('작업 멈추기'), action: 'halt', arm: true },
      ]
    case 'speak':
      return [
        { label: tr('다 말했어요'), action: 'stop' },
        { label: tr('취소'), action: 'cancel' },
      ]
    case 'heard':
      return [
        {
          label: ui.intent === 'new' ? tr('새 세션 시작') : ui.intent === 'tell' ? tr('{0}에게 묻기', botName(ui)) : ui.intent === 'direct' ? (ui.session?.item ? tr('답 보내기') : tr('세션에 보내기'))
            : ui.intent === 'botname' ? tr('다음: 할 일 말하기') : ui.intent === 'botpurpose' ? tr('봇 만들기') : ui.fresh ? tr('새 요청 보내기') : tr('보내기'),
          action: 'send',
        },
        { label: tr('다시 말하기'), action: 'again' },
        { label: tr('취소'), action: 'cancel' },
      ]
    default:
      return []
  }
}

/** Buttons that need a second tap (dangerous). Any other gesture cancels the armed state. */
export const ARMED_ACTIONS = new Set(['do', 'halt', 'kill', 'botdelete', 'wake:clear'])

const newRow = (ui: Ui): Session => ({ id: '+new', kind: 'new', name: tr('새 세션'), state: 'done', summary: agentBot(ui) ? tr('에이전트와 폴더를 고르고 할 일을 말해요') : tr('할 일을 말하면 새 세션을 시작해요') })

/**
 * Level 2 rows (the sessions of the bot): "+ 새 세션", the live sessions (needs-answer, working;
 * newest first), the finished ones (newest first), then "지난 세션 모두 닫기" when there are any.
 */
export function homeItems(ui: Ui): Session[] {
  const past = pastSessions(ui)
  // A group (0.7.2): its sessions only. No "+ 새 세션" (no bot to start one), no bulk close (each
  // session is closed only on its own screen, after the second tap).
  if (isGroup(ui)) return [...sortSessions(liveSessions(ui)), ...past]
  const close: Session[] = past.length
    ? [{ id: '+closeall', kind: 'closeall', name: tr('지난 세션 모두 닫기'), state: 'done', summary: past.map((s) => s.name).join(', ') }]
    : []
  return [newRow(ui), ...sortSessions(liveSessions(ui)), ...past, ...close]
}

/** Worker sessions on the list (not Glass, not the extra rows). */
export function workerCount(ui: Ui): number {
  return ui.sessions.filter(isSession).length
}

/** Glass has said nothing yet and no session exists. */
export function isEmptyList(ui: Ui): boolean {
  return !ui.done?.text && ui.sessions.every((s) => s.main && s.state === 'done' && !s.text)
}

const DONE_TITLE: Record<NonNullable<Done['status']>, string> = { completed: tr('완료'), failed: tr('실패'), cancelled: tr('중단됨') }

/** The whole result for the bot screen's pages (0.8.3): every reply line, then what changed. */
export function resultAll(d: Done): string[] {
  const facts: string[] = []
  const files = d.changedFiles ?? []
  if (files.length) facts.push(fit(tr('· 파일 {0}개: {1}', files.length, files.map((f) => f.split('/').pop()).join(', ')), LEFT_TEXT_W))
  if (d.tests) facts.push(fit(tr('· 테스트 {0} 통과{1}', d.tests.passed, d.tests.failed ? tr(' · {0} 실패', d.tests.failed) : ''), LEFT_TEXT_W))
  const lead = d.status === 'failed' ? tr('실패했어요. ') : d.status === 'cancelled' ? tr('작업을 멈췄어요. ') : ''
  const said = d.status === 'cancelled' ? d.text.replace(/^\s*중단됨\s*:?\s*/, '') : d.text
  const body = saidLines(lead + (said || (d.status ? '' : tr('(응답 없음)'))), LEFT_TEXT_W)
  while (body.length && body.at(-1) === '') body.pop()
  return [...body, ...(facts.length ? ['', ...facts] : [])]
}

/** Result screen body: the reply's first lines, then what changed (files, tests). */
export function resultLines(d: Done, room: number): string[] {
  const facts: string[] = []
  const files = d.changedFiles ?? []
  if (files.length) facts.push(fit(tr('· 파일 {0}개: {1}', files.length, files.map((f) => f.split('/').pop()).join(', ')), LEFT_TEXT_W))
  if (d.tests) facts.push(fit(tr('· 테스트 {0} 통과{1}', d.tests.passed, d.tests.failed ? tr(' · {0} 실패', d.tests.failed) : ''), LEFT_TEXT_W))
  const lead = d.status === 'failed' ? tr('실패했어요. ') : d.status === 'cancelled' ? tr('작업을 멈췄어요. ') : ''
  // The fake/real backends often start a stopped reply with "중단됨:"; the lead already says it.
  const said = d.status === 'cancelled' ? d.text.replace(/^\s*중단됨\s*:?\s*/, '') : d.text
  const body = saidLines(lead + (said || (d.status ? '' : tr('(응답 없음)'))), LEFT_TEXT_W)
  const keep = Math.max(1, room - (facts.length ? facts.length + 1 : 0))
  const head = body.length > keep ? [...body.slice(0, keep - 1), fit(body[keep - 1] + ' …', LEFT_TEXT_W)] : body
  while (head.length && head.at(-1) === '') head.pop()
  return [...head, ...(facts.length ? ['', ...facts] : [])].slice(0, room)
}

/** Sessions sorted for the list: needs-answer, working, done; newest first inside each. */
export function sortSessions(list: Session[]): Session[] {
  const rank: Record<SessionState, number> = { answer: 0, working: 1, done: 2 }
  return [...list].sort((a, b) => Number(!!b.test) - Number(!!a.test) || rank[a.state] - rank[b.state] || Number(!!b.main) - Number(!!a.main) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}

/** `[3/5] 테스트 작성 중` style progress, from the newest reply line that has one. */
export function progressOf(reply: string): { done: number; total: number; step: string } | null {
  const lines = reply.split('\n').reverse()
  for (const raw of lines) {
    const l = raw.replace(META, '').trim()
    const m = /(?:^|[\s[(])(\d{1,2})\s*\/\s*(\d{1,2})[\])]?\s*(?:단계)?\s*[:·\-–]?\s*(.*)$/.exec(l)
    if (m && Number(m[2]) > 1 && Number(m[2]) <= 20 && Number(m[1]) <= Number(m[2])) {
      return { done: Number(m[1]), total: Number(m[2]), step: m[3].trim() }
    }
  }
  return null
}

function bar(done: number, total: number, cells = 12): string {
  const n = Math.round((done / total) * cells)
  return '━'.repeat(n) + '─'.repeat(cells - n)
}

const LEVELS = '▁▂▃▄▅▆▇█'
export function levelBar(levels: number[], cells = 16): string {
  const tail = levels.slice(-cells)
  const pad = Array(Math.max(0, cells - tail.length)).fill(0)
  return [...pad, ...tail].map((v) => LEVELS[Math.max(0, Math.min(7, Math.round(v * 7)))]).join('')
}

const PROGRESS_LINE = /^\s*\[?\d{1,2}\s*\/\s*\d{1,2}\]/

/** Reply lines without tool or progress lines, for the short "what it said" part of a conversation screen. */
function saidLines(reply: string, width: number): string[] {
  const prose = reply.split('\n').filter((l) => !l.startsWith(META) && !PROGRESS_LINE.test(l)).join('\n')
  return replyLines(prose, '', width).filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
}

function tail(lines: string[], n: number): string[] {
  if (n <= 0) return []
  const t = lines.slice(-n)
  while (t.length && t[0] === '') t.shift()
  return t
}

/** Everything the full view pages through. */
export function fullLines(ui: Ui): string[] {
  const s = ui.session
  if (s && !s.main) return replyLines(s.text || s.summary || tr('(내용 없음)'), '', W - 20)
  const prompt = ui.active || ui.approval ? ui.prompt : (ui.done?.prompt ?? ui.prompt)
  const text = ui.active || ui.approval ? ui.reply : (ui.done?.text ?? ui.reply)
  const me = prompt ? wrap(tr('나 › ') + clean(prompt).replace(/\s+/g, ' ').trim(), W - 20) : []
  const q = ui.approval ? ['', ...wrap('▶ ' + clean(ui.approval.summary), W - 20, '   ')] : []
  // 0.8.6: the reader ends with what changed (files, tests), as the bot screen showed it.
  const d = ui.active || ui.approval ? undefined : ui.done
  const files = d?.changedFiles ?? []
  const facts = [
    ...(files.length ? wrap(tr('· 파일 {0}개: {1}', files.length, files.map((f) => f.split('/').pop()).join(', ')), W - 20) : []),
    ...(d?.tests ? [tr('· 테스트 {0} 통과{1}', d.tests.passed, d.tests.failed ? tr(' · {0} 실패', d.tests.failed) : '')] : []),
  ]
  return [...me, ...(me.length ? [''] : []), ...replyLines(text || tr('(아직 답이 없어요)'), '', W - 20), ...q, ...(facts.length ? ['', ...facts] : [])]
}

/**
 * Where each page of a text starts (1.0.6): a page holds up to `size` lines and ends where a reader pauses: after a
 * paragraph when one ends in its second half, else after a sentence, else before a list item, else when it is full.
 * The next page starts on words, never on an empty line.
 */
export function pageStarts(lines: string[], size = BODY_LINES): number[] {
  const skip = (i: number) => {
    while (i < lines.length && !lines[i].trim()) i++
    return i
  }
  const starts = [0]
  let at = skip(0)
  starts[0] = at >= lines.length ? 0 : at
  while (at + size < lines.length) {
    const min = at + Math.ceil(size / 2)
    let next = 0
    for (let b = at + size; b > min && !next; b--) if (!lines[b - 1].trim()) next = b
    for (let b = at + size; b > min && !next; b--) if (SENTENCE_END.test(lines[b - 1].trim())) next = b
    for (let b = at + size; b > min && !next; b--) if (/^\s*[•·]\s/.test(lines[b])) next = b
    at = skip(next || at + size)
    if (at >= lines.length) break
    starts.push(at)
  }
  return starts
}

/** One page of `lines` (pageStarts): its lines and where it is ("2/3"; '' when the text fits on one). */
export function pageOf(lines: string[], page: number, size = BODY_LINES): { shown: string[]; page: number; pages: number } {
  const starts = pageStarts(lines, size)
  const p = Math.max(0, Math.min(page, starts.length - 1))
  return { shown: trimBlank(lines.slice(starts[p], starts[p + 1] ?? starts[p] + size)), page: p + 1, pages: starts.length }
}

/** "▼ 1/3쪽" while there is more below, "끝 3/3쪽" on the last page, '' when it fits on one: the footer's right end. */
export function pageMark(page: number, pages: number): string {
  return pages < 2 ? '' : page < pages ? tr('▼ {0}/{1}쪽', page, pages) : tr('끝 {0}/{1}쪽', page, pages)
}

const onMainSession = (ui: Ui) => !ui.session || !!ui.session.main

/** The reader's first line for `ui.page` (1.0.6: `page` counts pages, pageStarts), clamped to the end. */
export function readerTop(ui: Ui): number {
  const starts = pageStarts(fullLines(ui))
  return starts[Math.max(0, Math.min(ui.page, starts.length - 1))]
}

/** The last page. */
export function readerLast(ui: Ui): number {
  return pageStarts(fullLines(ui)).length - 1
}

/** What the reader shows and where it is ("▼ 1/3쪽", "끝 3/3쪽"; '' when it all fits). */
export function readerView(ui: Ui): { shown: string[]; where: string } {
  const v = pageOf(fullLines(ui), ui.page)
  return { shown: v.shown, where: pageMark(v.page, v.pages) }
}

export function fullPages(ui: Ui): number {
  return pageStarts(fullLines(ui)).length
}

/** A header line: `left`, then (after a tab) `right`; render() places the two parts. */
const header = (left: string, right = ''): string => (right ? `${left}\t${right}` : left)

/** "● 아주 긴 세션 이…  답변 필요": a header too long for `width` cuts the name and keeps the state after it. */
function keepState(head: string, width: number): string {
  if (px(head) <= width) return head
  const at = head.lastIndexOf('  ')
  return at > 0 ? fit(head.slice(0, at), width - px(head.slice(at)) - 4) + head.slice(at) : fit(head, width)
}

function headerLine(head: string): string {
  // "left\tright", or "left\t\t\tusage" (headRight): the usage is the right part.
  const [left, ...rest] = head.split('\t')
  const right = rest.filter(Boolean)[0] ?? ''
  if (!right) return keepState(left, HEADER.w - 4)
  const r = fit(right, 260)
  let l = fit(left, HEADER.w - 4 - px(r) - 16)
  // Measure the joined line: widths of the parts do not always add up to the whole.
  while (px(l + ' ' + r) <= HEADER.w - 4) l += ' '
  return l + r
}

/** `left` and `right` on one line of `width` px (left is cut when both do not fit). */
function spreadIn(left: string, right: string, width: number): string {
  const l = fit(left, width - px(right) - 16)
  let out = l
  // The joined line is measured: the parts' widths do not always add up to it.
  while (px(out + ' ' + right) <= width) out += ' '
  return out + right
}

/** What is out of view above / below the six slots: the button's name when it is one, else a count. */
function hiddenMark(up: string[], down: string[], named: boolean): string {
  const part = (arrow: string, list: string[]) =>
    !list.length ? '' : named && list.length === 1 ? `${arrow} ${fit(list[0], KEY_TEXT_W)}` : tr('{0} {1}개 더', arrow, list.length)
  return [part('▲', up), part('▼', down)].filter(Boolean).join('  ')
}

/**
 * The gesture hint, then shorter ones for when the line is full. Dropped first: the plain part at the
 * end (길게: 말하기), then ▲▼ (the mark beside it has the arrows), then ● when ●● is there too.
 */
function shorterHints(hint: string): string[] {
  const out = [hint]
  let parts = hint.split(/ {2,}/)
  const drop = (gone: (p: string) => boolean) => {
    const left = parts.filter((p) => !gone(p))
    if (left.length && left.length < parts.length) out.push((parts = left).join('  '))
  }
  drop((p) => !/^[▲●#]/.test(p))
  drop((p) => p.startsWith('▲▼'))
  if (parts.some((p) => p.startsWith('●●'))) drop((p) => p.startsWith('● '))
  return out
}

/** The connection screens: pair (no token), connecting, retry (lost, trying again), offline. */
function linkScreen(ui: Ui, add: (b: Box) => void, addButtons: () => void, side: (lines: string[]) => void, addNote: (lines: string[]) => void): { head: string; hint: string } {
  const link = ui.link ?? 'connecting'
  const host = ui.host ? fit(clean(ui.host.replace(/^https?:\/\//, '')), LEFT_TEXT_W) : ''
  const name = ui.session?.name ?? botName(ui)
  // 1.0.6: grid screens like the rest (the title shares the header's container; the rest is dimmer under it).
  const title = (text: string) => side(wrap(text, LEFT_TEXT_W).slice(0, 2))
  const note = (lines: string[]) => addNote(lines.slice(0, 5))
  let head: string
  let hint = tr('●● 나가기')
  switch (link) {
    case 'pair':
      if (EDITION === 'public') {
        head = tr('● Scinco  연결 필요')
        title(tr('PC에서 scinco 실행'))
        note([
          fit(tr('1  PC 터미널: scinco pair'), LEFT_TEXT_W),
          fit(tr('2  폰: 주소와 6자리 코드 입력'), LEFT_TEXT_W),
          fit(tr('3  처음이면 폰 화면의 설치 안내'), LEFT_TEXT_W),
          '',
          fit(tr('연결되면 이 화면이 바뀌어요'), LEFT_TEXT_W),
        ])
        hint = tr('● 다시 확인  ●● 나가기')
        break
      }
      head = tr('● Orca Glass  연결 필요')
      title(tr('폰에서 연결 코드를 넣어 주세요'))
      note([
        fit(tr('1  웹 채팅 > 안경 앱 연결 코드'), LEFT_TEXT_W),
        fit(tr('2  폰 Orca Glass > 설정 열기'), LEFT_TEXT_W),
        fit(tr('3  6자리 넣고 연결하기'), LEFT_TEXT_W),
        '',
        fit(tr('연결되면 이 화면이 바뀌어요'), LEFT_TEXT_W),
      ])
      hint = tr('● 다시 확인  ●● 나가기')
      break
    case 'connecting':
      head = tr('○ Orca Glass  연결 중')
      title(tr('PC에 연결하고 있어요…'))
      note([...(host ? [host] : []), '', fit(tr('잠시만 기다려 주세요'), LEFT_TEXT_W)])
      hint = tr('잠시만요  ●● 나가기')
      break
    case 'retry': {
      head = tr('○ {0}  다시 연결 중', name)
      title(tr('연결이 끊겼어요'))
      const when = ui.retryIn ? tr('{0}초 뒤', ui.retryIn) : tr('지금')
      note([
        fit(tr('{0}번째 다시 연결 · {1}', ui.attempt ?? 1, when), LEFT_TEXT_W),
        ...(host ? [host] : []),
        '',
        ...wrap(tr('작업은 PC에서 계속 돌아가요'), LEFT_TEXT_W),
      ])
      break
    }
    case 'offline':
      head = tr('● Orca Glass  오프라인')
      title(tr('PC에 연결할 수 없어요'))
      note([
        // The browser's own words for a failed request ("Failed to fetch") say nothing more than the title.
        ...(ui.error && !/fetch|network|load failed/i.test(ui.error) ? [fit(clean(ui.error), LEFT_TEXT_W)] : []),
        ...(host ? [host] : []),
        '',
        ...wrap(tr('PC가 켜져 있는지, 폰이 인터넷에 연결돼 있는지 확인해 주세요'), LEFT_TEXT_W),
      ])
      break
  }
  addButtons()
  return { head, hint }
}

/** "● Research  답변 필요 ... 봇 목록에서" / "● Glass › 입력 검증  답변 필요 ... 확인 필요에서" (where to find it). */
export function bannerText(b: NonNullable<Ui['banner']>): string {
  const what = b.kind === 'notice' ? tr('새 알림') : tr('답변 필요')
  const icon = b.kind === 'notice' ? '■' : '●'
  const who = b.bot ? clean(b.botName) : `${clean(b.botName)} › ${clean(b.name)}`
  return spreadIn(`${icon} ${who}  ${what}`, b.pc ? tr('PC 목록에서') : b.bot ? tr('봇 목록에서') : tr('확인 필요에서'), BANNER.w - 2 - 8)
}

export interface Page {
  boxes: Box[]
  /** Plain-text mirror for the phone page. */
  mirror: string
}

export function render(ui: Ui): Page {
  const boxes: Box[] = []
  const add = (b: Box) => boxes.push(b)
  const bot = botName(ui)
  const name = ui.session?.name ?? bot
  let head = ''
  let hint = tr('●● 뒤로')
  const grid = gridScreen(ui)
  /** The grid screens' left lines (drawn with the header in one container), and the buttons out of view. */
  let side: string[] = []
  let above: string[] = []
  let below: string[] = []
  /** The footer's right end on the other screens: where the reader is ("▼ 1/3쪽"). */
  let footRight = ''
  /** A list shows `size` rows from `top`: the footer counts the rows out of view, like the buttons'. */
  const listMark = (top: number, size: number, total: number) => {
    above = Array(top).fill('')
    below = Array(Math.max(0, total - top - size)).fill('')
  }

  const label = (b: Button, focused: boolean) =>
    focused && ui.armed && b.n ? tr('{0} 한 번 더 누름', b.n) : choiceText(b)
  const addButtons = () => {
    // Work items (0.8.2) are drawn on the left, not in the button column.
    const all = buttons(ui)
    const list = all.filter((b) => !b.left)
    const at = all[ui.focus]
    const rf = at && !at.left ? list.findIndex((b) => b.action === at.action && b.label === at.label) : -1
    // 0.8.7: numbered buttons show their number in front ("3 직접 말하기"), also with a short label.
    const text = (b: Button, focused: boolean) => focused && ui.armed && b.n ? label(b, focused) : b.n ? `${b.n} ${b.short ?? b.label}${b.rec ? tr(' (추천)') : ''}` : (b.short ?? label(b, focused))
    if (grid) {
      // 0.8.10: one box per button, in six fixed slots.
      const top = keysTop(list.length, rf)
      list.slice(top, top + KEYS).forEach((b, i) => {
        const focused = top + i === rf
        add({
          id: 10 + i, name: `key${i}`, x: KEY.x, y: KEY.y + i * (KEY.h + KEY.gap), w: KEY.w, h: KEY.h,
          text: fit((focused ? '▶ ' : '   ') + clean(text(b, focused)), KEY_TEXT_W), color: focused ? BRIGHT : b.dim ? 1 : DIM, border: true,
        })
      })
      above = list.slice(0, top).map((b) => clean(text(b, false)))
      below = list.slice(top + KEYS).map((b) => clean(text(b, false)))
    } else list.forEach((b, i) => {
      const focused = i === rf
      add({
        id: 10 + i, name: `btn${i}`, x: BTN.x, y: BTN.y + i * (BTN.h + BTN.gap), w: BTN.w, h: BTN.h,
        text: fit((focused ? '▶ ' : '') + clean(text(b, focused)), BTN_TEXT_W), color: focused ? BRIGHT : b.dim ? 1 : DIM, border: true,
      })
    })
    if (ui.armed) hint = tr('● 한 번 더: 실행   다른 동작: 취소')
  }
  /** Full-width choice rows: up to 2 lines each, paged so the focused row is visible. */
  const addChoiceList = (q: string[]): string => {
    const list = buttons(ui)
    const qBox = { id: 4, name: 'left', x: Q.x, y: Q.y, w: Q.w, h: q.length * 27 + 4, text: q.join('\n'), color: BRIGHT }
    add(qBox)
    const top = qBox.y + qBox.h + 3
    const rows = list.map((b, i) => {
      const focused = i === ui.focus
      const lines = wrap((focused ? '▶ ' : '   ') + clean(label(b, focused)), OPT_TEXT_W, '      ')
      const shown = lines.length > 2 ? [lines[0], fit(lines.slice(1).join(' ').replace(/\s+/g, ' '), OPT_TEXT_W)] : lines
      return { text: shown.join('\n'), h: optH(shown.length), focused }
    })
    // Greedy pages from the first row; show the page holding the focus.
    const pages: number[][] = [[]]
    let y = top
    rows.forEach((r, i) => {
      if (y + r.h > OPT.bottom && pages.at(-1)!.length) {
        pages.push([])
        y = top
      }
      pages.at(-1)!.push(i)
      y += r.h + OPT.gap
    })
    const at = Math.max(0, pages.findIndex((p) => p.includes(ui.focus)))
    y = top
    pages[at].forEach((i, k) => {
      const r = rows[i]
      add({ id: 10 + k, name: `opt${k}`, x: OPT.x, y, w: OPT.w, h: r.h, text: r.text, color: r.focused ? BRIGHT : DIM, border: true })
      y += r.h + OPT.gap
    })
    if (ui.armed) hint = tr('● 한 번 더: 실행   다른 동작: 취소')
    return pages.length > 1 ? `${at + 1}/${pages.length}` : ''
  }
  const addBubble = (text?: string) => {
    if (!text || /^\(.*\)$/.test(text.trim())) return false // "(Glass 알림)": no message of mine
    if (grid) {
      side.push(fit(tr('나 › ') + clean(text).replace(/\s+/g, ' ').trim(), LEFT_TEXT_W))
      return true
    }
    add({ id: 3, name: 'bubble', ...BUBBLE, text: fit(clean(text).replace(/\s+/g, ' ').trim(), BUBBLE_TEXT_W), color: DIM, border: true })
    return true
  }
  const addLeft = (lines: string[], y: number, color = BRIGHT) => {
    if (grid) return void side.push(...lines)
    const max = Math.floor((258 - y) / 27)
    add({ id: 4, name: 'left', x: LEFT_X, y, w: LEFT_W, h: 258 - y, text: lines.slice(0, max).join('\n'), color })
  }
  /** Secondary words under the left text, dimmer (grid screens: below four lines of the shared container). */
  const addNote = (lines: string[], y = 112) =>
    add({ id: 7, name: 'note', x: LEFT_X, y, w: LEFT_W, h: 258 - y, color: DIM, text: lines.slice(0, Math.floor((258 - y) / 27)).join('\n') })
  /** 0.8.5: the bot screen's fixed left side: preview, the visible numbered items (▶ on focus), "+N개 더". */
  const addBotLeft = (): void => {
    const { top, items, more } = botLeft(ui)
    const at = buttons(ui)[ui.focus]
    const rows = items.map((s) => (at?.action === `item:${s.id}` ? '▶ ' : '') + itemRow(ui, s))
    if (more) rows.push(fit(tr('외 {0}건', more), LEFT_TEXT_W))
    addLeft([...top, ...(top.length && rows.length ? [''] : []), ...rows], 38, top.length || rows.length ? BRIGHT : DIM)
    addButtons()
    if (items.some((s) => at?.action === `item:${s.id}`)) hint = tr('● 열기  ●● 봇 목록')
  }
  switch (ui.screen) {
    case 'pcs': {
      // The root with several PCs: each PC, what needs the owner there, its bots. Three cards at a time.
      // 1.0.6: the right end says only what is not "on and fine" (a question, talking only, off since);
      // no ●/◇/○ for on/limited/off (● is "waits on you" everywhere else).
      const list = ui.pcs ?? []
      const at = Math.min(ui.pcFocus ?? 0, Math.max(0, list.length - 1))
      const asks = list.reduce((n, p) => n + p.asks, 0)
      head = header(tr('Scinco  PC {0}', list.length), asks ? tr('● 답변 필요 {0}', asks) : '')
      hint = tr('●● 나가기')
      const top = Math.max(0, Math.min(at - 1, list.length - CARDS))
      listMark(top, CARDS, list.length)
      list.slice(top, top + CARDS).forEach((p, i) => {
        const focused = top + i === at
        const right = pcRight(p)
        add({
          id: 20 + i, name: `card${i}`, x: CARD.x, y: CARD.y + i * (CARD.h + CARD.gap), w: CARD.w, h: CARD.h,
          text: `${cardHead(`${focused ? '▶ ' : ''}${clean(p.name)}`, right)}\n${fit(clean(pcCardLine(p)).replace(/\s+/g, ' '), CARD_TEXT_W)}`,
          color: focused ? BRIGHT : DIM, border: true,
        })
      })
      break
    }
    case 'bots': {
      // The root (0.7.0): every bot, whether it waits on the owner or works, its last words.
      // 1.0.6: two lines a bot (mark and name, its state when it is not idle; its last words), three at a time
      // like the sessions and the PCs. Its purpose is on the bot's own screen and the phone.
      const list = botItems(ui)
      const asks = ui.bots.filter((b) => b.state === 'answer').length
      const groups = ui.bots.filter((b) => b.group).length
      const here = severalPcs(ui) ? currentPc(ui) : undefined
      const out = severalPcs(ui) ? tr('PC 목록') : tr('나가기')
      head = header(here ? tr('{0}  봇 {1}', clean(here.name), ui.bots.length - groups) : tr('Orca Glass  봇 {0}{1}', ui.bots.length - groups, groups ? tr(' · 다른 곳 {0}', groups) : ''),
        [asks ? tr('● 답변 필요 {0}', asks) : '', here && here.state !== 'on' ? PC_WORD[here.state] : ''].filter(Boolean).join('  '))
      const at = list[ui.botFocus]
      hint = at?.kind === 'new' ? tr('● 새 봇 말하기  ●● {0}', out) : tr('●● {0}', out)
      // Keep the card above the cursor in view when there is one (like the session list).
      const top = Math.max(0, Math.min(ui.botFocus - 1, list.length - BOT_CARDS))
      listMark(top, BOT_CARDS, list.length)
      list.slice(top, top + BOT_CARDS).forEach((b, i) => {
        const focused = top + i === ui.botFocus
        const mark = focused ? '▶ ' : ''
        let lines: string[]
        if (b.kind === 'new') lines = [fit(tr('{0}+ 새 봇', mark), BOT_CARD_TEXT_W), fit(b.last, BOT_CARD_TEXT_W)]
        else if (b.kind) lines = [fit(mark + b.name, BOT_CARD_TEXT_W), fit(clean(b.last), BOT_CARD_TEXT_W)]
        else {
          const right = b.group ? botCardState(b) : b.state === 'idle' ? '' : BOT_STATE[b.state]
          const said = clean(b.last || b.purpose || tr('아직 말이 없어요')).replace(/\s+/g, ' ').trim()
          lines = [cardHead(`${mark}${b.group ? '◇' : BOT_ICON[b.state]} ${clean(b.name)}`, right), fit(said, BOT_CARD_TEXT_W)]
        }
        add({
          id: 20 + i, name: `bot${i}`, x: CARD.x, y: CARD.y + i * (BOT_CARD_H + CARD.gap), w: CARD.w, h: BOT_CARD_H,
          text: lines.join('\n'), color: focused ? BRIGHT : DIM, border: true,
        })
      })
      // A PC that lists no bots says why (and what to turn on there).
      if (!list.length) {
        add({ id: 20, name: 'bot0', x: CARD.x, y: CARD.y, w: CARD.w, h: 5 * 27 + 16, text: wrap(clean(here?.note ?? tr('이 PC 에는 열 수 있는 봇이 없어요')), CARD_TEXT_W).slice(0, 5).join('\n'), color: BRIGHT, border: true })
        hint = `●● ${out}`
      }
      break
    }
    case 'list': {
      // Level 2: the sessions Glass started.
      const list = homeItems(ui)
      const live = liveSessions(ui)
      const asks = live.filter((x) => x.state === 'answer').length
      const past = pastSessions(ui).length
      head = header(tr('{0}  세션', bot), asks ? tr('● 답변 필요 {0}', asks) : '')
      const at = list[ui.listFocus]
      const up = tr('봇 화면')
      hint = isGroup(ui) ? (list.length ? tr('●● {0}  길게: 직접 지시', up) : `●● ${up}`)
        : at?.kind === 'new' ? tr('● 새 세션 말하기  ●● {0}', up)
        : at?.kind === 'closeall' ? (ui.armed ? tr('● 한 번 더: {0}개 닫기   다른 동작: 취소', past) : tr('● 모두 닫기  ●● {0}', up))
        : tr('●● {0}  길게: 직접 지시', up)
      const top = Math.max(0, Math.min(ui.listFocus - 1, list.length - CARDS))
      listMark(top, CARDS, list.length)
      list.slice(top, top + CARDS).forEach((s, i) => {
        const focused = top + i === ui.listFocus
        const mark = focused ? '▶ ' : ''
        let first: string
        if (s.kind === 'new') first = fit(tr('{0}+ 새 세션', mark), CARD_TEXT_W)
        else if (s.kind === 'closeall') first = fit(`${mark}${focused && ui.armed ? tr('한 번 더 누름 · {0}개 닫기', past) : tr('지난 세션 모두 닫기 ({0})', past)}`, CARD_TEXT_W)
        else first = cardHead(`${mark}${ICON[s.state]} ${clean(s.name)}`, s.state === 'done' ? tr('지난 세션') : STATE_LABEL[s.state])
        add({
          id: 20 + i, name: `card${i}`, x: CARD.x, y: CARD.y + i * (CARD.h + CARD.gap), w: CARD.w, h: CARD.h,
          text: `${first}\n${fit(clean(s.summary || ' ').replace(/\s+/g, ' '), CARD_TEXT_W)}`,
          color: focused ? BRIGHT : DIM, border: true,
        })
      })
      if (!list.length) {
        add({ id: 20, name: 'card0', x: CARD.x, y: CARD.y, w: CARD.w, h: CARD.h, text: fit(tr('여기 남은 세션이 없어요'), CARD_TEXT_W), color: DIM, border: true })
      }
      break
    }
    case 'session': {
      // Level 3: one worker Glass started. What it said last on the left, its actions on the right.
      const s = ui.session!
      if (s.item) {
        head = header(`${ICON.answer} ${clean(name)}  ${tr('답변 필요')}`)
        addLeft(itemLeft(ui, s), 38)
        addButtons()
        const n = buttons(ui)[ui.focus]?.n
        hint = ui.armed && n ? tr('● 한 번 더: {0}번 보내기   다른 동작: 취소', n)
          : itemStep(ui) ? tr('●● 앞 질문  길게: 말로 답하기') : tr('●● 확인 필요  길게: 말로 답하기')
        break
      }
      // 1.0.6: no internal id; the model is in 설정 (the header has what is left only when it runs low).
      const state = s.state === 'done' ? tr('지난 세션') : STATE_LABEL[s.state]
      head = header(`${ICON[s.state]} ${clean(name)}  ${state}`, sessionModelText(ui))
      addLeft(sessionLeft(s), 38)
      addButtons()
      const word = s.state === 'done' ? tr('세션 닫기') : tr('세션 끄기')
      const opt = buttons(ui)[ui.focus]?.n
      hint = ui.armed ? (opt ? tr('● 한 번 더: {0}번 보내기   다른 동작: 취소', opt) : tr('● 한 번 더: {0}   다른 동작: 취소', word)) : tr('●● 세션 목록  길게: 직접 지시')
      break
    }
    case 'botdel': {
      // "봇 삭제" warning: what goes, that it cannot be undone; 취소 focused, 삭제 needs a second tap.
      head = tr('● 봇 삭제: {0}', clean(bot))
      addLeft(wrap(deleteWarning(bot), LEFT_TEXT_W).slice(0, 4), 38)
      addNote((ui.armed ? [tr('한 번 더 누르면 삭제해요.'), tr('다른 동작은 모두 취소예요.')] : [tr('세션은 꺼지고 채팅은 닫혀요.'), tr('Glass 와 다른 봇은 그대로예요.')]).map((l) => fit(l, LEFT_TEXT_W)), 166)
      addButtons()
      hint = ui.armed ? tr('● 한 번 더: 삭제   다른 동작: 취소') : tr('●● 취소')
      break
    }
    case 'devices': {
      // "연결된 기기" (simple): the focused device's details on the left, one button per device.
      const list = ui.devices
      head = header(tr('연결된 기기{0}', list ? ` ${list.length}` : ''), '')
      const d = list?.[ui.focus]
      const lines = !list ? [tr('불러오는 중…')]
        : d ? [
            fit(`${d.name}${d.self ? tr(' (이 기기)') : ''}`, LEFT_TEXT_W),
            fit(tr('처음 {0}', shortTime(d.first)), LEFT_TEXT_W),
            fit(tr('마지막 {0}', shortTime(d.last)), LEFT_TEXT_W),
            ...(d.legacy ? wrap(tr('0.7.1 이전 기기들이 함께 쓰는 토큰'), LEFT_TEXT_W) : []),
            '',
            ...wrap(ui.armed ? tr('한 번 더 누르면 이 기기는 바로 잠겨요') : tr('두 번 누르면 연결을 끊어요'), LEFT_TEXT_W),
          ]
        : [...wrap(tr('끊으면 그 기기는 바로 잠기고, 새 코드로만 다시 연결돼요.'), LEFT_TEXT_W)]
      addLeft(lines, 38, d ? BRIGHT : DIM)
      addButtons()
      hint = ui.armed ? tr('● 한 번 더: 연결 끊기   다른 동작: 취소') : tr('● 연결 끊기  ●● 봇 목록')
      break
    }
    case 'editor': {
      // An attached editor (Scinco Link): what it has open, its problems, and a few actions.
      const e = currentEditor(ui)
      const ed = ui.editor
      const title = ed?.mode === 'problems' ? tr('문제') : ed?.mode === 'files' ? tr('열린 파일') : ed?.mode === 'tasks' ? tr('작업') : ''
      head = header(`${e ? clean(e.name) : tr('에디터')}${title ? `  ${title}` : ''}`, e ? `${e.app}${e.connected ? '' : tr(' · 끊김')}` : '')
      const list = buttons(ui)
      const at = ed?.items?.[ui.focus]
      const lines = !e ? [tr('연결된 에디터가 없어요')]
        : ed?.loading ? [tr('불러오는 중…')]
        : ed && ed.mode !== 'menu' ? [
            ...(at ? [...wrap(at.label, LEFT_TEXT_W).slice(0, 2), ...(at.detail ? wrap(clean(at.detail), LEFT_TEXT_W).slice(0, 4) : [])] : [ed.items?.length ? '' : tr('없어요')]),
          ]
        : [
            fit(tr('폴더 {0}', e.workspace.map((w) => folderName(w)).join(', ') || '-'), LEFT_TEXT_W),
            fit(tr('파일 {0}', e.activeFile ? folderName(e.activeFile) : '-'), LEFT_TEXT_W),
            fit(e.diagnostics ? tr('오류 {0} · 경고 {1}', e.diagnostics.errors, e.diagnostics.warnings) : tr('문제 정보 없음'), LEFT_TEXT_W),
          ]
      addLeft([...lines, ...(ed?.note ? ['', ...wrap(ed.note, LEFT_TEXT_W).slice(0, 2)] : [])].slice(0, 7), 38)
      addButtons()
      hint = list.length > 1 ? tr('●● 뒤로') : tr('●● 뒤로')
      break
    }
    case 'history': {
      // Continuity: the saved history the phone keeps (bots → sessions → reading), also with the PC off.
      const h = ui.history ?? { level: 'bots' as const }
      const mem = ui.memory
      // 1.0.6: when it was saved matters only while the PC is off (else it is the PC's own, kept fresh).
      const right = ui.connected ? '' : tr('PC 꺼짐 · 저장본')
      if (h.level === 'read') {
        const x = historySession(ui)
        const v = pageOf(historyLines(ui), ui.page)
        head = header(clean(x?.title ?? ''))
        add({ id: 6, name: 'full', ...FULL, text: v.shown.join('\n'), color: BRIGHT })
        hint = tr('▲▼ 넘기기  ●● 뒤로')
        footRight = pageMark(v.page, v.pages)
        break
      }
      const list = buttons(ui)
      if (h.level === 'bots') {
        head = header(tr('기록  봇 {0}', list.length), right)
        const b = mem?.bots.filter((x) => x.sessions.length)[ui.focus]
        const last = b?.sessions[0]
        addLeft(b ? [
          ...wrap(clean(b.purpose || b.name), LEFT_TEXT_W).slice(0, 2),
          fit(tr('세션 {0} · 마지막 {1}', b.sessions.length, stamp(last?.updatedAt ?? 0)), LEFT_TEXT_W),
          ...(b.elsewhere ? [fit(tr('지금 다른 PC ({0}) 에서 실행 중', b.elsewhere), LEFT_TEXT_W)] : []),
          '',
          ...(last ? wrap(clean(last.summary).replace(/\s+/g, ' '), LEFT_TEXT_W).slice(0, 3) : []),
        ] : [tr('저장된 기록이 없어요')], 38, b ? BRIGHT : DIM)
      } else {
        const b = historyBot(ui)
        head = header(tr('{0}  세션 {1}', clean(b?.name ?? ''), list.length), right)
        const x = b?.sessions[ui.focus]
        addLeft(x ? [
          ...wrap(clean(x.title), LEFT_TEXT_W).slice(0, 2),
          fit(`${clean(x.pc)} · ${stamp(x.updatedAt)}`, LEFT_TEXT_W),
          '',
          ...cutLines(wrap(clean(x.summary || x.messages.at(-1)?.text || '').replace(/\s+/g, ' '), LEFT_TEXT_W), 4),
        ] : [tr('세션이 없어요')], 38, x ? BRIGHT : DIM)
      }
      addButtons()
      hint = tr('●● 뒤로')
      break
    }
    case 'where': {
      // Scinco integrations: which agent, then which folder ("+ 새 세션" / "+ 새 봇").
      const w = ui.where
      const what = w?.for === 'bot' ? tr('새 봇 {0}', clean(ui.newBot?.name ?? '')).trim() : tr('새 세션')
      const agent = w?.agent ? w.agents?.find((a) => a.id === w.agent)?.label ?? w.agent : ''
      head = header(`${w?.for === 'bot' ? tr('봇 목록') : name}  ${what}`, w?.step === 'folder' ? agent : tr('에이전트'))
      const list = buttons(ui)
      const at = list[ui.focus]
      let note: string[]
      if (!w || (w.step === 'agent' && !w.agents)) note = [tr('불러오는 중…')]
      else if (w.step === 'agent') {
        const missing = w.agents!.filter((a) => !a.installed).map((a) => a.label)
        note = [...wrap(tr('어떤 에이전트로 시작할까요?'), LEFT_TEXT_W), '',
          ...(missing.length ? wrap(tr('설치 안 됨: {0}', missing.join(', ')), LEFT_TEXT_W).slice(0, 3) : [])]
      } else if (w.path === null) {
        note = [...wrap(w.recent.length ? tr('최근 폴더에서 고르거나 찾아보세요.') : tr('프로젝트 폴더를 찾아보세요.'), LEFT_TEXT_W), '',
          ...(at?.action.startsWith('where:pick:') ? wrap(at.action.slice(11), LEFT_TEXT_W).slice(-3) : [])]
      } else {
        note = [...wrap(w.path, LEFT_TEXT_W).slice(-3), '',
          ...wrap(w.dirs.length ? tr('하위 폴더 {0}개. ● 들어가기', w.dirs.length) : tr('하위 폴더가 없어요'), LEFT_TEXT_W),
          ...wrap(tr('"여기서 시작"을 누르면 할 일을 말해요'), LEFT_TEXT_W)]
      }
      addLeft(note, 38)
      addButtons()
      hint = tr('●● 뒤로')
      break
    }
    case 'model': {
      // Model / effort of the Glass conversation (Level 1 "모델·노력"), or of one session (0.8.5).
      const st = pickSettings(ui)
      const forSession = !!ui.settingsFor
      // 1.0.6: what it is now first, then one line on when it applies; the header names only the place.
      head = header(tr('{0}  모델·노력', forSession ? clean(ui.session?.name ?? '') : name))
      const now = st ? fit(ui.pick === 'effort' ? tr('지금: 노력 {0}', st.effort ?? tr('없음')) : tr('지금: {0}', settingsText(st)), LEFT_TEXT_W) : ''
      const note = !st ? [tr('불러오는 중…')]
        : st.busy ? [now, '', ...wrap(st.busy, LEFT_TEXT_W)]
        : [now, '', ...wrap(forSession ? tr('이 세션만, 다음 답부터 적용돼요.') : tr('다음 답부터 적용돼요.'), LEFT_TEXT_W),
           ...(ui.pick !== 'effort' && !st.efforts.length ? wrap(tr('이 모델은 노력 단계가 없어요'), LEFT_TEXT_W) : [])]
      addLeft(note, 38)
      addButtons()
      hint = tr('●● 뒤로')
      break
    }
    case 'convo': {
      const kind = convoKind(ui)
      if (kind === 'work') {
        const bubble = addBubble(ui.prompt)
        const room = GRID_LINES - (bubble ? 1 : 0)
        head = header(tr('○ {0}  작업 중', whereName(ui, name)), headRight(ui))
        const said = saidLines(ui.reply, LEFT_TEXT_W)
        const prog = progressOf(ui.reply)
        // What it runs (a tool's name) only while it has said nothing yet.
        const doing = said.length ? said : ui.lastTool ? [fit('· ' + clean(ui.lastTool), LEFT_TEXT_W)] : [tr('생각하고 있어요…')]
        const lines = prog
          ? [...tail(doing, room - 3), '', fit(`${bar(prog.done, prog.total)}  ${prog.done}/${prog.total}`, LEFT_TEXT_W), ...(prog.step ? [fit(clean(prog.step), LEFT_TEXT_W)] : [])]
          : tail(doing, room)
        addLeft(lines, bubble ? 82 : 38)
        hint = tr('●● 봇 목록  길게: 말하기')
      } else if (kind === 'ask' && askLayout(ui) === 'list') {
        // Long option labels: drop the bubble and the reply, the question and the rows fill the screen.
        boxes.length = 0
        const a = ui.approval!
        const q = wrap(clean(a.summary).trim(), Q.w - 6)
        const shown = q.length > 2 ? [q[0], fit(q.slice(1).join(' '), Q.w - 6)] : q
        const page = addChoiceList(shown)
        head = header(tr('● {0}  답변 필요', name))
        if (page) footRight = tr('선택지 {0}', page)
        if (!ui.armed) hint = tr('●● 봇 목록')
        break
      } else {
        // 1.0.6: the question first, where the eye lands; what came before it (two lines at most) under it.
        // What the owner said is in 글보기.
        const a = ui.approval!
        head = header(`● ${name}  ${kind === 'ask' ? tr('답변 필요') : tr('승인 필요')}`)
        const q = cutLines(wrap(clean(a.summary).replace(/\s+/g, ' ').trim(), LEFT_TEXT_W), 4)
        const cmd = a.command && !a.summary.includes(a.command) ? cutLines(wrap('$ ' + clean(a.command), LEFT_TEXT_W, '  '), 3) : []
        const room = GRID_LINES - q.length - (cmd.length ? cmd.length + 1 : 0) - 1
        const said = kind === 'ask' ? tail(saidLines(ui.reply, LEFT_TEXT_W), Math.min(2, room)) : []
        addLeft([...q, ...(cmd.length ? ['', ...cmd] : []), ...(said.length ? ['', ...said] : [])], 38)
        hint = tr('●● 봇 목록')
      }
      addButtons()
      break
    }
    case 'result': {
      // Level 1 while Glass is idle: its latest answer (or how to start), paged by 전체 보기.
      if (isGroup(ui)) {
        // 0.7.4: a bot elsewhere (its sessions run here): what it is, whether it can be reached, its newest session.
        const card = groupCard(ui)
        const live = liveSessions(ui)
        const asks = live.filter((x) => x.state === 'answer').length
        head = header(`${asks ? '●' : live.length ? '○' : '■'} ${whereName(ui, bot)}  ${asks ? tr('답변 필요') : live.length ? tr('작업 중') : tr('쉬는 중')}`, headRight(ui))
        const blocked = groupBlocked(ui)
        hint = tr('●● 봇 목록')
        if (workItems(ui).length) {
          addBotLeft()
          break
        }
        const reach = blocked ? wrap(tr('말하기 불가: {0}', blocked), LEFT_TEXT_W).slice(0, 3) : wrap(tr('직접 말하면 그 봇에게 질문으로 가요'), LEFT_TEXT_W)
        const lines = [
          fit(clean(card?.purpose || tr('다른 곳에서 띄운 세션')), LEFT_TEXT_W),
          fit(tr('세션 {0}{1} · 지난 {2}', live.length, asks ? tr(' · 답변 필요 {0}', asks) : '', pastSessions(ui).length), LEFT_TEXT_W),
          '',
          ...reach,
          ...(card?.last ? [fit(`› ${clean(card.last)}`, LEFT_TEXT_W)] : []),
        ]
        addLeft(lines, 38)
        addButtons()
        hint = tr('●● 봇 목록')
        break
      }
      if (!ui.done) {
        head = header(tr('■ {0}  쉬는 중', whereName(ui, name)), headRight(ui))
        hint = tr('●● 봇 목록  길게: 말하기')
        if (workItems(ui).length) {
          addBotLeft()
          break
        }
        addLeft([tr('아직 대화가 없어요'), '', ...wrap(tr('길게 누르고 할 일을 말해 보세요'), LEFT_TEXT_W)], 38, DIM)
        addButtons()
        hint = tr('●● 봇 목록  길게: 말하기')
        break
      }
      const d = ui.done
      const st = d.status ?? 'completed'
      // A failure needs the owner (●); a finished or stopped task is done (■).
      head = header(`${st === 'failed' ? '●' : '■'} ${whereName(ui, name)}  ${DONE_TITLE[st]}`, headRight(ui))
      // 0.8.5: a fixed screen: the reply's start (글보기 reads it all), the numbered items below.
      hint = tr('●● 봇 목록  길게: 말하기')
      addBotLeft()
      break
    }
    case 'asks': {
      // 0.8.2 "확인 필요": the items waiting on the owner, numbered as on the bot screen.
      const list = askItems(ui)
      const s = list[ui.focus]
      const note = ui.bots?.find((b) => b.id === ui.bot?.id)?.itemsNote
      head = header(tr('● {0}  확인 필요 {1}', bot, list.length))
      // 1.0.6: what the one under ▶ asks, whole; how to answer it is on its own screen.
      addLeft(s ? [
        fit(`● ${clean(s.main ? bot : s.name)}`, LEFT_TEXT_W),
        '',
        ...cutLines(wrap(clean(s.summary || tr('답변 기다림')).replace(/\s+/g, ' '), LEFT_TEXT_W), 5),
      ] : [tr('확인할 것이 없어요'), ...(note ? ['', ...wrap(clean(note), LEFT_TEXT_W).slice(0, 4)] : [])], 38, s ? BRIGHT : DIM)
      addButtons()
      hint = tr('●● 뒤로')
      break
    }
    case 'status': {
      // "작업 현황 정리" (0.7.3): the bridge's short status (≤6 lines), waiting-on-the-owner first.
      const st = ui.status
      const icon = !st ? '○' : st.counts.answer ? '●' : st.counts.working ? '○' : '■'
      head = header(tr('{0} {1}  작업 현황', icon, bot))
      addLeft(st ? st.lines.slice(0, 6).map((l) => fit(clean(l), LEFT_TEXT_W)) : [tr('정리하는 중…')], 38, st ? BRIGHT : DIM)
      addButtons()
      hint = tr('●● 뒤로  길게: 말하기')
      break
    }
    case 'botoff': {
      // "봇 끄기" confirm (0.7.3), in the "확인 필요" pattern: question, what happens, 1 / 2.
      head = tr('● {0}  확인 필요', clean(bot))
      const n = ui.offCount ?? 0
      addLeft(wrap(tr('{0} 를 끌까요?', bot), LEFT_TEXT_W).slice(0, 2), 38)
      addNote([
        ...(isGroup(ui) ? [
          ...wrap(tr('이 서버에서 도는 세션 {0}개를 멈춰요.', n), LEFT_TEXT_W),
          ...wrap(tr('{0} 자체는 다른 컴퓨터에 있어 여기서 끌 수 없어요. 끝난 세션은 그대로예요.', bot), LEFT_TEXT_W),
        ] : [
          ...wrap(tr('지금 하던 답{0}를 멈춰요.', n ? tr('과 작업 중인 세션 {0}개', n) : ''), LEFT_TEXT_W),
          ...wrap(tr('폴더·대화·끝난 세션은 그대로예요.'), LEFT_TEXT_W),
          ...wrap(ui.bot.default ? tr('{0} 는 목록에 남고 다음 말에 다시 일해요.', bot) : tr('목록에서 빠지고, 같은 이름으로 만들면 돌아와요.'), LEFT_TEXT_W),
        ]),
      ])
      addButtons()
      hint = tr('●● 취소')
      break
    }
    case 'stop': {
      head = tr('● {0}  멈출까요?', name)
      const prog = progressOf(ui.reply)
      const now = prog
        ? [fit(`${bar(prog.done, prog.total)}  ${prog.done}/${prog.total}`, LEFT_TEXT_W), ...(prog.step ? [fit(clean(prog.step), LEFT_TEXT_W)] : [])]
        : ui.lastTool ? [fit('· ' + clean(ui.lastTool), LEFT_TEXT_W)] : []
      addLeft(wrap(tr('하던 작업을 지금 멈출까요?'), LEFT_TEXT_W), 38)
      addNote([...now, ...(now.length ? [''] : []), ...wrap(tr('바꾼 파일은 그대로 남고, 다시 지시하면 이어서 해요.'), LEFT_TEXT_W)])
      hint = tr('●● 뒤로')
      addButtons()
      if (ui.armed) hint = tr('● 한 번 더: 멈추기   다른 동작: 취소')
      break
    }
    case 'full': {
      // 0.8.5 "글보기": the whole text; the frame never moves and ● / ●● both go back.
      // 1.0.6: a page at a time, each ending where a paragraph or a sentence ends; where you are is at the
      // footer's right end, where "more" is on every screen ("▼ 1/3쪽", "끝 3/3쪽").
      const r = readerView(ui)
      head = header(tr('{0}  글보기', name))
      footRight = r.where
      // 0.8.10 (owner): ●● is always one level back, never a menu.
      hint = ui.approval && onMainSession(ui) ? tr('▲▼ 넘기기  ● 답하러 가기  ●● 뒤로') : tr('▲▼ 넘기기  ●● 돌아가기')
      add({ id: 6, name: 'full', ...FULL, text: r.shown.join('\n'), color: BRIGHT })
      break
    }
    case 'botset': {
      // 0.8.7 "설정": the bot's 모델·노력 / 봇 끄기 (its two-step confirm) / 봇 삭제, or a session's 모델·노력.
      const session = !!ui.session && !ui.session.main && !ui.session.test
      const sm = session && ui.sessionSettings?.id === ui.session?.id ? ui.sessionSettings : undefined
      // 1.0.6: what is set now (model, what is left with its reset, the wake word), not what the buttons do:
      // the buttons say that, and a second tap says so when it is needed.
      head = header(tr('{0}  설정', name))
      const st = session ? sm : isGroup(ui) || !ownBot(ui) ? undefined : ui.settings
      // 1.0.7: a bot or session on another PC: its PC's own account, when the hub has it.
      const left = usageLines(st ?? remoteUsage(ui, session ? ui.session?.id : undefined))
      const about = !session && !ownBot(ui) ? wrap(tr('모델·노력과 끄기는 {0} 에서 해요.', clean(currentPc(ui)?.name ?? tr('그 PC'))), LEFT_TEXT_W)
        : !session && isGroup(ui) ? wrap(tr('봇 끄기: 이 서버에서 도는 세션을 멈춰요.'), LEFT_TEXT_W)
        : st && (!session || ui.session?.settings) ? [fit(tr('모델  {0}', settingsText(st)), LEFT_TEXT_W)] : []
      const wake = !session && ui.wake ? [fit(tr('"{0}"  {1}', ui.wake.phrase, ui.wake.on ? tr('켜짐') : tr('꺼짐')), LEFT_TEXT_W)] : []
      const full = [...about, ...(about.length && left.length ? [''] : []), ...left.map((l) => fit(l, LEFT_TEXT_W)), ...(wake.length && (about.length || left.length) ? [''] : []), ...wake]
      addLeft(full.length > GRID_LINES ? full.filter((l) => l) : full, 38, DIM)
      addButtons()
      hint = ui.armed ? tr('● 한 번 더: 실행   다른 동작: 취소') : tr('●● 돌아가기')
      break
    }
    case 'wake': {
      // The wake word ("헤이 신코"): on or off, the recordings, and what it costs.
      const w = ui.wake
      head = header(tr('헤이 신코'), w ? (w.on ? tr('켜짐') : tr('꺼짐')) : '')
      const lines = !w ? [tr('불러오는 중…')] : [
        ...wrap(tr('"{0}" 라고 하면 듣기 시작', w.phrase), LEFT_TEXT_W).slice(0, 2),
        fit(tr('내 목소리 녹음 {0}/{1}', w.takes, WAKE_TAKES), LEFT_TEXT_W),
        '',
        ...wrap(tr('앱이 열려 있을 때만 되고 배터리를 더 써요. 녹음은 폰에만 있어요.'), LEFT_TEXT_W),
      ]
      addLeft(lines.length > GRID_LINES ? lines.filter((l) => l) : lines, 38)
      addButtons()
      hint = ui.armed ? tr('● 한 번 더: 녹음 지우기   다른 동작: 취소') : tr('●● 돌아가기')
      break
    }
    case 'wakerec': {
      // One take after another: when to speak, and how it went.
      const w = ui.wake
      const rec = w?.rec
      const n = rec?.n ?? 1
      head = header(tr('목소리 녹음'), `${n}/${WAKE_TAKES}`)
      const say = fit(`"${w?.phrase ?? ''}"`, LEFT_TEXT_W)
      const lines = !rec || rec.phase === 'ready' ? [tr('곧 시작해요…'), say]
        : rec.phase === 'listen' ? [tr('지금 말하세요'), say, '', levelBar(ui.levels)]
        : rec.phase === 'got' ? [...wrap(tr('{0}번째를 잘 들었어요', n), LEFT_TEXT_W), ...wrap(n < WAKE_TAKES ? tr('곧 다음 녹음이 시작돼요') : tr('다 녹음했어요'), LEFT_TEXT_W)]
        : rec.phase === 'missed' ? [...wrap(tr('못 들었어요'), LEFT_TEXT_W), ...wrap(tr('조용한 곳에서 "{0}" 만 또렷하게 말해 주세요', w!.phrase), LEFT_TEXT_W)]
        : [...wrap(tr('마이크를 켤 수 없어요'), LEFT_TEXT_W)]
      addLeft(lines, 38)
      addButtons()
      hint = tr('●● 그만하기')
      break
    }
    case 'speak': {
      head = ui.intent === 'notify' ? tr('에디터  알림 듣는 중') : ui.intent === 'new' ? tr('새 세션  듣는 중') : ui.intent === 'tell' ? tr('{0}  {1}에게 묻기', name, bot) : ui.intent === 'direct' ? (ui.session?.item ? tr('{0}  답 듣는 중', name) : tr('{0}  직접 지시 듣는 중', name))
        : ui.intent === 'botname' ? tr('새 봇  이름 듣는 중') : ui.intent === 'botpurpose' ? tr('새 봇 {0}  할 일 듣는 중', clean(ui.newBot?.name ?? '')) : ui.fresh ? tr('새 요청  듣는 중') : tr('{0}  듣는 중', name)
      const say = ui.intent === 'notify' ? tr('에디터에 띄울 알림을 말하세요') : ui.intent === 'new' ? tr('새 세션에서 할 일을 말하세요') : ui.intent === 'tell' ? tr('이 세션에 대해 {0} 에게 물어보세요', bot) : ui.intent === 'direct' ? (ui.session?.item ? tr('답을 말하세요') : tr('세션에 바로 보낼 지시를 말하세요'))
        : ui.intent === 'botname' ? tr('새 봇의 이름을 말하세요 (예: 리서치)') : ui.intent === 'botpurpose' ? tr('이 봇이 할 일을 한 문장으로 말하세요') : ui.fresh ? tr('할 일을 말하세요') : tr('편하게 말하세요')
      addLeft([levelBar(ui.levels), fit(ui.voiceNote ?? say, LEFT_TEXT_W)], 38)
      const t = ui.heard ? tail(wrap(clean(ui.heard), BOX_TEXT_W), BOX_LINES) : ['…']
      add({ id: 5, name: 'box', ...BOX, text: t.join('\n'), color: BRIGHT, border: true })
      hint = tr('●● 취소')
      addButtons()
      break
    }
    case 'heard': {
      head = ui.intent === 'notify' ? tr('에디터  알림 확인') : ui.intent === 'new' ? tr('새 세션  시작 전 확인') : ui.intent === 'botname' ? tr('새 봇  이름 확인') : ui.intent === 'botpurpose' ? tr('새 봇  만들기 전 확인')
        : ui.fresh ? tr('새 요청  보내기 전 확인') : tr('{0}  보내기 전 확인', name)
      const agentLabel = ui.where?.agent ? ui.where.agents?.find((a) => a.id === ui.where!.agent)?.label ?? ui.where.agent : ''
      const note = ui.intent === 'notify' ? tr('에디터에 이 알림을 띄울까요?')
        : ui.intent === 'new' && ui.where?.cwd ? tr('{0} 로 {1} 에서 새 세션을 시작할까요?', agentLabel, folderName(ui.where.cwd))
        : ui.intent === 'new' ? tr('이 일로 새 세션을 시작할까요?')
        : ui.intent === 'tell' ? tr('{0} 에게 {1} 에 대해 물을까요?', bot, name)
        : ui.intent === 'direct' && ui.session?.item ? tr('{0} 에게 이 답을 보낼까요?', bot)
        : ui.intent === 'direct' ? tr('{0} 에 바로 보낼까요? {1} 를 거치지 않아요.', name, bot)
        : ui.intent === 'botname' ? tr('이 이름으로 할까요? 다음에 할 일을 말해요.')
        : ui.intent === 'botpurpose' ? tr('이 봇을 만들까요? 자기 폴더와 규칙으로 따로 돌아요.')
        : ui.fresh ? tr('이 일로 새 요청을 보낼까요?') : tr('이렇게 들었어요')
      addLeft(wrap(note, LEFT_TEXT_W).slice(0, 2), 38)
      const heard = ui.heard.trim() || NOT_HEARD
      const said = ui.intent === 'botpurpose' ? tr('이름: {0}\n할 일: {1}', ui.newBot?.name ?? '', heard) : heard
      const t = said.split('\n').flatMap((l) => wrap(clean(l), BOX_TEXT_W))
      add({ id: 5, name: 'box', ...BOX, text: t.slice(0, BOX_LINES).join('\n'), color: BRIGHT, border: true })
      hint = tr('●● 취소')
      addButtons()
      break
    }
  }
  if (!ui.connected && ui.screen !== 'history') {
    boxes.length = 0
    side = []
    above = []
    below = []
    footRight = ''
    ;({ head, hint } = linkScreen(ui, add, addButtons, (l) => void side.push(...l), addNote))
  }
  // Grid screens: the header line is as wide as the left column. Its right part stays on it when both fit,
  // else goes to the footer's right end, before what is out of view ("▼ 7 작업 멈추기"); with no room there
  // either, the header keeps the usage alone and the name is cut. 1.0.6: the usage ("주간 38% 남음") comes as
  // that last part only, so it is always on the header's right end and the name gives way to it.
  const [headLeft, info0 = '', infoTight = '', usageOnly = ''] = head.split('\t')
  const infoOn = [info0, infoTight].find((t) => t && px(headLeft) + 16 + px(t) <= LEFT_TEXT_W) ?? ''
  let infoInFooter = false
  const footLine = (): string => {
    const w = FOOTER.w - 4
    const count = hiddenMark(above, below, false)
    if (ui.toast) return count ? spreadIn(clean(ui.toast), count, w) : fit(clean(ui.toast), w)
    if (!grid) {
      const right = footRight || count
      if (!right) return fit(hint, w)
      return spreadIn(shorterHints(hint).find((h) => px(h) + 16 + px(right) <= w) ?? hint, right, w)
    }
    const info = infoOn ? '' : info0
    const fits = (left: string, right: string) => px(left) + 16 + px(right) <= w
    if (!count) {
      const left = info ? shorterHints(hint).find((h) => fits(h, info)) : undefined
      infoInFooter = left !== undefined
      return left !== undefined ? spreadIn(left, info, w) : fit(hint, w)
    }
    // Buttons are out of view: that always shows. The hint gets shorter first, then the model goes.
    const hints = shorterHints(hint)
    for (const mark of [hiddenMark(above, below, true), count]) {
      for (const right of info ? [`${info}  ${mark}`, mark] : [mark]) {
        const left = hints.find((h) => fits(h, right))
        if (left) {
          infoInFooter = !!info && right !== mark
          return spreadIn(left, right, w)
        }
      }
    }
    return spreadIn(hints.at(-1)!, count, w)
  }
  const footer = footLine()
  // Another session needs the owner: a bright bordered banner over the footer (not on the list,
  // which already sorts that session to the top, and not while speaking).
  const banner = ui.connected && ui.banner && !ui.toast && !['bots', 'list', 'speak', 'heard', 'wakerec', 'model', 'where', 'botoff'].includes(ui.screen) ? ui.banner : undefined
  const headLine = (): string => {
    if (infoOn) return spreadIn(headLeft, infoOn, LEFT_TEXT_W)
    if (!usageOnly || (infoInFooter && !banner)) return keepState(headLeft, LEFT_TEXT_W)
    // "○ 아주 긴 이…  작업 중": the name gives way, not the state.
    const at = headLeft.lastIndexOf('  ')
    const state = at > 0 ? headLeft.slice(at) : ''
    return spreadIn(fit(at > 0 ? headLeft.slice(0, at) : headLeft, LEFT_TEXT_W - px(usageOnly) - 16 - px(state) - 4) + state, usageOnly, LEFT_TEXT_W)
  }
  // A note or a box under the left text (grid screens): the shared container ends above it.
  const under = boxes.filter((b) => b.name === 'note' || b.name === 'box').map((b) => b.y)
  const sideH = under.length ? Math.min(...under) - 4 - SIDE.y : SIDE.h
  boxes.unshift(
    grid
      ? { id: 1, name: 'left', ...SIDE, h: sideH, text: [headLine(), '', ...side.slice(0, Math.min(GRID_LINES, Math.floor(sideH / 27) - 2))].join('\n'), color: BRIGHT }
      : { id: 1, name: 'header', ...HEADER, text: headerLine(head), color: BRIGHT, capture: true },
    // The grid's input goes to the one-line footer (a capturing container scrolls its own text).
    banner
      ? { id: 2, name: 'banner', ...BANNER, color: BRIGHT, border: true, text: bannerText(banner), ...(grid ? { capture: true } : {}) }
      : { id: 2, name: 'footer', ...FOOTER, text: footer, color: DIM, ...(grid ? { capture: true } : {}) },
  )
  const mirror = boxes.map((b) => (b.border ? `[${b.text.replace(/\n/g, ' / ')}]` : b.text)).join('\n')
  return { boxes, mirror }
}

// ── ●● = one level back (0.8.10, owner; Even's convention) ────────────────────────────────────
/** What a double tap does: 'exit' (the system exit dialog) or the screen it goes back to. */
export interface BackContext {
  /** An old bridge without a bot list: the bot screen is the top. */
  singleBot?: boolean
  /** The voice screens: where speaking started. */
  voiceBack?: ScreenId
}

/** One level up from `ui`: every screen leads to the top in a few double taps, and the top exits. */
export function backOf(ui: Ui, ctx: BackContext = {}): { to: 'exit' } | { to: ScreenId; patch?: Partial<Ui> } {
  const worker = !!ui.session && !ui.session.main && !ui.session.test
  const convo: ScreenId = !isGroup(ui) && (ui.approval || ui.active) ? 'convo' : 'result'
  const top = ctx.singleBot && !severalPcs(ui) ? { to: 'exit' as const } : { to: 'bots' as const }
  if (ui.screen === 'history') {
    const h = ui.history
    if (h?.level === 'read') return { to: 'history', patch: { history: { ...h, level: 'sessions' } } }
    if (h?.level === 'sessions') return { to: 'history', patch: { history: { ...h, level: 'bots' } } }
    return { to: 'bots' }
  }
  if (!ui.connected) return { to: 'exit' }
  switch (ui.screen) {
    // Several PCs (PC → 봇 → 세션): the PC list is the top; else the bot list is.
    case 'pcs': return { to: 'exit' }
    case 'bots': return { to: severalPcs(ui) ? 'pcs' : 'exit' }
    case 'result':
    case 'convo': return top
    case 'session':
      // An Orca Item: the question before this one, else 확인 필요.
      if (itemStep(ui)) return { to: 'session', patch: { picks: { id: ui.session!.id, list: ui.picks!.list.slice(0, -1) } } }
      return { to: ui.session?.item ? 'asks' : 'list' }
    case 'full':
    case 'botset': return { to: worker ? 'session' : convo }
    case 'model':
      if (ui.pick === 'effort' && pickSettings(ui)?.models.length) return { to: 'model', patch: { pick: 'model' } }
      return { to: 'botset' }
    case 'botoff':
    case 'botdel':
    case 'wake': return { to: 'botset' }
    case 'wakerec': return { to: 'wake' }
    case 'devices': return { to: 'bots' }
    case 'editor': return ui.editor && ui.editor.mode !== 'menu' ? { to: 'editor', patch: { editor: { ...ui.editor, mode: 'menu' } } } : { to: 'bots' }
    case 'where': {
      const w = ui.where
      if (w?.step === 'folder') return { to: 'where', patch: { where: w.path !== null ? { ...w, path: w.parent ?? null, parent: null } : { ...w, step: 'agent', agent: undefined } } }
      return w?.for === 'bot' ? { to: 'bots' } : { to: 'list' }
    }
    case 'speak':
    case 'heard': return { to: ctx.voiceBack && ['bots', 'list', 'session', 'full', 'botset', 'wake', 'status', 'asks', 'editor'].includes(ctx.voiceBack) ? ctx.voiceBack : convo }
    default: return { to: convo } // list, status, asks, stop
  }
}
