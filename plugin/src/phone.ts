// The phone page (index.html): the conversation with the open bot or one session as a chat, or what the glasses show now;
// the lists to move between (PCs, bots, sessions), and the settings. What it shows comes from main.ts (the same `ui` the
// glasses are drawn from) and, for earlier messages, from the bridge's /turns and /summary.
//
// The open PC and bot are shared with the glasses (one `client`). Everything else is the phone's own: which list or
// session it shows, the view, what is typed. Looking around here never moves the glasses.

import type { BridgeClient } from './bridge-client'
import { ChatLog, PAGE, SessionLog, blocksOf, choicesOf, clockOf, dayLabel, doneSteps, groupsOf, itemsOf, turnOf, whenOf, type Block, type Item, type Row, type Span } from './chat.ts'
import { drawBoxes } from './draw.ts'
import { t as tr } from './i18n.ts'
import { Notices, sessionFor, summaryOf, type NoticeMode } from './notice.ts'
import type { MicState } from './wake-control.ts'
import { keptSwitch, limitsLines, placePath, placeText, switchGroups, type PlaceLevel } from './place.ts'
import { THEMES, THEME_KEY, parseTheme, setTheme, themeChoice, type ThemeChoice } from './theme.ts'
import type { LimitSwitch, MergedPc } from './pcs.ts'
import { ownPc } from './pcs.ts'
import {
  PC_ICON, botCardState, botName, buttons, choiceText, currentPc, deleteWarning, groupBlocked, homeItems, isGroup, itemQuestion, itemStep,
  limitKey, liveSessions, onOtherPc, pastSessions, pcCardLine, pcCardState, remoteBlocked, remoteUsage, sessionChoices, sessionsLabel, settingsText, severalPcs, shortTime, takesDirect, usageLines,
  type AgentSettings, type Box, type DeviceInfo, type Intent, type Session, type Ui,
} from './screens.ts'

export type PhoneLevel = 'pcs' | 'bots' | 'sessions' | 'chat'
export type PhoneView = 'chat' | 'glasses'

export interface PhoneHost {
  ui: Ui
  client(): BridgeClient
  /** The PC link and bot that are open: one conversation. */
  chatKey(): string
  isPublic: boolean
  version: string
  /** The bridge has one bot and no bot list (before 0.7.0). */
  singleBot(): boolean
  /** The turn whose events come in. */
  following(): string | null
  load(key: string): Promise<string>
  save(key: string, value: string): Promise<void>
  draw(): void
  /** Like speaking on the glasses; throws when it was not sent. */
  send(text: string, about?: Session, intent?: Intent): Promise<void>
  answer(option: string | undefined, choice: 'once' | 'deny'): Promise<void>
  stop(): Promise<unknown>
  /** `pc`: the bot is on another PC of the list (its key): that PC is opened first. */
  openBot(id: string, pc?: string): Promise<void>
  openPc(key: string): Promise<boolean>
  botOff(id: string): Promise<void>
  deleteBot(id: string): Promise<void>
  createBot(name: string, purpose: string): Promise<void>
  revokeDevice(d: DeviceInfo): Promise<void>
  /** What taking this PC off the list means ("이 폰에서 PC 빼기", "목록에서 지우기"), when it can be. */
  canRemovePc(p: MergedPc): string | undefined
  removePc(p: MergedPc): Promise<void>
  /** 1.0.8: the switch for a paired PC's limits, on the hub that reaches it; null: it has none (or the hub is older). */
  pcLimits(p: MergedPc): Promise<LimitSwitch | null>
  setPcLimits(p: MergedPc, on: boolean): Promise<LimitSwitch>
  refreshSessions(): Promise<void>
  refreshBots(): Promise<void>
  refreshPcs(): Promise<void>
  retry(): void
  /** The setup card, to type another address or code. */
  repair(): void
  /** The microphone by the message box: the wake word's state, or undefined where there is no wake word (private edition). */
  mic(): MicState | undefined
  /** The microphone was tapped: what hearing "헤이 신코" does, or (listening) cancels that voice input. */
  micTap(): void
}

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T
const errText = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 160)
const S_ICON = { answer: '●', working: '○', done: '■' } as const

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}
function button(cls: string, text: string, tap: () => void): HTMLButtonElement {
  const b = el('button', cls, text)
  b.onclick = tap
  return b
}

let host: PhoneHost
let level: PhoneLevel = 'chat'
let session: string | null = null
let view: PhoneView = 'chat'
let settingsOpen = false
/** The sheet to switch bot or PC and to reach the lists and the settings. */
let sheetOpen = false
/** The setup card is needed (no PC yet, or it cannot be reached); `peek`: the owner looks at the glasses view meanwhile. */
let setupOn = false
let peek = false
/** Something that runs on a second tap was tapped once: its key. Any other tap takes it back. */
let armed = ''
/** The bot whose 끄기 / 삭제 are open on the bot list. */
let botMenu = ''
let offAsk = false
let del: { id: string; name: string } | null = null
let delArmed = false
/** 작업 현황, pinned under the top bar (notice.ts): per bot, open, folded or closed. */
let notices: Notices
/** The ⋯ menu in the top bar is open. */
let moreOpen = false
let devices: DeviceInfo[] | null = null
/** The settings row whose choices are open (모델, 노력, 테마). */
let pickOpen: '' | 'model' | 'effort' | 'theme' = ''
/** Where the next message goes: to the bot or a new session; in a session: straight to it, or to the bot about it. */
let mode: 'bot' | 'new' | 'direct' | 'tell' = 'bot'
let boxes: Box[] = []
let mirror = ''
/** Sections that only change with their key. */
const keys = new Map<string, string>()

const logs = new Map<string, ChatLog>()
const sessionLogs = new Map<string, SessionLog>()
const drafts = new Map<string, string>()

/** The open bot's conversation. */
export function chatLog(): ChatLog {
  const k = host.chatKey()
  let l = logs.get(k)
  if (!l) logs.set(k, (l = new ChatLog()))
  return l
}
function sessionLog(id: string): SessionLog {
  const k = `${host.chatKey()}|${id}`
  let l = sessionLogs.get(k)
  if (!l) sessionLogs.set(k, (l = new SessionLog()))
  return l
}

const openSession = (): Session | undefined => (session ? host.ui.sessions.find((x) => x.id === session) : undefined)
/** The conversation on the page (its draft, its scroll position). */
const convoKey = () => `${host.chatKey()}|${session ?? ''}`
/** True when `key` changed: the section has to be drawn again. */
function changed(section: string, key: unknown): boolean {
  const k = JSON.stringify(key) ?? ''
  if (keys.get(section) === k) return false
  keys.set(section, k)
  return true
}

// ── Moving around ───────────────────────────────────────────────────────────────────────────
export function phoneGo(to: PhoneLevel, id: string | null = null): void {
  saveDraft()
  level = to
  session = to === 'chat' ? id : null
  settingsOpen = false
  sheetOpen = false
  armed = ''
  botMenu = ''
  offAsk = false
  moreOpen = false
  mode = session ? 'direct' : 'bot'
  del = null
  delArmed = false
  if (to !== 'chat') for (const id of ['lv-pcs', 'lv-bots', 'lv-sessions']) $(id).scrollTop = 0
  loadDraft()
  phonePaint()
  if (to === 'chat') toEnd()
}

/** The bot that is open changed: its conversation replaces the last one's. A list that is being read stays. */
export function phoneBotChanged(): void {
  armed = ''
  offAsk = false
  // The draft of the bot before was typed under its own key.
  if (level === 'chat') {
    session = null
    mode = 'bot'
    loadDraft()
    phonePaint()
    toEnd()
  } else phonePaint()
  void loadChat()
}

let draftKey = ''
function saveDraft(): void {
  if (draftKey) drafts.set(draftKey, $<HTMLTextAreaElement>('prompt').value)
}
function loadDraft(): void {
  draftKey = convoKey()
  const box = $<HTMLTextAreaElement>('prompt')
  box.value = drafts.get(draftKey) ?? ''
  grow()
}

/** Back always ends at the open bot's conversation; the sheet (☰ or the title) leads everywhere else. */
function goBack(): void {
  if (sheetOpen) return closeSheet()
  if (settingsOpen) return closeSettings()
  if (view === 'glasses') return setView('chat')
  return phoneGo('chat')
}
/** The page is the open bot's conversation: ☰ in place of ←. */
const atRoot = (page: string) => page === 'lv-chat' && !session

function lists(to: 'pcs' | 'bots'): void {
  phoneGo(to)
  void (to === 'pcs' ? host.refreshPcs() : host.refreshBots())
}

export function phoneSettings(open = true): void {
  settingsOpen = open
  sheetOpen = false
  moreOpen = false
  armed = ''
  pickOpen = ''
  if (open) $('settings').scrollTop = 0
  phonePaint()
  if (open && host.ui.connected) void readSettings()
}
function closeSettings(): void {
  settingsOpen = false
  offAsk = false
  armed = ''
  phonePaint()
}

function setView(v: PhoneView): void {
  view = v
  settingsOpen = false
  sheetOpen = false
  moreOpen = false
  peek = v === 'glasses'
  void host.save('phone_view', v)
  phonePaint()
  if (v === 'chat') toEnd()
}

/** Shows or hides the setup card (public.ts showSetup). */
export function phoneSetup(on: boolean): void {
  setupOn = on
  if (on) {
    peek = false
    settingsOpen = false
  }
  phonePaint()
}

let noteTimer: ReturnType<typeof setTimeout> | undefined
/** One line over the page that goes by itself. */
export function phoneNote(text: string, ms = 6000): void {
  clearTimeout(noteTimer)
  $('homemsg').textContent = text
  if (text) noteTimer = setTimeout(() => ($('homemsg').textContent = ''), ms)
}
/** Runs something main.ts does and shows what it says about it (its toast on the glasses) here too. */
async function told(p: Promise<unknown>): Promise<void> {
  const was = host.ui.toast
  await p.catch((err) => phoneNote(errText(err)))
  if (host.ui.toast && host.ui.toast !== was) phoneNote(host.ui.toast)
  phonePaint()
}

/** A second tap on the same thing runs it; the first only arms it. */
function second(key: string, run: () => void): void {
  if (armed !== key) armed = key
  else {
    armed = ''
    run()
  }
  phonePaint()
}

// ── Drawing ─────────────────────────────────────────────────────────────────────────────────
/** The glasses took the last page. */
let onGlasses = true
export function phoneGlasses(took: boolean): void {
  if (took === onGlasses) return
  onGlasses = took
  phonePaint()
}

