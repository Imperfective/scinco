// The phone page (index.html): the conversation with the open bot or one session as a chat, or what the glasses show now;
// the lists to move between (PCs, bots, sessions), and the settings. What it shows comes from main.ts (the same `ui` the
// glasses are drawn from) and, for earlier messages, from the bridge's /turns and /summary.
//
// The open PC and bot are shared with the glasses (one `client`). Everything else is the phone's own: which list or
// session it shows, the view, what is typed. Looking around here never moves the glasses.

import type { BridgeClient } from './bridge-client'
import { ChatLog, PAGE, SessionLog, blocksOf, choicesOf, itemsOf, turnOf, type Item } from './chat.ts'
import { drawBoxes } from './draw.ts'
import { APP_NAME, t as tr } from './i18n.ts'
import type { MergedPc } from './pcs.ts'
import { ownPc } from './pcs.ts'
import {
  PC_ICON, botCardState, botName, buttons, choiceText, currentPc, deleteWarning, groupBlocked, homeItems, isGroup, itemQuestion, itemStep,
  liveSessions, pastSessions, pcCardLine, pcCardState, remoteBlocked, sessionChoices, sessionsLabel, settingsText, severalPcs, shortTime, takesDirect, usageLines,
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
  openBot(id: string): Promise<void>
  openPc(key: string): Promise<boolean>
  botOff(id: string): Promise<void>
  deleteBot(id: string): Promise<void>
  createBot(name: string, purpose: string): Promise<void>
  revokeDevice(d: DeviceInfo): Promise<void>
  /** What taking this PC off the list means ("이 폰에서 PC 빼기", "목록에서 지우기"), when it can be. */
  canRemovePc(p: MergedPc): string | undefined
  removePc(p: MergedPc): Promise<void>
  refreshSessions(): Promise<void>
  refreshBots(): Promise<void>
  refreshPcs(): Promise<void>
  retry(): void
  /** The setup card, to type another address or code. */
  repair(): void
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
/** 작업 현황 정리: its lines, null while it loads. */
let status: string[] | null | undefined
let devices: DeviceInfo[] | null = null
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
  armed = ''
  botMenu = ''
  offAsk = false
  status = undefined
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
  status = undefined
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

function goBack(): void {
  if (settingsOpen) return closeSettings()
  if (view === 'glasses') return setView('chat')
  if (level === 'chat' && session) return phoneGo('chat')
  if (level === 'sessions') return phoneGo('chat')
  if (level === 'chat' && !host.singleBot()) return lists('bots')
  return lists('pcs')
}
const canBack = () => settingsOpen || view === 'glasses' || (level === 'pcs' ? false : level !== 'bots' && !host.singleBot() || !!session || level === 'sessions' || host.isPublic || severalPcs(host.ui))

function lists(to: 'pcs' | 'bots'): void {
  phoneGo(to)
  void (to === 'pcs' ? host.refreshPcs() : host.refreshBots())
}

export function phoneSettings(open = true): void {
  settingsOpen = open
  armed = ''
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
  paintHeader(page, s)
  paintLink(page)
  paintDelete()
  if (page === 'settings') paintSettings(s)
  else if (page === 'glassview') paintGlasses()
  else if (page === 'lv-pcs') paintPcs()
  else if (page === 'lv-bots') paintBots()
  else if (page === 'lv-sessions') paintSessions()
  else if (page === 'lv-chat') paintChat(s)
}

function paintHeader(page: string, s?: Session): void {
  const { ui } = host
  const pc = currentPc(ui)?.name ?? ''
  const several = severalPcs(ui)
  const bot = botName(ui)
  let title = bot
  let sub = [several ? pc : '', isGroup(ui) || ui.bot.remote || !ui.settings ? '' : settingsText(ui.settings)].filter(Boolean).join(' · ')
  if (page === 'settings') [title, sub] = [tr('설정'), '']
  else if (page === 'setuppage') [title, sub] = [APP_NAME, '']
  else if (page === 'lv-pcs') [title, sub] = [tr('PC 목록'), '']
  else if (page === 'lv-bots') [title, sub] = [several ? pc : tr('봇'), several ? tr('봇') : '']
  else if (page === 'lv-sessions') [title, sub] = [tr('세션'), bot]
  else if (page === 'glassview') sub = tr('안경에 보이는 화면')
  else if (s) [title, sub] = [s.name, `${s.item ? tr('Orca 항목 #{0}', s.item.number) : tr(s.state === 'answer' ? '답변 필요' : s.state === 'working' ? '작업 중' : '지난 세션')} · ${bot}`]
  if (changed('header', [title, sub, page, view, canBack()])) {
    $('title').textContent = title
    $('sub').textContent = sub
    $('sub').hidden = !sub
    $('back').style.visibility = page !== 'setuppage' && canBack() ? '' : 'hidden'
    for (const v of ['chat', 'glasses'] as const) $(`v-${v}`).setAttribute('aria-selected', String(page === 'glassview' ? v === 'glasses' : v === 'chat'))
    $('gear').setAttribute('aria-pressed', String(page === 'settings'))
  }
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

// ── PCs, bots, sessions ─────────────────────────────────────────────────────────────────────
function card(here: boolean, name: string, state: string, lines: string[], tap: () => void): HTMLButtonElement {
  const c = button(here ? 'card here' : 'card', '', tap)
  const t = el('div', 't')
  t.append(el('b', '', name), el('small', '', state))
  c.append(t, ...lines.filter(Boolean).map((l) => el('div', 's', l)))
  return c
}

function paintPcs(): void {
  const { ui } = host
  if (!changed('pcs', [ui.pc, ui.pcs?.map((p) => [p.key, p.name, p.state, p.up, pcCardState(p), pcCardLine(p), p.note, p.bots.length]), armed])) return
  const list = $('pclist')
  list.replaceChildren()
  for (const p of ui.pcs ?? []) {
    list.append(card(p.key === ui.pc, `${PC_ICON[p.state]} ${p.name}`, pcCardState(p), [pcCardLine(p), p.note && p.bots.length ? p.note : ''], () => void told(host.openPc(p.key))))
    const what = host.canRemovePc(p)
    if (what) list.append(button('kill small', armed === `pc/${p.key}` ? tr('한 번 더: {0}', what) : what, () => second(`pc/${p.key}`, () => void host.removePc(p).then(() => phoneNote(tr('{0} 을(를) 목록에서 뺐어요', p.name)), (err) => phoneNote(errText(err))))))
  }
  if (!list.childElementCount) list.append(el('div', 'empty', tr('불러오는 중…')))
}

function paintBots(): void {
  const { ui } = host
  const pc = currentPc(ui)
  const own = ownPc(pc)
  if (!changed('bots', [ui.bot.id, ui.bots, pc?.key, pc?.state, pc?.note, armed, botMenu, ui.canCreate])) return
  const list = $('blist')
  list.replaceChildren()
  if (pc && pc.state !== 'on') list.append(el('div', 'empty', pc.note ?? pcCardState(pc)))
  const icon = { answer: '●', working: '●', idle: '○' } as const
  const word = { answer: tr('답변 필요'), working: tr('작업 중'), idle: tr('쉬는 중') } as const
  for (const b of ui.bots) {
    const c = card(b.id === ui.bot.id, `${b.group ? '◇' : icon[b.state]} ${b.name}`, b.group ? botCardState(b) : `${word[b.state]}${b.live ? tr(' · 세션 {0}', b.live) : ''}`,
      [b.purpose, b.last ? `› ${b.last}` : tr('아직 말이 없어요')], () => void openBot(b.id))
    // Groups (0.7.2) cannot be turned off or deleted: they are not bots.
    if (b.default || b.group || b.remote || !own) {
      list.append(c)
      continue
    }
    const more = button('icon', '⋯', () => {
      botMenu = botMenu === b.id ? '' : b.id
      armed = ''
      phonePaint()
    })
    more.setAttribute('aria-label', tr('{0}: 끄기, 삭제', b.name))
    const row = el('div', 'line')
    row.append(c, more)
    list.append(row)
    if (botMenu !== b.id) continue
    const acts = el('div', 'acts')
    acts.append(
      button('kill small', armed === `off/${b.id}` ? tr('한 번 더 눌러 {0} 끄기', b.name) : tr('봇 끄기'), () => second(`off/${b.id}`, () => {
        botMenu = ''
        void told(host.botOff(b.id))
      })),
      button('kill small', tr('봇 삭제'), () => askDelete(b.id, b.name)),
    )
    list.append(acts)
  }
  $('newbot').hidden = ui.canCreate === false || !own
  $('botmake').textContent = armed === 'newbot' ? tr('한 번 더 눌러 만들기') : tr('+ 새 봇 만들기')
}

async function openBot(id: string): Promise<void> {
  const { ui } = host
  const was = ui.toast
  await host.openBot(id).catch((err) => phoneNote(errText(err)))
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
  if (!changed('sessions', [host.chatKey(), bot, rows.map((x) => [x.id, x.name, x.state, x.summary]), past, note, armed, status, group])) return
  const box = $('lv-sessions')
  box.replaceChildren()
  const acts = el('div', 'acts')
  if (!group) acts.append(button('', tr('+ 새 세션'), newSession))
  acts.append(button('alt', tr('작업 현황 정리'), () => void readStatus()))
  box.append(acts)
  if (status !== undefined) {
    const b = el('section', 'box')
    b.append(el('h2', '', tr('{0} 작업 현황', bot)), el('div', 'status', status ? status.join('\n') : tr('정리하는 중…')))
    box.append(b)
  }
  if (group) box.append(el('div', 'empty', tr('{0}: 다른 곳에서 이 서버에 띄운 세션이에요.', bot)))
  for (const r of rows) box.append(card(false, `${S_ICON[r.state]} ${r.name}`, tr(r.state === 'answer' ? '답변 필요' : r.state === 'working' ? '작업 중' : '지난 세션'), [r.summary], () => phoneGo('chat', r.main ? null : r.id)))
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

async function readStatus(): Promise<void> {
  const at = host.chatKey()
  status = null
  phonePaint()
  const lines = await host.client().botStatus().then((r) => r.lines, (err) => [tr('정리하지 못했어요: {0}', errText(err))])
  if (at !== host.chatKey() || level !== 'sessions') return
  status = lines
  phonePaint()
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
  for (const it of items) {
    const mark = it.k === 'ask' ? [armed.startsWith(`ask/${it.ask.id}/`) ? armed : '', asking] : it.k === 'me' ? it.pending?.state : ''
    put(it.key, JSON.stringify([it, mark]), () => itemNode(it))
  }
  const s = openSession()
  const ask = s && sessionAsk(s)
  if (ask) put(ask.key, ask.sig, ask.make)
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

function bubble(cls: string, text: string): HTMLElement {
  const b = el('div', `b ${cls}`)
  for (const x of blocksOf(text)) {
    if (x.code) {
      b.append(el('pre', '', x.text))
      continue
    }
    const p = el('p', x.head ? 'h' : '')
    for (const t of x.spans) p.append(t.code ? el('code', '', t.text) : t.b ? el('b', '', t.text) : t.text)
    b.append(p)
  }
  return b
}

function itemNode(it: Item): HTMLElement {
  switch (it.k) {
    case 'me': {
      const b = el('div', `b me${it.pending ? ` ${it.pending.state}` : ''}`)
      b.append(el('p', '', it.text))
      if (it.at) b.append(el('time', '', shortTime(it.at)))
      const p = it.pending
      if (p?.state === 'sending') b.append(el('time', '', tr('보내는 중…')))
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
      const b = bubble(it.bad ? 'bot bad' : 'bot', it.text)
      if (it.facts) b.append(el('div', 'facts', it.facts))
      if (it.at) b.append(el('time', '', shortTime(it.at)))
      return b
    }
    case 'steps': {
      const d = el('details', 'steps')
      const ol = el('ol')
      ol.append(...it.list.map((x) => el('li', '', x)))
      d.append(el('summary', '', tr('한 일 {0}단계', it.list.length)), ol)
      return d
    }
    case 'work': {
      const w = el('div', 'work')
      w.append(el('i'), el('span', '', it.text))
      return w
    }
    case 'note': return el('div', 'note', it.text)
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
    const b = button(on ? 'armed' : c.rec ? 'rec' : '', on ? tr('한 번 더 눌러 확인: {0}', label) : label, () => {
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
        const x = button(on ? 'armed' : b.rec ? 'rec' : '', on ? tr('한 번 더 눌러 확인: {0}', choiceText(b)) : choiceText(b), () => {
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
  $<HTMLTextAreaElement>('prompt').placeholder = hint
  $<HTMLButtonElement>('send').disabled = !ui.connected
  const stop = $('stop')
  stop.hidden = !!s || group || !running || !ui.connected
  stop.textContent = armed === 'stop' ? tr('한 번 더: 멈추기') : tr('멈추기')
  grow() // the hint and the stop button change how the lines break
}

/** The box grows with the text, up to five lines. */
function grow(): void {
  const box = $<HTMLTextAreaElement>('prompt')
  box.style.height = 'auto'
  box.style.height = `${Math.max(44, Math.min(132, box.scrollHeight + 2))}px`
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
async function readSettings(): Promise<void> {
  const { ui } = host
  const s = openSession()
  try {
    if (s?.settings) ui.sessionSettings = { ...(await host.client().sessionSettings(s.id)), id: s.id }
    else if (!s && !isGroup(ui) && !ui.bot.remote) {
      const at = host.chatKey()
      const st = await host.client().agentSettings()
      if (at === host.chatKey()) ui.settings = st
    }
  } catch (err) {
    phoneNote(tr('모델 정보를 못 읽었어요: {0}', errText(err)))
  }
  phonePaint()
}

/** The first box of the settings: the bot or the session whose conversation is open. */
function paintSettings(s?: Session): void {
  const { ui } = host
  const group = isGroup(ui)
  const own = ownPc(currentPc(ui)) && !ui.bot.remote
  const name = s ? s.name : botName(ui)
  const st = s ? (ui.sessionSettings?.id === s.id ? ui.sessionSettings : undefined) : group || !own ? undefined : ui.settings
  const live = s?.state !== 'done'
  const n = liveSessions(ui).filter((x) => x.canStop !== false).length
  if (!changed('settings', [ui.connected, name, s?.id, s?.state, s?.canStop, st, usageLines(st), armed, offAsk, own, n])) return
  const box = $('chatset')
  box.hidden = !ui.connected || !!s?.item
  box.replaceChildren(el('h2', '', name))
  const usage = usageLines(st)
  if (usage.length) box.append(el('div', 'usage', usage.join('\n')))
  if (st) picks(box, st, async (change) => {
    phoneNote(tr('바꾸는 중…'), 15_000)
    try {
      const c = host.client()
      const now = s ? (ui.sessionSettings = { ...(await c.setSessionSettings(s.id, change)), id: s.id }) : (ui.settings = await c.setAgentSettings(change))
      phoneNote(tr('바꿨어요: {0} (다음 답부터)', settingsText(now)))
    } catch (err) {
      phoneNote(tr('바꾸기 실패: {0}', errText(err)))
    }
    host.draw()
  })
  else if (s ? s.settings : own && !group) box.append(el('div', 'empty', tr('불러오는 중…')))
  else if (!s && !own) box.append(el('div', 'empty', tr('모델·노력과 끄기는 {0} 에서 해요.', currentPc(ui)?.name ?? tr('그 PC'))))
  const acts = el('div', 'acts')
  if (s && (!live || s.canStop)) {
    const word = live ? tr('끄기') : tr('닫기')
    acts.append(button('kill', armed === `kill/${s.id}` ? tr('한 번 더 눌러 {0}', word) : tr('세션 {0}', word), () => second(`kill/${s.id}`, () => void closeSession(s))))
  }
  if (!s && own) {
    acts.append(button('kill', tr('봇 끄기'), () => {
      offAsk = true
      phonePaint()
    }))
    if (!group && !ui.bot.default) acts.append(button('kill', tr('봇 삭제'), () => askDelete(ui.bot.id, botName(ui))))
  }
  if (acts.childElementCount) box.append(acts)
  if (!offAsk || s) return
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
  box.append(ask)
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

/** The model / effort rows (the bot's or a session's): the current one is marked "(지금)". */
function picks(box: HTMLElement, st: AgentSettings, pick: (change: { model?: string; effort?: string }) => void): void {
  if (st.busy) box.append(el('div', 'empty', st.busy))
  const row = (label: string, values: Array<{ id: string; label: string }>, current: string | null, key: 'model' | 'effort') => {
    const wrap = el('div', 'pick')
    const list = el('div')
    list.append(...values.map((v) => button(v.id === current ? 'on' : 'alt', v.id === current ? tr('{0} (지금)', v.label) : v.label, () => pick({ [key]: v.id }))))
    wrap.append(el('span', '', label), list)
    box.append(wrap)
  }
  row(tr('모델'), st.models, st.model, 'model')
  if (st.efforts.length) row(tr('노력'), st.efforts.map((e) => ({ id: e, label: e })), st.effort, 'effort')
  else box.append(el('div', 'empty', tr('이 모델은 노력 단계가 없어요')))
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
  void host.load('phone_view').then((v) => {
    if (v !== 'glasses') return
    view = 'glasses'
    phonePaint()
  })
  const label = (id: string, text: string) => $(id).setAttribute('aria-label', text)
  label('back', tr('뒤로'))
  label('gear', tr('설정'))
  label('send', tr('보내기'))
  label('views', tr('보기'))
  $('version').textContent = host.version
  $('back').onclick = goBack
  $('where').onclick = () => {
    if (settingsOpen || (setupOn && !peek)) return
    if (view === 'glasses') return setView('chat')
    if (level === 'pcs') return phoneGo('chat')
    lists(level === 'bots' || host.singleBot() ? 'pcs' : 'bots')
  }
  $('gear').onclick = () => (settingsOpen ? closeSettings() : phoneSettings())
  $('v-chat').onclick = () => setView('chat')
  $('v-glasses').onclick = () => setView('glasses')
  $('pcsopen').onclick = () => {
    if (view === 'glasses') setView('chat')
    lists('pcs')
  }
  $('botmake').onclick = makeBot
  $('devload').onclick = () => void phoneDevices()
  $('send').onclick = submit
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
  }, true)
  window.visualViewport?.addEventListener('resize', fit)
  window.visualViewport?.addEventListener('scroll', fit)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    phonePaint()
    phoneTick()
  })
  fit()
  loadDraft()
  phonePaint()
}

/** Screenshots (`?fixture=…&phone=…`): chat, sessions, bots, pcs, settings, glasses, session:<id>; botdel:<id> the warning. */
export function phoneShow(what: string): void {
  const [to, ...rest] = what.split(':')
  const id = rest.join(':')
  if (to === 'glasses') view = 'glasses'
  else if (to === 'settings') settingsOpen = true
  else if (to === 'session') phoneGo('chat', id)
  else if (to === 'botdel') (phoneGo('bots'), askDelete(id, host.ui.bots.find((b) => b.id === id)?.name ?? id))
  else phoneGo(to as PhoneLevel)
  phonePaint()
}