/** After every change (main.ts paint). With `now`: the page the glasses are sent. */
export function phonePaint(now?: { boxes: Box[]; mirror: string }): void {
  if (now) ({ boxes, mirror } = now)
  if (!host) return
  const { ui } = host
  const s = openSession()
  // The open session is gone (closed, answered or removed elsewhere).
  if (session && !s && ui.connected) {
    const item = session.startsWith('item:')
    if (item) phoneNote(tr('처리됐거나 질문이 바뀐 항목이에요'))
    return phoneGo(item ? 'chat' : 'sessions')
  }
  const page = settingsOpen ? 'settings' : setupOn && !peek ? 'setuppage' : view === 'glasses' ? 'glassview' : `lv-${level}`
  for (const id of ['settings', 'setuppage', 'glassview', 'lv-pcs', 'lv-bots', 'lv-sessions', 'lv-chat']) $(id).hidden = id !== page
  // The session row lives in the top layer; only the conversation has it (paintStrip decides there).
  if (page !== 'lv-chat') $('strip').hidden = true
  paintHeader(page, s)
  paintLink(page)
  paintNotice(page)
  paintMore(page)
  paintDelete()
  paintSheet(page)
  if (page === 'settings') paintSettings(s)
  else if (page === 'glassview') paintGlasses()
  else if (page === 'lv-pcs') paintPcs()
  else if (page === 'lv-bots') paintBots()
  else if (page === 'lv-sessions') paintSessions()
  else if (page === 'lv-chat') paintChat(s)
}

/** The info pages: a teal band with a round ✕ in place of the bar. */
const INFO = new Set(['settings', 'lv-pcs', 'lv-bots'])

function paintHeader(page: string, s?: Session): void {
  const { ui } = host
  const pc = currentPc(ui)?.name ?? ''
  const several = severalPcs(ui)
  const bot = botName(ui)
  let title = bot
  let sub = [several ? pc : '', isGroup(ui) || ui.bot.remote || !ui.settings ? '' : settingsText(ui.settings)].filter(Boolean).join(' · ')
  if (page === 'settings') [title, sub] = [tr('설정'), '']
  else if (page === 'setuppage') [title, sub] = ['', ''] // the page says the name itself
  else if (page === 'lv-pcs') [title, sub] = [tr('PC 목록'), '']
  else if (page === 'lv-bots') [title, sub] = [several ? tr('{0} 의 봇', pc) : tr('봇'), '']
  else if (page === 'lv-sessions') [title, sub] = [tr('세션'), bot]
  else if (page === 'glassview') sub = tr('안경에 보이는 화면')
  else if (s) [title, sub] = [s.name, `${s.item ? tr('Orca 항목 #{0}', s.item.number) : tr(s.state === 'answer' ? '답변 필요' : s.state === 'working' ? '작업 중' : '지난 세션')} · ${bot}`]
  if (changed('header', [title, sub, page, view, session])) {
    const root = atRoot(page)
    const setup = page === 'setuppage'
    const band = INFO.has(page)
    $('chrome').classList.toggle('band', band)
    $('title').textContent = title
    $('sub').textContent = sub
    $('sub').hidden = !sub
    $('menu').hidden = !root
    $('back').hidden = root || setup
    $('back').setAttribute('aria-label', band ? tr('닫기') : tr('뒤로'))
    // The title opens the sheet too, except where there is nothing to switch.
    const sheet = !band && !setup
    $('chev').style.display = sheet ? '' : 'none'
    $('where').tabIndex = sheet ? 0 : -1
    $('where').setAttribute('aria-label', sheet ? tr('{0}: PC·봇 바꾸기', title) : title)
    $('v-glasses').hidden = band
    $('v-glasses').setAttribute('aria-pressed', String(page === 'glassview'))
    $('v-info').hidden = band || setup
  }
}

// ── 작업 현황: the bridge's status lines as a notice under the top bar (the bot's chat and its sessions) ─────────
const NOTICE_PAGES = new Set(['lv-chat', 'lv-sessions'])
const BADGE = { answer: '답변 필요', working: '작업 중', done: '완료' } as const
/** The notice is drawn for this bot (a bot coming into view reads it again). */
let noticeFor = ''
/** The sessions' states its lines were read from (a change reads them again). */
let noticeRows = ''
/** A turn ran at the last paint: its end reads the lines again. */
let turnWas = false
/** The bot whose mode is being read from storage. */
let modeRead = ''

/** Where the notice can be: connected, on the bot's chat or its sessions. */
const noticePage = (page: string) => host.ui.connected && NOTICE_PAGES.has(page)

function paintNotice(page: string): void {
  const { ui } = host
  const key = host.chatKey()
  const ended = turnWas && !ui.active
  turnWas = ui.active
  const box = $('notice')
  const m = noticePage(page) ? notices.mode(key) : undefined
  // Read from storage once per bot before it is shown (no flash of the default).
  if (noticePage(page) && !m && modeRead !== key) {
    modeRead = key
    void notices.read(key).then(() => phonePaint())
  }
  const show = !!m && m !== 'closed'
  box.hidden = !show
  if (!show) {
    noticeFor = ''
    return void keys.delete('notice')
  }
  // Fresh when it comes into view, when a turn ends and when a session changes state: no polling of its own.
  const rows = ui.sessions.map((x) => `${x.id}=${x.state}`).join(',')
  if (noticeFor !== key || ended || rows !== noticeRows) {
    noticeFor = key
    noticeRows = rows
    queueMicrotask(() => void readNotice())
  }
  const d = notices.get(key)
  const open = m === 'open'
  const bot = botName(ui)
  if (!changed('notice', [key, m, d.lines, d.loading, d.failed, d.at, bot, ui.sessions.map((x) => [x.id, x.name, x.state, x.main, x.test])])) return
  const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.n ?? '' : ''
  const head = button('nhead', '', toggleNotice)
  head.dataset.n = 'head'
  head.setAttribute('aria-expanded', String(open))
  head.setAttribute('aria-controls', 'nlist')
  const summary = d.lines ? summaryOf(d.lines, d.counts) : d.failed ? tr('정리하지 못했어요') : tr('정리하는 중…')
  const icon = svgIcon(ICON.notice)
  icon.classList.add('nic')
  const chev = svgIcon(ICON.down)
  chev.classList.add('nchev')
  head.append(icon, el('b', '', tr('작업 현황')), el('span', 'nsum', summary), chev)
  const close = button('icon nclose', '', closeNotice)
  close.dataset.n = 'close'
  close.setAttribute('aria-label', tr('작업 현황 닫기'))
  close.append(svgIcon(ICON.close))
  const bar = el('div', 'nbar')
  bar.append(head, close)
  box.replaceChildren(bar)
  if (open) {
    const list = el('div', 'nlist')
    list.id = 'nlist'
    if (!d.lines) list.append(el('div', 'nrow nnote', d.failed ? tr('정리하지 못했어요: {0}', d.failed) : tr('정리하는 중…')))
    for (const line of d.lines ?? []) {
      // A line about one session (or the bot's own conversation) opens it; the others are only read.
      const id = sessionFor(line, bot, ui.sessions)
      const row = id ? button('nrow', '', () => phoneGo('chat', id === 'main' ? null : id)) : el('div', 'nrow')
      // The marks the session row and the glasses use, in a tinted badge; the word is for screen readers.
      if (line.state) {
        const tag = el('span', `ntag ${line.state}`, S_ICON[line.state])
        tag.setAttribute('role', 'img')
        tag.setAttribute('aria-label', tr(id === 'main' && line.state === 'done' ? '쉬는 중' : BADGE[line.state]))
        row.append(tag)
      }
      row.append(el('span', 'nt', line.text))
      if (id) row.append(svgIcon(ICON.next))
      list.append(row)
    }
    const foot = el('div', 'nfoot')
    const when = d.lines && d.loading ? tr('정리하는 중…') : d.at ? tr('{0} 기준', clockOf(d.at)) : ''
    if (when) foot.append(el('small', '', when))
    if (d.failed && d.lines) foot.append(el('small', 'nfail', tr('새로 읽지 못했어요')))
    if (d.failed && !d.loading) {
      const again = button('small alt', tr('다시 시도'), () => void readNotice(true))
      again.dataset.n = 'again'
      foot.append(again)
    }
    if (foot.childElementCount) list.append(foot)
    box.append(list)
  }
  if (focused) box.querySelector<HTMLElement>(`[data-n="${focused}"]`)?.focus({ preventScroll: true })
}

/** Reads the bot's status from the bridge (instant there). A failed read keeps the last lines. */
async function readNotice(force = false): Promise<void> {
  const key = host.chatKey()
  if (!host.ui.connected || !notices.due(key, Date.now(), force)) return
  notices.begin(key)
  phonePaint()
  try {
    notices.done(key, await host.client().botStatus())
  } catch (err) {
    notices.fail(key, errText(err))
  }
  phonePaint()
}

function toggleNotice(): void {
  if (notices.toggle(host.chatKey()) === 'open') void readNotice()
  phonePaint()
}
function closeNotice(): void {
  notices.set(host.chatKey(), 'closed')
  moreOpen = false
  phonePaint()
  // Where it comes back from.
  $('v-info').focus({ preventScroll: true })
}
/** 작업 현황 보기 (the ⋯ menu, the sheet, 작업 현황 정리): open and read now. */
function showNotice(): void {
  moreOpen = false
  sheetOpen = false
  if (view === 'glasses') setView('chat')
  notices.set(host.chatKey(), 'open')
  phonePaint()
  void readNotice(true)
}
/** Screenshots (`&notice=open|folded|closed`). */
export function phoneNoticeMode(m: string): void {
  if (m === 'open' || m === 'folded' || m === 'closed') notices.set(host.chatKey(), m as NoticeMode)
}

/** The ⋯ menu: 작업 현황 보기 or 닫기, and the settings. */
function paintMore(page: string): void {
  const show = moreOpen && !INFO.has(page) && page !== 'setuppage'
  $('more').hidden = !show
  $('v-info').setAttribute('aria-expanded', String(show))
  if (!show) {
    moreOpen = false
    return void keys.delete('more')
  }
  const m = notices.mode(host.chatKey())
  const on = noticePage(page) && !!m && m !== 'closed'
  if (!changed('more', [on, host.ui.connected, page])) return
  const box = $('more')
  box.replaceChildren()
  const item = (icon: IconName, name: string, tap: () => void) => {
    const b = button('mi', '', tap)
    b.setAttribute('role', 'menuitem')
    b.append(svgIcon(ICON[icon]), el('span', '', name))
    box.append(b)
  }
  if (host.ui.connected) item('notice', on ? tr('작업 현황 닫기') : tr('작업 현황 보기'), on ? closeNotice : showNotice)
  item('settings', tr('설정'), () => phoneSettings())
}
function toggleMore(): void {
  moreOpen = !moreOpen
  phonePaint()
  if (moreOpen) $('more').querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
}
function closeMore(focus = false): void {
  if (!moreOpen) return
  moreOpen = false
  phonePaint()
  if (focus) $('v-info').focus({ preventScroll: true })
}

// ── The sheet: switch bot or PC, reach the lists and the settings ─────────────────────────────
function openSheet(): void {
  sheetOpen = true
  moreOpen = false
  armed = ''
  // The bots and PCs are read every 5 s (main.ts): the sheet shows what is known now.
  phonePaint()
  ;($('sheet').querySelector('.here') as HTMLElement | null ?? $('sheet').querySelector('button'))?.focus({ preventScroll: true })
}
function closeSheet(): void {
  if (!sheetOpen) return
  sheetOpen = false
  phonePaint()
}

/** Line icons (24×24, drawn with a stroke). */
const ICON = {
  sessions: 'M4 6h16M4 12h16M4 18h10',
  bots: 'M5 9h14v10H5zM12 5v4M9.5 14h.01M14.5 14h.01M3 13v2M21 13v2',
  pcs: 'M3 5h18v11H3zM8 20h8M12 16v4',
  glasses: 'M3 14a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M14 14a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M10 13.5c1.2-.8 2.8-.8 4 0',
  chat: 'M4 5h16v11H9l-5 4z',
  settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M13.4 7a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0M5.4 17a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0-5.2 0',
  add: 'M12 5v14M5 12h14',
  person: 'M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8M4.5 20.5a7.5 7.5 0 0 1 15 0',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h4',
  check: 'M4.5 12.5l4.5 4.5 10.5-10.5',
  steps: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  model: 'M8 8h8v8H8zM10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3',
  effort: 'M4 17a8 8 0 1 1 16 0M12 17l4-5',
  power: 'M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  close: 'M6 6l12 12M18 6L6 18',
  status: 'M4 20V10M10 20V4M16 20v-7M20 20H3',
  notice: 'M3.5 10v4h3.5l7.5 4.5v-13L7 10zM18 9a4 4 0 0 1 0 6M7.5 14.5l1.2 5h2.6l-1-4.3',
  down: 'M6 9l6 6 6-6',
  theme: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 3v18M12 7.5h4.5M12 12h6M12 16.5h4.5',
  next: 'M9 6l6 6-6 6',
} as const
type IconName = keyof typeof ICON

function opt(cls: string, mark: HTMLElement, name: string, meta: string, here: boolean, tap: () => void): HTMLButtonElement {
  const b = button(`opt${here ? ' here' : ''}${cls ? ` ${cls}` : ''}`, '', tap)
  const t = el('span', 'ot')
  t.append(el('b', '', name))
  if (meta) t.append(el('small', '', meta))
  b.append(mark, t)
  // The open one is marked by an accent bar (CSS) and for screen readers.
  if (here) b.setAttribute('aria-current', 'true')
  return b
}
/** The first letter of a name, for its avatar. */
const initial = (name: string) => (Array.from(name.trim())[0] ?? '?').toUpperCase()
/** A small round avatar (a letter or an icon) with a dot for how it is doing. */
function mini(mark: string | IconName, state = '', on = false): HTMLElement {
  const m = el('span', `mini${on ? ' on' : ''}`)
  if (mark in ICON) m.append(svgIcon(ICON[mark as IconName]))
  else m.textContent = mark
  if (state) m.append(el('span', `dot ${state}`))
  m.setAttribute('aria-hidden', 'true')
  return m
}
function svgIcon(d: string): HTMLElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', d)
  svg.append(path)
  return svg as unknown as HTMLElement
}

function paintSheet(page: string): void {
  const { ui } = host
  const show = sheetOpen && page !== 'settings' && page !== 'setuppage'
  $('scrim').hidden = $('sheet').hidden = !show
  if (!show) return void keys.delete('sheet')
  const pcs = ui.pcs ?? []
  const card = (b: Ui['bots'][number]) => [b.id, b.name, b.state, b.live, b.group]
  if (!changed('sheet', [ui.bot.id, ui.bots.map(card), ui.pc, pcs.map((p) => [p.key, p.name, p.state, pcCardState(p), pcCardLine(p), p.bots.map(card)]), view, session])) return
  const box = $('sheet')
  box.replaceChildren(el('div', 'grab'), el('h2', '', tr('PC·봇 바꾸기')))
  box.setAttribute('aria-label', tr('PC·봇 바꾸기'))
  const word = { answer: tr('답변 필요'), working: tr('작업 중'), idle: tr('쉬는 중') } as const
  /** A bot (or a group of sessions) of PC `p` (none: the one in use); the open one is marked. */
  const botOpt = (b: Ui['bots'][number], p?: MergedPc) => {
    const open = b.id === ui.bot.id && (!p || p.key === ui.pc)
    return opt('', mini(initial(b.name), b.group ? 'group' : b.state), b.name, b.group ? botCardState(b) : `${word[b.state]}${b.live ? tr(' · 세션 {0}', b.live) : ''}`, open && !session && view === 'chat', () => {
      sheetOpen = false
      if (open) return phoneGo('chat')
      void openBot(b.id, p && p.key !== ui.pc ? p.key : undefined)
    })
  }
  // PC › 봇, as on the settings page: each PC heads its own bots, one step in; the only PC is not named (place.ts).
  for (const g of switchGroups(pcs, ui.pc, ui.bots)) {
    if (!g.pc) {
      box.append(el('h3', '', tr('봇')))
      for (const b of g.bots) box.append(botOpt(b))
      if (!g.bots.length) box.append(opt('', mini(initial(botName(ui))), botName(ui), '', !session, () => phoneGo('chat')))
      continue
    }
    const p = g.pc
    const group = el('div', `pcgroup${g.current ? ' cur' : ''}`)
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', `${p.name}: ${pcCardState(p)}`)
    group.append(opt('pc', mini('pcs', p.state, g.current), p.name, pcCardState(p), false, () => {
      sheetOpen = false
      if (p.key === ui.pc) return lists('bots')
      void told(host.openPc(p.key))
    }))
    const kids = el('div', 'kids')
    for (const b of g.bots) kids.append(botOpt(b, p))
    // No bots there: why, in its own words (봇 없음, 봇 없음 · 세션만, or the PC's note).
    if (!g.bots.length && g.current && host.singleBot()) kids.append(opt('', mini(initial(botName(ui))), botName(ui), '', !session, () => phoneGo('chat')))
    else if (!g.bots.length) kids.append(el('div', 'empty', pcCardLine(p)))
    group.append(kids)
    box.append(group)
  }
  box.append(el('h3', '', tr('메뉴')))
  const go = (icon: IconName, name: string, tap: () => void) => box.append(opt('act', svgIcon(ICON[icon]), name, '', false, tap))
  if (!isGroup(ui)) go('sessions', tr('세션 전체'), () => phoneGo('sessions'))
  if (ui.connected) go('notice', tr('작업 현황 보기'), showNotice)
  if (!host.singleBot()) go('bots', tr('봇 관리 · 새 봇'), () => lists('bots'))
  go('pcs', tr('PC 목록 · PC 추가'), () => lists('pcs'))
  go(view === 'glasses' ? 'chat' : 'glasses', view === 'glasses' ? tr('채팅으로 돌아가기') : tr('안경 화면 보기'), () => setView(view === 'glasses' ? 'chat' : 'glasses'))
  go('settings', tr('설정'), () => phoneSettings())
}

/** Not connected: what is going on, and how to go on. */
function paintLink(page: string): void {
  const { ui } = host
  const off = !ui.connected && page !== 'setuppage'
  const bar = $('link')
  bar.hidden = !off
  if (!off || !changed('link', [ui.link, ui.retryIn, ui.error, ui.host])) return
  bar.className = ui.link === 'connecting' ? 'wait' : ''
  const retry = () => button('small', tr('다시 시도'), () => host.retry())
  bar.replaceChildren()
  if (ui.link === 'connecting' || !ui.link) bar.append(el('span', '', tr('연결 중…')))
  else if (ui.link === 'retry') bar.append(el('span', '', ui.retryIn ? tr('연결이 끊겼어요. {0}초 뒤 다시 연결해요', ui.retryIn) : tr('다시 연결하는 중…')), retry())
  else if (ui.link === 'offline') bar.append(el('span', '', tr('PC 에 연결할 수 없어요{0}', ui.error ? ` (${ui.error})` : '')), retry(), button('small alt', tr('주소·코드 다시 넣기'), () => host.repair()))
  else bar.append(el('span', '', tr('연결 필요')), button('small', tr('연결하기'), () => host.repair()))
}

function paintGlasses(): void {
  if (document.hidden || !changed('glasses', [onGlasses, boxes.map((b) => [b.name, b.x, b.y, b.w, b.h, b.text, b.color])])) return
  $('glassnote').textContent = onGlasses
    ? tr('안경에 지금 보이는 화면이에요. 여기서는 보기만 하고, 조작은 안경에서 해요.')
    : tr('안경이 연결되지 않았어요. 연결되면 이 화면이 안경에 떠요.')
  const svg = $<SVGSVGElement>('screen')
  svg.innerHTML = drawBoxes(boxes)
  svg.setAttribute('aria-label', mirror)
}

// ── PCs, bots, sessions: info pages (a heading, three tiles for what is used most, then rows) ──
interface Tile { icon: IconName; label: string; tap: () => void }

function infoTop(box: HTMLElement, mark: HTMLElement, name: string, sub: string, tiles: Tile[], more: HTMLElement[] = []): void {
  const head = el('div', 'ihead')
  const t = el('div')
  t.append(el('b', '', name))
  if (sub) t.append(el('small', '', sub))
  head.append(mark, t)
  const row = el('div', 'tiles')
  for (const x of tiles.slice(0, 3)) {
    const b = button('tile', '', x.tap)
    b.append(svgIcon(ICON[x.icon]), el('span', '', x.label))
    row.append(b)
  }
  box.replaceChildren(head, ...more, ...(tiles.length ? [row] : []), el('hr', 'sep'))
}

/** A row: icon, label (and grey lines under it), a grey value and a chevron on the right. */
function lrow(cls: string, icon: HTMLElement | null, label: string, o: { sub?: string[]; val?: string; chev?: boolean }, tap: () => void): HTMLButtonElement {
  const b = button(`lrow${cls ? ` ${cls}` : ''}`, '', tap)
  const t = el('span', 'lt')
  t.append(el('span', '', label))
  for (const x of o.sub ?? []) if (x) t.append(el('small', '', x))
  if (icon) b.append(icon)
  b.append(t)
  if (o.val) b.append(el('span', 'val', o.val))
  if (o.chev !== false) {
    const c = svgIcon('M9 6l6 6-6 6')
    c.setAttribute('class', 'chev')
    b.append(c)
  }
  return b
}

/** Scrolls to a box on the page and puts the cursor in it. */
function focusOn(id: string): void {
  const e = $(id)
  e.scrollIntoView({ block: 'center' })
  e.focus({ preventScroll: true })
}

const tile = {
  sessions: (): Tile => ({ icon: 'sessions', label: tr('세션 전체'), tap: () => phoneGo('sessions') }),
  bots: (): Tile => ({ icon: 'bots', label: tr('봇'), tap: () => lists('bots') }),
  pcs: (): Tile => ({ icon: 'pcs', label: tr('PC 목록'), tap: () => lists('pcs') }),
  glasses: (): Tile => ({ icon: 'glasses', label: tr('안경 화면'), tap: () => setView('glasses') }),
  settings: (): Tile => ({ icon: 'settings', label: tr('설정'), tap: () => phoneSettings() }),
}

function paintPcs(): void {
  const { ui } = host
  const adding = !$('addpc').hidden
  if (!changed('pcs', [ui.pc, ui.pcs?.map((p) => [p.key, p.name, p.state, p.up, pcCardState(p), pcCardLine(p), p.note, p.bots.length]), armed, adding, host.singleBot()])) return
  const pc = currentPc(ui)
  const tiles: Tile[] = []
  if (adding) tiles.push({ icon: 'add', label: tr('PC 추가'), tap: () => focusOn('pc-addr') })
  if (!host.singleBot()) tiles.push(tile.bots())
  tiles.push(tile.glasses(), tile.settings())
  infoTop($('pcinfo'), mini('pcs', pc?.state ?? '', true), pc?.name ?? tr('PC'), pc ? pcCardState(pc) : '', tiles)
  const list = $('pclist')
  const danger = $('pcdanger')
  list.replaceChildren()
  danger.replaceChildren()
  for (const p of ui.pcs ?? []) {
    const here = p.key === ui.pc
    list.append(lrow(here ? 'here' : '', mini('pcs', p.state, here), p.name, { sub: [pcCardState(p), pcCardLine(p), p.note && p.bots.length ? p.note : ''] }, () => void told(host.openPc(p.key))))
    const what = host.canRemovePc(p)
    if (!what) continue
    const key = `pc/${p.key}`
    danger.append(lrow(`danger${armed === key ? ' armed' : ''}`, svgIcon(ICON.close), armed === key ? tr('한 번 더: {0}', what) : what, { sub: [p.name], chev: false },
      () => second(key, () => void host.removePc(p).then(() => phoneNote(tr('{0} 을(를) 목록에서 뺐어요', p.name)), (err) => phoneNote(errText(err))))))
  }
  if (!list.childElementCount) list.append(el('div', 'empty', tr('불러오는 중…')))
  if (danger.childElementCount) danger.prepend(el('hr', 'sep'))
}

/**
 * A bot as a chat room: its avatar and name, its last words on one line, when, and a badge while it works or waits.
 * (GET /bots already has the last line and the time.)
 */
function roomRow(b: Ui['bots'][number], here: boolean): HTMLButtonElement {
  const r = button(`room${here ? ' here' : ''}`, '', () => void openBot(b.id))
  const t = el('span', 'rt')
  const top = el('span', 'r1')
  top.append(el('b', '', b.name))
  if (b.updatedAt) top.append(el('time', '', whenOf(b.updatedAt)))
  const line = el('span', 'r2')
  line.append(el('span', 'pv', b.last || (b.group ? botCardState(b) : b.purpose) || tr('아직 말이 없어요')))
  if (b.state === 'answer') line.append(el('span', 'badge warn', b.asks && b.asks > 1 ? tr('답변 필요 {0}', b.asks) : tr('답변 필요')))
  else if (b.state === 'working') line.append(el('span', 'badge', b.live ? tr('작업 중 {0}', b.live) : tr('작업 중')))
  t.append(top, line)
  r.append(mini(b.group ? 'sessions' : initial(b.name), '', here), t)
  if (here) r.setAttribute('aria-current', 'true')
  return r
}

function paintBots(): void {
  const { ui } = host
  const pc = currentPc(ui)
  const own = ownPc(pc)
  const canMake = ui.canCreate !== false && own
  if (!changed('bots', [ui.bot.id, ui.bots, pc?.key, pc?.state, pc?.note, armed, botMenu, ui.canCreate, own, host.singleBot()])) return
  const word = { answer: tr('답변 필요'), working: tr('작업 중'), idle: tr('쉬는 중') } as const
  const state = (b: (typeof ui.bots)[number]) => (b.group ? botCardState(b) : `${word[b.state]}${b.live ? tr(' · 세션 {0}', b.live) : ''}`)
  const cur = ui.bots.find((b) => b.id === ui.bot.id)
  const tiles: Tile[] = []
  if (canMake) tiles.push({ icon: 'add', label: tr('새 봇'), tap: () => focusOn('botname') })
  if (!isGroup(ui)) tiles.push(tile.sessions())
  tiles.push(tile.settings(), tile.pcs())
  infoTop($('botinfo'), mini(initial(botName(ui)), cur ? (cur.group ? 'group' : cur.state) : '', true), botName(ui), [severalPcs(ui) ? pc?.name ?? '' : '', cur ? state(cur) : ''].filter(Boolean).join(' · '), tiles)
  const list = $('blist')
  list.replaceChildren()
  if (pc && pc.state !== 'on') list.append(el('div', 'empty', pc.note ?? pcCardState(pc)))
  for (const b of ui.bots) {
    const here = b.id === ui.bot.id
    // Groups (0.7.2) cannot be turned off or deleted: they are not bots.
    const fixed = b.default || b.group || b.remote || !own
    const r = roomRow(b, here)
    if (fixed) {
      list.append(r)
      continue
    }
    const more = button('icon', '⋯', () => {
      botMenu = botMenu === b.id ? '' : b.id
      armed = ''
      phonePaint()
    })
    more.setAttribute('aria-label', tr('{0}: 끄기, 삭제', b.name))
    more.setAttribute('aria-expanded', String(botMenu === b.id))
    const row = el('div', 'line')
    row.append(r, more)
    list.append(row)
    if (botMenu !== b.id) continue
    const under = el('div', 'under')
    const acts = el('div', 'acts')
    acts.append(
      button('kill small', armed === `off/${b.id}` ? tr('한 번 더 눌러 {0} 끄기', b.name) : tr('봇 끄기'), () => second(`off/${b.id}`, () => {
        botMenu = ''
        void told(host.botOff(b.id))
      })),
      button('kill small', tr('봇 삭제'), () => askDelete(b.id, b.name)),
    )
    under.append(acts)
    list.append(under)
  }
  $('newbot').hidden = !canMake
  $('botmake').textContent = armed === 'newbot' ? tr('한 번 더 눌러 만들기') : tr('+ 새 봇 만들기')
}

async function openBot(id: string, pc?: string): Promise<void> {
  const { ui } = host
  const was = ui.toast
  await host.openBot(id, pc).catch((err) => phoneNote(errText(err)))
  // Its PC is off: nothing was opened.
  if (ui.bot.id === id) phoneGo('chat')
  if (ui.toast && ui.toast !== was) phoneNote(ui.toast)
}

function makeBot(): void {
  const name = $<HTMLInputElement>('botname')
  const purpose = $<HTMLTextAreaElement>('botpurpose')
  if (!name.value.trim() || !purpose.value.trim()) return phoneNote(tr('봇 이름과 할 일을 모두 쓰세요'))
  second('newbot', () => {
    const make = $<HTMLButtonElement>('botmake')
    make.disabled = true
    phoneNote(tr('{0} 봇을 만드는 중…', name.value.trim()))
    const before = host.ui.bot.id
    void told(host.createBot(name.value.trim(), purpose.value.trim())).finally(() => {
      make.disabled = false
      if (host.ui.bot.id === before) return // not made: what was typed stays
      name.value = purpose.value = ''
      phoneGo('chat')
    })
  })
}

/** "봇 삭제": the warning (취소 focused), 삭제, then one more tap. Anything else cancels. */
function askDelete(id: string, name: string): void {
  del = { id, name }
  delArmed = false
  phonePaint()
  $('botdel').querySelector('button')?.focus()
}
function cancelDelete(): void {
  if (!del) return
  del = null
  phonePaint()
  phoneNote(tr('삭제를 취소했어요'))
}
function paintDelete(): void {
  if (!changed('del', [del, delArmed])) return
  const box = $('botdel')
  box.hidden = !del
  box.replaceChildren()
  if (!del) return
  const d = del
  const acts = el('div', 'wacts')
  acts.append(button('alt', tr('취소'), cancelDelete), button('kill', delArmed ? tr('한 번 더 누르면 삭제') : tr('삭제'), () => {
    if (!delArmed) {
      delArmed = true
      return phonePaint()
    }
    del = null
    phoneGo('bots')
    void told(host.deleteBot(d.id))
  }))
  box.append(el('b', '', tr('봇 삭제: {0}', d.name)), el('p', '', deleteWarning(d.name)), acts)
  if (delArmed) box.append(el('small', '', tr('다른 곳을 누르면 취소돼요')))
}

function paintSessions(): void {
  const { ui } = host
  const rows = homeItems(ui).filter((x) => !x.kind)
  const group = isGroup(ui)
  const past = group ? 0 : pastSessions(ui).length
  const bot = botName(ui)
  const note = ui.bots.find((b) => b.id === ui.bot.id)?.itemsNote
  if (!changed('sessions', [host.chatKey(), bot, rows.map((x) => [x.id, x.name, x.state, x.summary]), past, note, armed, group])) return
  const box = $('lv-sessions')
  box.replaceChildren()
  const acts = el('div', 'acts')
  if (!group) acts.append(button('', tr('+ 새 세션'), newSession))
  // The status is the notice under the top bar: this opens it and reads it now.
  acts.append(button('alt', tr('작업 현황 정리'), showNotice))
  box.append(acts)
  if (group) box.append(el('div', 'empty', tr('{0}: 다른 곳에서 이 서버에 띄운 세션이에요.', bot)))
  const list = el('div', 'rows')
  for (const r of rows) list.append(lrow('', mini('sessions', r.state === 'done' ? '' : r.state), r.name, { sub: [tr(r.state === 'answer' ? '답변 필요' : r.state === 'working' ? '작업 중' : '지난 세션'), r.summary] }, () => phoneGo('chat', r.main ? null : r.id)))
  box.append(list)
  if (!rows.length) box.append(el('div', 'empty', tr('아직 세션이 없어요.')))
  if (note) box.append(el('div', 'empty', note))
  if (past) box.append(button('kill wide', armed === 'closeall' ? tr('한 번 더 눌러 {0}개 닫기', past) : tr('지난 세션 모두 닫기 ({0})', past), () => second('closeall', () => void closePast())))
}

async function closePast(): Promise<void> {
  try {
    const r = await host.client().closePast()
    phoneNote(tr('지난 세션 {0}개 닫았어요{1}', r.closed, r.warnings.length ? tr(' (경고: {0})', r.warnings.join('; ')) : ''))
  } catch (err) {
    phoneNote(tr('닫기 실패: {0}', errText(err)))
  }
  await host.refreshSessions()
}

function newSession(): void {
  phoneGo('chat')
  mode = 'new'
  phonePaint()
  $('prompt').focus()
}

// ── The conversation ────────────────────────────────────────────────────────────────────────
interface Drawn { node: HTMLElement; sig: string }
const drawn = new Map<string, Drawn>()
let drawnFor = ''

function paintChat(s?: Session): void {
  const { ui } = host
  paintStrip(s)
  const group = !s && isGroup(ui)
  const log = chatLog()
  let items: Item[]
  if (s) items = sessionItems(s)
  else if (group) items = groupItems()
  else {
    const turns = log.turns.slice(-log.shown)
    const only = log.turns.length ? null : turnOf(ui)
    // A question of the glasses' button test belongs to its own card there.
    items = itemsOf(only ? [only] : turns, log.pending, { approval: ui.approval, active: ui.active, lastTool: ui.lastTool })
    if (!items.length) items = [log.listed || !ui.connected
      ? { key: 'hello', k: 'note', text: tr('{0} 에게 말을 걸어 보세요. 필요하면 {1} 가 세션을 띄워요.', botName(ui), botName(ui)) }
      : { key: 'loading', k: 'loading' }]
  }
  paintItems(items, s || group ? 0 : log.more)
  paintComposer(s)
  paintMic()
}

/** 헤이 신코 by tapping: hidden without the wake word; disabled (and saying why) while it is off or not connected. */
export function paintMic(): void {
  if (!host) return
  const state = host.mic()
  const connected = host.ui.connected
  if (!changed('mic', [state, connected])) return
  const b = $<HTMLButtonElement>('mic')
  b.hidden = !state
  if (!state) return
  const off = state === 'off'
  b.disabled = off || (!connected && state !== 'listening')
  b.setAttribute('aria-pressed', String(state === 'listening'))
  b.setAttribute('aria-label', off ? tr('설정에서 헤이 신코를 켜면 쓸 수 있어요') : state === 'listening' ? tr('듣는 중 · 누르면 취소') : tr('헤이 신코: 말로 입력'))
  b.title = b.getAttribute('aria-label')!
}

/** A session: its latest words, what I sent it from here, and its question's options. */
function sessionItems(s: Session): Item[] {
  const log = sessionLog(s.id)
  log.update(s.text || s.summary)
  const items = log.items(s.state === 'working')
  return items.length ? items : [{ key: 'none', k: 'note', text: tr('(아직 내용이 없어요)') }]
}

/** 0.7.4: a bot elsewhere: what it is, and whether it can be reached from here (else why). */
function groupItems(): Item[] {
  const { ui } = host
  const c = ui.bots.find((b) => b.id === ui.bot.id)
  const blocked = groupBlocked(ui)
  return [
    ...(c?.purpose ? [{ key: 'g1', k: 'note' as const, text: c.purpose }] : []),
    ...(c?.last ? [{ key: 'g2', k: 'bot' as const, text: c.last }] : []),
    { key: 'g3', k: 'note', text: blocked ? tr('말하기 불가: {0}', blocked) : tr('직접 말하면 그 봇에게 질문으로 가요') },
    ...chatLog().pending.map((p): Item => ({ key: `m/${p.id}`, k: 'me', text: p.text, pending: p })),
  ]
}

const atEnd = () => {
  const l = $('log')
  return l.scrollHeight - l.scrollTop - l.clientHeight < 48
}
function toEnd(): void {
  const l = $('log')
  l.scrollTop = l.scrollHeight
  $('jump').hidden = true
}

function paintItems(items: Item[], more: number): void {
  const box = $('items')
  const key = convoKey()
  const fresh = key !== drawnFor
  if (fresh) {
    drawnFor = key
    drawn.clear()
    box.replaceChildren()
  }
  const stick = fresh || atEnd()
  const want: HTMLElement[] = []
  const seen = new Set<string>()
  const put = (k: string, sig: string, make: () => HTMLElement) => {
    seen.add(k)
    let d = drawn.get(k)
    if (d?.sig !== sig) {
      const node = make()
      d?.node.replaceWith(node)
      drawn.set(k, (d = { node, sig }))
    }
    want.push(d!.node)
  }
  if (more) put('older', String(more), () => button('older alt small', tr('이전 대화 보기 ({0})', more), older))
  const bot = botName(host.ui)
  // Each sender's message starts with its avatar, name and time; a date line where the day changes.
  for (const row of groupsOf(items)) {
    const it = row.item
    if (row.day !== undefined) {
      const day = dayLabel(row.day)
      put(`day/${day}`, day, () => el('div', 'day', day))
    }
    const mark = it.k === 'ask' ? [armed.startsWith(`ask/${it.ask.id}/`) ? armed : '', asking] : it.k === 'me' ? it.pending?.state : ''
    put(it.key, JSON.stringify([it, mark, row.head, row.side === 'bot' ? bot : '']), () => rowNode(row, bot))
  }
  const s = openSession()
  const ask = s && sessionAsk(s)
  if (ask) put(ask.key, ask.sig, () => talkRow('bot', false, ask.make(), bot))
  for (const [k, d] of drawn) if (!seen.has(k)) (d.node.remove(), drawn.delete(k))
  want.forEach((n, i) => box.children[i] !== n && box.insertBefore(n, box.children[i] ?? null))
  if (stick) toEnd()
  else $('jump').hidden = atEnd()
}

function older(): void {
  const l = $('log')
  const below = l.scrollHeight - l.scrollTop
  chatLog().shown += PAGE
  phonePaint()
  l.scrollTop = l.scrollHeight - below
  void loadChat()
}

/** A reply's text as elements. Only text nodes: nothing the bot wrote is ever read as HTML. */
export function mdNode(text: string): HTMLElement {
  const box = el('div', 'md')
  const spans = (into: HTMLElement, list: Span[]) => {
    for (const t of list) into.append(t.code ? el('code', '', t.text) : t.b ? el('b', '', t.text) : document.createTextNode(t.text))
    return into
  }
  for (const x of blocksOf(text) as Block[]) {
    if (x.code) box.append(codeNode(x.lang, x.text))
    else if (x.list) {
      const l = el(x.list)
      if (x.list === 'ol' && x.start !== 1) l.setAttribute('start', String(x.start))
      for (const item of x.items) l.append(spans(el('li'), item))
      box.append(l)
    } else box.append(spans(el('p', x.head ? 'h' : ''), x.spans))
  }
  return box
}

/** A code block: its language and a copy button above it. */
function codeNode(lang: string, text: string): HTMLElement {
  const box = el('div', 'code')
  const head = el('div', 'ch')
  const pre = el('pre', '', text)
  const copy = button('', tr('복사'), () => {
    const done = () => phoneNote(tr('복사했어요'), 2500)
    const fail = () => {
      // No clipboard in this WebView: the text is selected to copy by hand.
      const r = document.createRange()
      r.selectNodeContents(pre)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(r)
      phoneNote(tr('복사하지 못했어요. 선택된 글을 길게 눌러 복사하세요.'))
    }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fail)
    else fail()
  })
  copy.setAttribute('aria-label', tr('코드 복사'))
  head.append(el('span', '', lang || tr('코드')), copy)
  pre.translate = false
  box.append(head, pre)
  return box
}

/** A message row: the avatar column, then (where a sender starts) the name and time over what was said. */
function talkRow(side: 'me' | 'bot', head: boolean, body: HTMLElement, bot: string, it?: Item): HTMLElement {
  const p = it?.k === 'me' ? it.pending : undefined
  const m = el('div', `m ${side}${head ? ' head' : ''}${p ? ` ${p.state}` : ''}`)
  const mb = el('div', 'mb')
  if (head) {
    const av = el('span', 'av')
    if (side === 'me') av.append(svgIcon(ICON.person))
    else av.textContent = initial(bot)
    av.setAttribute('aria-hidden', 'true')
    const h = el('div', 'mh')
    h.append(el('b', '', side === 'me' ? tr('나') : bot))
    const at = it?.k === 'me' || it?.k === 'bot' ? it.at : undefined
    if (at) {
      const t = el('time', '', clockOf(at))
      t.dateTime = new Date(at).toISOString()
      h.append(t)
    } else if (p?.state === 'sending') h.append(el('span', '', tr('보내는 중…')))
    m.append(av)
    mb.append(h)
  }
  mb.append(body)
  m.append(mb)
  return m
}

function rowNode(r: Row, bot: string): HTMLElement {
  const body = itemNode(r.item, r.head)
  return r.side === 'page' ? body : talkRow(r.side, r.head, body, bot, r.item)
}

/** What changed and the tests, as a box under the reply (like a file in a messenger). */
function factsNode(it: Extract<Item, { k: 'bot' }>): HTMLElement | null {
  if (!it.files?.length && !it.tests) return null
  const box = el('div', 'facts')
  const line = (icon: IconName, title: string, sub: string) => {
    const r = el('div', 'fact')
    const t = el('div')
    t.append(el('b', '', title))
    if (sub) t.append(el('small', '', sub))
    r.append(svgIcon(ICON[icon]), t)
    box.append(r)
  }
  if (it.files?.length) line('file', tr('바뀐 파일 {0}개', it.files.length), it.files.map((f) => f.split('/').pop()).join(', '))
  if (it.tests) line('check', tr('테스트 {0} 통과{1}', it.tests.passed, ''), it.tests.failed ? tr('실패 {0}개', it.tests.failed) : tr('실패 없음'))
  return box
}

function itemNode(it: Item, head = false): HTMLElement {
  switch (it.k) {
    case 'me': {
      const b = el('div', 'text')
      b.append(el('p', '', it.text))
      const p = it.pending
      if (p?.state === 'sending' && !head) b.append(el('small', '', tr('보내는 중…')))
      if (p?.state === 'failed') {
        const why = el('div', 'why')
        why.append(el('span', '', tr('못 보냈어요: {0}', p.error ?? '')), button('small alt', tr('다시 쓰기'), () => {
          const log = session ? sessionLog(session) : chatLog()
          log.pending = log.pending.filter((x) => x !== p)
          const box = $<HTMLTextAreaElement>('prompt')
          box.value = box.value.trim() ? `${p.text}\n${box.value}` : p.text
          grow()
          phonePaint()
          box.focus()
        }))
        b.append(why)
      }
      return b
    }
    case 'bot': {
      const b = el('div', `bot${it.bad ? ' bad' : ''}${it.live ? ' live' : ''}`)
      b.append(mdNode(it.text))
      const f = factsNode(it)
      if (f) b.append(f)
      return b
    }
    case 'steps': {
      const d = el('details', 'steps')
      const ol = el('ol')
      ol.append(...it.list.map((x) => el('li', '', x)))
      const sum = el('summary')
      sum.append(svgIcon(ICON.steps), el('span', '', doneSteps(it.list.length)))
      d.append(sum, ol)
      return d
    }
    case 'work': {
      // Typing: three dots in a small bubble and a short quiet line; what it ran opens under it.
      const dots = el('span', 'dots')
      dots.append(el('i'), el('i'), el('i'))
      const line = el('span', '', it.text)
      line.setAttribute('role', 'status')
      if (!it.list?.length) {
        const w = el('div', 'work')
        w.append(dots, line)
        return w
      }
      const d = el('details', 'steps typing')
      const sum = el('summary')
      sum.append(dots, line)
      const ol = el('ol')
      ol.append(...it.list.map((x) => el('li', '', x)))
      d.append(sum, ol)
      return d
    }
    case 'note': {
      if (it.key !== 'hello') return el('div', 'note', it.text)
      // An empty conversation: the bot's avatar and name, big, and what to do.
      const h = el('div', 'hello')
      const av = el('span', 'av', initial(botName(host.ui)))
      av.setAttribute('aria-hidden', 'true')
      h.append(av, el('b', '', botName(host.ui)), el('span', '', it.text))
      return h
    }
    case 'error': return el('div', 'error', tr('오류: {0}', it.text))
    case 'loading': return el('div', 'note', tr('불러오는 중…'))
    case 'retry': {
      const b = button('older alt small', tr('다시 시도'), () => void post(it.prompt))
      return b
    }
    case 'ask': return askNode(it)
  }
}

/** An answer is on its way: its buttons wait. */
let asking = ''

function askNode(it: Extract<Item, { k: 'ask' }>): HTMLElement {
  const a = it.ask
  const box = el('div', it.open ? 'ask' : 'ask past')
  box.append(el('span', 'tag', it.open ? tr('답변 필요') : tr('지난 질문')), el('div', 'q', a.summary))
  if (a.command) box.append(el('code', '', `$ ${a.command}`))
  if (it.answer) box.append(el('div', 'a', tr('내 답: {0}', it.answer)))
  if (!it.open) return box
  choicesOf(a).forEach((c, i) => {
    const key = `ask/${a.id}/${i}`
    const on = armed === key
    const label = `${c.n ? `${c.n} ` : ''}${c.label}${c.rec ? tr(' (추천)') : ''}`
    const b = button(on ? 'armed' : c.rec ? 'rec' : c.arm ? 'risky' : '', on ? tr('한 번 더 눌러 확인: {0}', label) : label, () => {
      const go = () => {
        asking = a.id
        void told(host.answer(c.option, c.choice)).finally(() => {
          asking = ''
          phonePaint()
        })
      }
      if (c.arm) second(key, go)
      else (armed = '', go(), phonePaint())
    })
    b.disabled = asking === a.id
    box.append(b)
  })
  if (a.options?.length) box.append(el('div', 'more', tr('다른 답은 아래에 써서 보내세요.')))
  return box
}

/** The open question of a session (a worker's numbered options, an Orca Item's questions in order). */
function sessionAsk(s: Session): { key: string; sig: string; make: () => HTMLElement } | null {
  const { ui } = host
  const at: Ui = { ...ui, session: s, screen: 'session', connected: true, armed: false }
  const d = s.item ? itemQuestion(at) : undefined
  const step = s.item ? itemStep(at) : 0
  const plain = s.item ? { options: [] } : sessionChoices(s)
  if (!d && (!plain.options.length || !takesDirect(s))) return null
  return {
    key: 'session-ask',
    sig: JSON.stringify([s.id, step, d, plain, armed.startsWith('sask/') ? armed : '', asking]),
    make: () => {
      const box = el('div', 'ask')
      const n = s.item?.decisions.length ?? 0
      box.append(el('span', 'tag', `${tr('답변 필요')}${n > 1 ? ` ${step + 1}/${n}` : ''}`))
      if (d) box.append(el('div', 'q', d.question))
      for (const b of buttons(at)) {
        if (!b.n) continue
        const i = b.n - 1
        const key = `sask/${s.id}/${step}/${i}`
        const text = d ? d.options[i].label : `${b.n}. ${plain.options[i]}`
        const on = armed === key
        const x = button(on ? 'armed' : b.rec ? 'rec' : b.arm ? 'risky' : '', on ? tr('한 번 더 눌러 확인: {0}', choiceText(b)) : choiceText(b), () => {
          if (b.arm) second(key, () => void post(text, 'direct'))
          else void post(text, 'direct')
        })
        if (d?.options[i].detail) x.append(el('small', '', d.options[i].detail))
        x.disabled = asking === s.id
        box.append(x)
      }
      if (step) box.append(button('', tr('앞 질문으로'), () => {
        ui.picks = { id: s.id, list: ui.picks!.list.slice(0, -1) }
        armed = ''
        host.draw()
      }))
      return box
    },
  }
}

/** The bot, its sessions (what needs an answer first) and all of them: one tap away from each other. */
function paintStrip(s?: Session): void {
  const { ui } = host
  const rows = homeItems(ui).filter((x) => !x.kind && !x.main && !x.test)
  const live = rows.filter((x) => x.state !== 'done').slice(0, 12)
  if (s && !live.includes(s)) live.unshift(s)
  // Nothing runs beside the bot: no row (all sessions are in the sheet).
  $('strip').hidden = !s && !live.length
  if (!changed('strip', [host.chatKey(), botName(ui), live.map((x) => [x.id, x.name, x.state]), s?.id, sessionsLabel(ui), ui.approval?.id])) return
  const strip = $('strip')
  const left = strip.scrollLeft
  const chip = (cls: string, text: string, tap: () => void) => strip.append(button(cls, text, tap))
  strip.replaceChildren()
  chip(`${s ? '' : 'here'}${ui.approval ? ' answer' : ''}`, botName(ui), () => phoneGo('chat'))
  for (const x of live) chip(`${x.id === s?.id ? 'here' : ''}${x.state === 'answer' ? ' answer' : ''}`, `${S_ICON[x.state]} ${x.name}`, () => phoneGo('chat', x.id))
  chip('', tr('세션 전체'), () => phoneGo('sessions'))
  strip.scrollLeft = left
  strip.querySelector('.here')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────
function paintComposer(s?: Session): void {
  const { ui } = host
  const bot = botName(ui)
  const group = isGroup(ui)
  const direct = !!s && (!!s.item || takesDirect(s))
  if (s && mode !== 'direct' && mode !== 'tell') mode = 'direct'
  if (s && mode === 'direct' && !direct) mode = 'tell'
  const blocked = s
    ? direct ? null : group ? tr('이 세션에는 직접 보낼 수 없어요') : remoteBlocked(ui)
    : groupBlocked(ui) ?? remoteBlocked(ui)
  const running = ui.active || chatLog().turns.at(-1)?.status === 'running'
  const choices: Array<[typeof mode, string]> = s
    ? s.item || group || !direct ? [] : [['direct', tr('세션에 직접')], ['tell', tr('{0}에게 묻기', bot)]]
    : group ? [] : [['bot', tr('{0} 에게', bot)], ['new', tr('새 세션으로')]]
  const hint = s?.item ? (s.item.decisions.length ? tr('다른 답을 쓰세요') : tr('답을 쓰세요'))
    : s ? (mode === 'direct' ? tr('이 세션에 보낼 말') : tr('이 세션에 대해 {0} 에게 물을 말', bot))
    : mode === 'new' ? tr('새 세션에서 할 일') : ui.approval ? (ui.approval.options?.length ? tr('답을 쓰세요') : tr('쓰면 거부하고 전해요')) : running ? tr('하던 일에 덧붙일 말') : tr('메시지')
  if (!changed('composer', [choices, mode, blocked, hint, running, !!s, ui.connected, armed === 'stop'])) return
  $('modes').hidden = !choices.length || !!blocked
  $('modes').replaceChildren(...choices.map(([m, label]) => {
    const b = button(m === mode ? 'on' : '', label, () => {
      mode = m
      phonePaint()
      $('prompt').focus()
    })
    b.setAttribute('aria-pressed', String(m === mode))
    return b
  }))
  $('blocked').hidden = !blocked
  $('blocked').textContent = blocked ?? ''
  $('box').hidden = !!blocked
  $('crow').hidden = !!blocked
  $<HTMLTextAreaElement>('prompt').placeholder = hint
  $<HTMLButtonElement>('send').disabled = !ui.connected
  const stop = $('stop')
  stop.hidden = !!s || group || !running || !ui.connected
  const word = armed === 'stop' ? tr('한 번 더: 멈추기') : tr('멈추기')
  stop.classList.toggle('armed', armed === 'stop')
  stop.querySelector('span')!.textContent = word
  stop.setAttribute('aria-label', word)
  grow() // the hint and the stop button change how the lines break
}

/** The box grows with the text, up to six lines; send stands out once there is something to send. */
function grow(): void {
  const box = $<HTMLTextAreaElement>('prompt')
  box.style.height = 'auto'
  box.style.height = `${Math.max(44, Math.min(160, box.scrollHeight))}px`
  $('send').classList.toggle('empty', !box.value.trim())
}

function submit(): void {
  const box = $<HTMLTextAreaElement>('prompt')
  const text = box.value.trim()
  if (!text || !host.ui.connected) return
  box.value = ''
  drafts.delete(convoKey())
  grow()
  void post(text, mode)
}

/** Sends from this page: my bubble at once, and what went wrong stays on it. */
async function post(text: string, as: typeof mode = 'bot'): Promise<void> {
  const s = openSession()
  const log = s && as !== 'tell' ? sessionLog(s.id) : chatLog()
  const p = log.send(text)
  armed = ''
  if (s) asking = s.id
  phonePaint()
  toEnd()
  const was = host.ui.toast
  try {
    await host.send(text, s, as === 'bot' ? 'glass' : as)
    log.settle(p)
    if (as === 'new') mode = 'bot'
    if (host.ui.toast && host.ui.toast !== was) phoneNote(host.ui.toast)
    // The bot answers about it in its own conversation; an answered item is gone.
    if (s && session === s.id && (as === 'tell' || (s.item && !openSession()))) phoneGo('chat')
  } catch (err) {
    log.settle(p, errText(err))
  } finally {
    asking = ''
  }
  phonePaint()
  toEnd()
  if (!s || as === 'tell') void loadChat()
}

// ── Earlier messages ────────────────────────────────────────────────────────────────────────
let loading = false
/** Reads the bot's turns and the texts that are shown (the newest first). */
export async function loadChat(): Promise<void> {
  const { ui } = host
  if (loading || !ui.connected || isGroup(ui)) return
  loading = true
  const key = host.chatKey()
  const log = chatLog()
  const client = host.client()
  const here = () => key === host.chatKey()
  try {
    const { turns } = await client.turns()
    if (!here()) return
    log.list(turns, host.following())
    phonePaint()
    for (;;) {
      const ids = log.missing().slice(0, 3)
      if (!ids.length) break
      await Promise.all(ids.map(async (id) => {
        try {
          const s = await client.summary(id)
          if (s.turnId === id) return log.summary(s)
        } catch (err) {
          if (!/unknown turn|404/.test(String(err))) throw err
        }
        // The bridge forgot this turn: nothing more to read.
        Object.assign(log.get(id) ?? {}, { loaded: true })
      }))
      if (!here()) return
      phonePaint()
    }
  } catch {
    // Offline or a bridge without it: what streamed in stays, the next poll tries again.
  } finally {
    loading = false
    if (!here()) void loadChat()
  }
}

/** Every 5 s: turns that began without this page (a notice, the web chat, the glasses). */
export function phoneTick(): void {
  if (!document.hidden && level === 'chat' && !session && view === 'chat') void loadChat()
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────
/** 테마 (the label in the row; the choice's full name in its list). */
const THEME_LABEL: Record<ThemeChoice, () => [string, string]> = {
  system: () => [tr('기본 (시스템)'), tr('기본 (시스템 설정 따름)')],
  light: () => [tr('밝게'), tr('밝게')],
  dark: () => [tr('검정'), tr('검정')],
}

/** The phone's own 테마, also without a PC: a row like 모델, its three choices open under it. Applied at once and kept. */
function paintTheme(): void {
  const current = themeChoice()
  const open = pickOpen === 'theme'
  if (!changed('theme', [current, open])) return
  const box = $('themebox')
  const r = lrow(open ? 'open' : '', svgIcon(ICON.theme), tr('테마'), { val: THEME_LABEL[current]()[0] }, () => {
    pickOpen = open ? '' : 'theme'
    phonePaint()
  })
  r.setAttribute('aria-expanded', String(open))
  box.replaceChildren(r)
  if (!open) return
  const wrap = el('div', 'pick')
  const list = el('div')
  list.append(...THEMES.map((c) => {
    const name = THEME_LABEL[c]()[1]
    const b = button(c === current ? '' : 'alt', c === current ? tr('{0} (지금)', name) : name, () => pickTheme(c))
    b.setAttribute('aria-pressed', String(c === current))
    return b
  }))
  wrap.append(list)
  box.append(wrap)
}

/** Tapped here: the Even app's storage read at start no longer changes it. */
let themePicked = false
function pickTheme(c: ThemeChoice): void {
  themePicked = true
  pickOpen = ''
  setTheme(c)
  void host.save(THEME_KEY, c)
  phonePaint()
}

async function readSettings(): Promise<void> {
  const { ui } = host
  const s = openSession()
  void readPcLimits()
  try {
    if (s?.settings) ui.sessionSettings = { ...(await host.client().sessionSettings(s.id)), id: s.id }
    else if (!s && !isGroup(ui) && !ui.bot.remote) {
      const at = host.chatKey()
      const st = await host.client().agentSettings()
      if (at === host.chatKey()) ui.settings = st
    } else if (onOtherPc(ui) && (s ? !s.main : !isGroup(ui))) {
      // 1.0.7: on another PC: what is left of that PC's own account, as the glasses show it.
      const bot = ui.bot.id
      const r = await host.client().limit(s?.id).catch(() => null)
      if (r && bot === ui.bot.id) ui.remoteLimits = { ...ui.remoteLimits, [limitKey(bot, s?.id)]: r.usage ?? null }
    }
  } catch (err) {
    phoneNote(tr('모델 정보를 못 읽었어요: {0}', errText(err)))
  }
  phonePaint()
}

/** A PC whose limits another bridge gets (a paired PC, not a bridge's own): it may have a switch for them. */
const limitsPc = (p?: MergedPc): p is MergedPc => !!p && !ownPc(p) && p.up

/**
 * 1.0.8: the switch of the open PC's limits, from the hub that reaches it. An older hub: none, and nothing is said. A
 * read that fails or does not list this PC keeps the switch already shown (place.ts keptSwitch).
 */
async function readPcLimits(pc = currentPc(host.ui)): Promise<void> {
  const { ui } = host
  if (!limitsPc(pc)) return
  const sw = await host.pcLimits(pc).catch(() => undefined)
  ui.pcLimits = { ...ui.pcLimits, [pc.key]: keptSwitch(ui.pcLimits?.[pc.key], sw) }
  phonePaint()
}

/** A switch being turned: its PC's key and where the owner put it (shown, greyed, until the hub answers). */
let limitsBusy: { key: string; on: boolean } | undefined
async function setPcLimits(pc: MergedPc, on: boolean): Promise<void> {
  const { ui } = host
  limitsBusy = { key: pc.key, on }
  phonePaint()
  try {
    const sw = await host.setPcLimits(pc, on)
    ui.pcLimits = { ...ui.pcLimits, [pc.key]: sw }
    // Off: what was read of that PC's limits goes from the headers and 설정 now, not at the next read.
    if (!on) ui.remoteLimits = Object.fromEntries(Object.entries(ui.remoteLimits ?? {}).filter(([k]) => !k.startsWith(`${pc.id}.`) && !k.startsWith(`${pc.id}#`) && k !== pc.id))
    phoneNote(on ? tr('켰어요. 5분 안에 {0} 의 한도가 다시 보여요', pc.name) : tr('껐어요. {0} 의 한도는 이제 안 보여요', pc.name))
  } catch (err) {
    // The hub's own words in the phone's language. A timeout may come after the hub made the change: what it has now,
    // not what was shown before.
    phoneNote(tr('바꾸기 실패: {0}', tr(errText(err))))
    await readPcLimits(pc)
  }
  limitsBusy = undefined
  host.draw()
}

/** 이 PC 의 설정: the switch for its limits, for a paired PC whose hub has them (else the group is not there). */
function paintPcSet(): void {
  const { ui } = host
  const pc = currentPc(ui)
  const sw = limitsPc(pc) ? ui.pcLimits?.[pc.key] : undefined
  const busy = pc && limitsBusy?.key === pc.key ? limitsBusy : undefined
  if (!changed('pcset', [pc?.key, pc?.name, sw, busy, ui.connected])) return
  const box = $('pcset')
  box.hidden = !sw || !pc || !ui.connected
  if (box.hidden || !sw || !pc) return void box.replaceChildren()
  const row = el('label', 'switchrow')
  const words = el('span', 'lt')
  words.append(el('span', '', tr('한도 보내기')))
  const input = el('input', 'switch')
  input.type = 'checkbox'
  input.setAttribute('role', 'switch')
  input.id = 'pclimits-on'
  input.checked = busy ? busy.on : sw.on
  input.disabled = !!busy
  input.setAttribute('aria-describedby', 'pclimits-state')
  input.onchange = () => void setPcLimits(pc, input.checked)
  row.append(svgIcon(ICON.status), words, input)
  const state = el('p', 'state')
  state.id = 'pclimits-state'
  for (const line of limitsLines(sw)) state.append(el('span', '', line))
  box.replaceChildren(el('h3', 'group', tr('이 PC 의 설정')), row, state)
}

/**
 * The settings as an info page: where this is (PC › 봇 › 세션, each opening its list), the settings of the bot or session
 * whose conversation is open (모델, 노력), then its PC's (한도 보내기, for a paired PC), this phone's own (테마, 헤이 신코,
 * 안경 알림), the connection, and last what cannot be taken back.
 */
function paintSettings(s?: Session): void {
  const { ui } = host
  const group = isGroup(ui)
  const own = ownPc(currentPc(ui)) && !ui.bot.remote
  const name = s ? s.name : botName(ui)
  const st = s ? (ui.sessionSettings?.id === s.id ? ui.sessionSettings : undefined) : group || !own ? undefined : ui.settings
  // 1.0.7: a bot or session on another PC: its PC's own account (the glasses' 설정 says the same).
  const usage = usageLines(st ?? remoteUsage(ui, s && !s.main ? s.id : undefined))
  const live = s?.state !== 'done'
  const n = liveSessions(ui).filter((x) => x.canStop !== false).length
  const pc = currentPc(ui)
  const pcName = pc?.name ?? ''
  const botState = ui.bots.find((b) => b.id === ui.bot.id)?.state ?? ''
  paintTheme()
  paintPcSet()
  if (!changed('settings', [ui.connected, name, s?.id, s?.state, s?.canStop, st, usage, armed, offAsk, own, n, pickOpen, pcName, pc?.state, botState, botName(ui), severalPcs(ui), host.singleBot(), group])) return
  // Where this is: PC › 봇 › 세션.
  const path = placePath({ pc: pcName, severalPcs: severalPcs(ui), bot: botName(ui), singleBot: host.singleBot(), group, session: s?.name })
  const marks: Record<PlaceLevel, HTMLElement> = {
    pc: mini('pcs', pc?.state ?? ''),
    bot: mini(initial(botName(ui)), group ? 'group' : botState),
    session: mini('sessions', s && s.state !== 'done' ? s.state : ''),
  }
  const nav = el('nav', 'place')
  nav.setAttribute('aria-label', placeText(path))
  nav.append(el('h3', 'group', tr('지금 위치')))
  const list = el('ol')
  path.forEach((p, i) => {
    const li = el('li', `lv${p.quiet ? ' quiet' : ''}`)
    const words = el('span', 'lt')
    words.append(el('small', '', p.label), el('span', 'pv', p.value))
    const row = p.to ? button('', '', () => (p.to === 'sessions' ? phoneGo('sessions') : lists(p.to as 'pcs' | 'bots'))) : el('div')
    row.className = 'prow'
    row.append(marks[p.level], words)
    if (p.to) {
      const c = svgIcon('M9 6l6 6-6 6')
      c.setAttribute('class', 'chev')
      row.append(c)
      row.setAttribute('aria-label', tr('{0} {1}: {2} 열기', p.label, p.value, p.to === 'pcs' ? tr('PC 목록') : p.to === 'bots' ? tr('봇') : tr('세션 전체')))
    }
    if (i === path.length - 1 && !p.quiet) row.setAttribute('aria-current', 'location')
    li.append(row)
    list.append(li)
  })
  nav.append(list)
  $('setinfo').replaceChildren(nav)
  // 모델 and 노력 of the open session, or else of the bot: a row with the current one; tapped, its choices open under it.
  const box = $('chatset')
  box.hidden = !ui.connected || !!s?.item
  box.replaceChildren(el('h3', 'group', s ? tr('이 세션의 설정') : tr('이 봇의 설정')))
  const pick = async (change: { model?: string; effort?: string }) => {
    pickOpen = ''
    phoneNote(tr('바꾸는 중…'), 15_000)
    try {
      const c = host.client()
      const now = s ? (ui.sessionSettings = { ...(await c.setSessionSettings(s.id, change)), id: s.id }) : (ui.settings = await c.setAgentSettings(change))
      phoneNote(tr('바꿨어요: {0} (다음 답부터)', settingsText(now)))
    } catch (err) {
      phoneNote(tr('바꾸기 실패: {0}', errText(err)))
    }
    host.draw()
  }
  if (st) {
    if (st.busy) box.append(el('div', 'empty', st.busy))
    const row = (key: 'model' | 'effort', icon: IconName, label: string, values: Array<{ id: string; label: string }>, current: string | null) => {
      const open = pickOpen === key
      const r = lrow(open ? 'open' : '', svgIcon(ICON[icon]), label, { val: values.find((v) => v.id === current)?.label ?? current ?? '—' }, () => {
        pickOpen = open ? '' : key
        phonePaint()
      })
      r.setAttribute('aria-expanded', String(open))
      box.append(r)
      if (!open) return
      const wrap = el('div', 'pick')
      const list = el('div')
      list.append(...values.map((v) => {
        const b = button(v.id === current ? '' : 'alt', v.id === current ? tr('{0} (지금)', v.label) : v.label, () => void pick({ [key]: v.id }))
        b.setAttribute('aria-pressed', String(v.id === current))
        return b
      }))
      wrap.append(list)
      box.append(wrap)
    }
    row('model', 'model', tr('모델'), st.models, st.model)
    if (st.efforts.length) row('effort', 'effort', tr('노력'), st.efforts.map((e) => ({ id: e, label: e })), st.effort)
    else box.append(el('div', 'empty', tr('이 모델은 노력 단계가 없어요')))
    if (usage.length) box.append(el('div', 'usage', usage.join('\n')))
  } else if (s ? s.settings : own && !group) box.append(el('div', 'empty', tr('불러오는 중…')))
  else if (!s && !own) box.append(el('div', 'empty', tr('모델·노력과 끄기는 {0} 에서 해요.', currentPc(ui)?.name ?? tr('그 PC'))))
  if (!st && usage.length) box.append(el('div', 'usage', usage.join('\n')))
  // A session without its own model and effort: no heading over nothing.
  if (box.childElementCount < 2) box.hidden = true
  // What cannot be taken back: red rows at the bottom.
  const danger = $('dangerbox')
  danger.replaceChildren()
  if (ui.connected && !s?.item) {
    if (s && (!live || s.canStop)) {
      const word = live ? tr('끄기') : tr('닫기')
      const key = `kill/${s.id}`
      danger.append(lrow(`danger${armed === key ? ' armed' : ''}`, svgIcon(ICON[live ? 'power' : 'close']), armed === key ? tr('한 번 더 눌러 {0}', word) : tr('세션 {0}', word), { chev: false }, () => second(key, () => void closeSession(s))))
    }
    if (!s && own) {
      danger.append(lrow('danger', svgIcon(ICON.power), tr('봇 끄기'), { chev: false }, () => {
        offAsk = true
        phonePaint()
      }))
      if (!group && !ui.bot.default) danger.append(lrow('danger', svgIcon(ICON.trash), tr('봇 삭제'), { chev: false }, () => askDelete(ui.bot.id, botName(ui))))
    }
  }
  if (offAsk && !s && own) {
    // The "확인 필요" pattern: the question, what happens, 1 취소 (추천) / 2 봇 끄기.
    const ask = el('div', 'confirm')
    ask.append(el('b', '', tr('확인 필요: {0} 를 끌까요?', name)),
      el('div', '', group ? tr('이 서버에서 도는 세션 {0}개를 멈춰요. {1} 자체는 다른 컴퓨터에 있어 여기서 끌 수 없어요. 끝난 세션은 그대로예요.', n, name)
        : tr('지금 하던 답{0}를 멈춰요. 폴더·대화·끝난 세션은 그대로예요. {1}', n ? tr('과 작업 중인 세션 {0}개', n) : '', ui.bot.default ? tr('{0} 는 목록에 남고 다음 말에 다시 일해요.', name) : tr('목록에서 빠지고, 같은 이름으로 만들면 돌아와요.'))))
    const row = el('div', 'acts')
    row.append(button('', tr('1 취소 (추천)'), () => {
      offAsk = false
      phonePaint()
    }), button('kill', tr('2 봇 끄기'), () => {
      offAsk = false
      void told(host.botOff(ui.bot.id))
    }))
    ask.append(row)
    danger.append(ask)
  }
  danger.hidden = !danger.childElementCount
  if (danger.childElementCount) danger.prepend(el('hr', 'sep'))
}

async function closeSession(s: Session): Promise<void> {
  try {
    const r = await host.client().closeSession(s.id)
    phoneNote(`${s.name}: ${r.action === 'stopped' ? tr('껐어요') : tr('닫았어요')}${r.warning ? tr(' (Orca 정리 실패: {0})', r.warning) : ''}`)
    if (r.action !== 'stopped') phoneGo('sessions')
  } catch (err) {
    phoneNote(tr('닫기 실패: {0}', errText(err)))
  }
  await host.refreshSessions()
}

/** "연결된 기기": every paired device, 연결 끊기 on the second tap. */
export async function phoneDevices(reload = true, given?: DeviceInfo[]): Promise<void> {
  const box = $('devlist')
  if (given) devices = given
  else if (reload) {
    try {
      devices = (await host.client().devices()).devices
    } catch (err) {
      box.textContent = tr('기기 목록 실패: {0}', errText(err))
      return
    }
  }
  box.replaceChildren()
  for (const d of devices ?? []) {
    const row = el('div', d.self ? 'dev self' : 'dev')
    const t = el('div', 'dt')
    t.append(
      el('b', '', `${d.name}${d.self ? tr(' (이 기기)') : ''}`),
      el('small', '', tr('처음 {0} · 마지막 {1}{2}', shortTime(d.first), shortTime(d.last), d.legacy ? tr(' · 0.7.1 이전 기기들이 함께 쓰는 토큰') : '')),
      el('small', 'ua', d.ua || ' '),
    )
    const key = `dev/${d.id}`
    row.append(t, button('kill small', armed === key ? tr('한 번 더 눌러 끊기') : tr('연결 끊기'), () => {
      second(key, () => void told(host.revokeDevice(d)))
      void phoneDevices(false)
    }))
    box.append(row)
  }
}

// ── Wiring ──────────────────────────────────────────────────────────────────────────────────
/** The page is as tall as what the phone keyboard leaves, so the input stays above it. */
/**
 * The top layer and the composer float over the pages: their heights (--head, --comp) are the room the pages keep
 * free, so the newest message is never under the composer. At the end of the conversation it stays at the end.
 */
function layers(): void {
  const root = document.documentElement.style
  const watch = (id: string, name: string) => {
    const e = $(id)
    const set = () => {
      const stick = atEnd()
      root.setProperty(name, `${Math.ceil(e.getBoundingClientRect().height)}px`)
      if (stick) toEnd()
    }
    set()
    if (typeof ResizeObserver === 'function') new ResizeObserver(set).observe(e)
  }
  watch('chrome', '--head')
  watch('composer', '--comp')
}

function fit(): void {
  const vv = window.visualViewport
  if (!vv || vv.scale > 1.01) return
  const stick = atEnd()
  const root = document.documentElement.style
  root.setProperty('--height', `${Math.round(vv.height)}px`)
  root.setProperty('--top', `${Math.round(vv.offsetTop)}px`)
  if (stick) toEnd()
}

export function setupPhone(h: PhoneHost): void {
  host = h
  notices = new Notices({ load: (k) => host.load(k), save: (k, v) => host.save(k, v) })
  // 테마: index.html applied the page's copy before the first paint; the Even app's storage has the last word.
  setTheme(parseTheme(document.documentElement.dataset.themeChoice))
  void host.load(THEME_KEY).then((v) => {
    if (themePicked || parseTheme(v) === themeChoice()) return
    setTheme(parseTheme(v))
    phonePaint()
  }, () => {})
  void host.load('phone_view').then((v) => {
    if (v !== 'glasses') return
    view = 'glasses'
    phonePaint()
  })
  const label = (id: string, text: string) => $(id).setAttribute('aria-label', text)
  label('back', tr('뒤로'))
  label('menu', tr('메뉴'))
  label('send', tr('보내기'))
  label('v-glasses', tr('안경 화면 보기'))
  label('v-info', tr('더 보기'))
  label('notice', tr('작업 현황'))
  label('jump', tr('↓ 최신으로'))
  $('version').textContent = host.version
  $('back').onclick = goBack
  $('menu').onclick = () => (sheetOpen ? closeSheet() : openSheet())
  $('where').onclick = () => {
    if (settingsOpen || (setupOn && !peek)) return
    sheetOpen ? closeSheet() : openSheet()
  }
  $('scrim').onclick = closeSheet
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheetOpen) closeSheet()
    if (e.key === 'Escape' && moreOpen) closeMore(true)
  })
  $('v-glasses').onclick = () => setView(view === 'glasses' ? 'chat' : 'glasses')
  $('v-info').onclick = toggleMore
  $('pcsopen').onclick = () => {
    if (view === 'glasses') setView('chat')
    lists('pcs')
  }
  $('botmake').onclick = makeBot
  $('devload').onclick = () => void phoneDevices()
  $('send').onclick = submit
  $('mic').onclick = () => host.micTap()
  // The keyboard stays open after sending.
  $('send').addEventListener('pointerdown', (e) => e.preventDefault())
  $('stop').onclick = () => second('stop', () => void host.stop().then(() => phoneNote(tr('멈추는 중…')), (err) => phoneNote(errText(err))))
  const box = $<HTMLTextAreaElement>('prompt')
  box.oninput = () => {
    grow()
    saveDraft()
  }
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) (e.preventDefault(), submit())
  }
  $('jump').onclick = toEnd
  $('log').addEventListener('scroll', () => ($('jump').hidden = atEnd()), { passive: true })
  // Any tap outside the warning cancels it.
  document.addEventListener('click', (e) => {
    if (del && !$('botdel').contains(e.target as Node) && !$('botdel').hidden) cancelDelete()
    // The ⋯ menu goes away with any tap outside it.
    if (moreOpen && !$('more').contains(e.target as Node) && !$('v-info').contains(e.target as Node)) closeMore()
  }, true)
  window.visualViewport?.addEventListener('resize', fit)
  window.visualViewport?.addEventListener('scroll', fit)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    // Back in the app: the notice reads again (FRESH_MS keeps it from reading twice).
    noticeFor = ''
    phonePaint()
    phoneTick()
  })
  layers()
  fit()
  loadDraft()
  phonePaint()
}

/**
 * Screenshots (`?fixture=…&phone=…`): chat, sessions, bots, pcs, settings, glasses, session:<id>; botdel:<id> the warning;
 * sheet (the switcher open over the chat); setup (the first start).
 */
export function phoneShow(what: string): void {
  const [to, ...rest] = what.split(':')
  const id = rest.join(':')
  if (to === 'glasses') view = 'glasses'
  else if (to === 'settings') settingsOpen = true
  else if (to === 'sheet') (phoneGo('chat'), sheetOpen = true)
  else if (to === 'setup') phoneSetup(true)
  else if (to === 'session') phoneGo('chat', id)
  else if (to === 'botdel') (phoneGo('bots'), askDelete(id, host.ui.bots.find((b) => b.id === id)?.name ?? id))
  else phoneGo(to as PhoneLevel)
  phonePaint()
}
