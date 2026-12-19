// Controller: bridge data + gestures + microphone -> Ui -> glasses (screens.ts draws the pages).
// The phone-side page (index.html) is drawn by phone.ts: the conversation, or what the glasses show, and the settings.
//
// Gestures (owner's mockup legend): swipe up = previous button, swipe down = next button,
// tap = select, double tap = back, long press = speak (voice reply) from anywhere.

import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { BridgeClient, CLIENT_HEADER, denyAndTell, type BridgeEvent, type DeviceState, type Settings } from './bridge-client'
import { Glasses, type Gesture } from './glasses'
import { backOf, ARMED_ACTIONS, NOT_HEARD, agentBot, pickSettings, type AgentSettings, askItems, readerLast, sessionOptions, currentEditor, folderName, botCardState, botItems, isGroup, limitKey, onOtherPc, botName, buttons, choiceText, deleteWarning, fullPages, groupBlocked, homeItems, liveSessions, pastSessions, relatedSession, render, sessionsLabel, settingsText, usageLines, shortTime, sortSessions, type BotCard, type Button, type DeviceInfo, type Intent, type Link, type ScreenId, type Session, type Ui } from './screens'
import { isLocal, pickBridgeUrl } from './settings'
import { META } from './view'
import { diag, startDiag } from './diag'
import { APP_NAME, EDITION, LANG, t as tr, translateDom } from './i18n.ts'
import { NOTIFY_KINDS, codeValue, parseCodes, parseKinds, syncCodes, type NotifyKind, type SeenItem } from './notify.ts'
import { RELAY, checkBridge, setupPublic, showSetup, wake, wakeAudio, wakeUi, wireAddPc } from './public.ts'
import { chatLog, loadChat, phoneBotChanged, phoneDevices, phoneGo, phoneNote, phoneNoticeMode, phoneGlasses, phonePaint, phoneSettings, phoneSetup, phoneShow, phoneTick, setupPhone } from './phone.ts'
import { mergePcs, ownPc, parseLinks, pcKey, pcNews, type LinkReport, type MergedPc, type PcLink } from './pcs.ts'
import { loadMemory, saveMemory } from './memory.ts'
import { micState } from './wake-control.ts'
import { itemAnswer, itemQuestion, itemStep, itemText, workItems } from './screens'
import { PC_ICON, currentPc, historyBot, historyPages, pcCardLine, pcCardState, remoteBlocked, severalPcs, takesDirect } from './screens'

const PUBLIC = EDITION === 'public'

declare const __APP_VERSION__: string
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'

const params = new URLSearchParams(location.search)
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

let sdk: EvenAppBridge
let glasses: Glasses
let client: BridgeClient
let following: string | null = null
let follower: AbortController | null = null
/** The owner's message that started the followed turn (ui.prompt later shows their answers). */
let turnPrompt: string | undefined
/** The followed turn is the button test: it belongs to its own card, not the Glass row. */
let testTurn: string | null = null

const GLASS: BotCard = { id: 'glass', name: 'Glass', purpose: '', default: true, state: 'idle', live: 0, last: '' }
/** The open bot's own row until the bridge lists it. */
const mainStub = (): Session => ({ id: 'main', name: botName(ui), state: 'done', summary: '', main: true })

// The bot list is the root (0.7.0); the app opens in the bot used last (Level 1).
const ui: Ui = {
  screen: 'result', connected: false, sessions: [], listFocus: 0, focus: 0, page: 0, armed: false, version: VERSION,
  reply: '', active: false, levels: [], heard: '', bots: [GLASS], bot: { id: 'glass', name: 'Glass', default: true }, botFocus: 0,
}
ui.session = mainStub()
ui.sessions = [mainStub()]

// The public edition keeps its settings under its own keys (never a private build's bridge or token).
const KEY = (key: string) => (EDITION === 'public' ? `pub_${key}` : key)
async function load(key: string): Promise<string> {
  return (await sdk.getLocalStorage(KEY(key)).catch(() => '')) || localStorage.getItem(KEY(key)) || ''
}
async function save(key: string, value: string): Promise<void> {
  localStorage.setItem(KEY(key), value)
  await sdk.setLocalStorage(KEY(key), value).catch(() => false)
}

let diagFlush = () => {}
let lastScreen = ''
let lastSessionsBytes = 0

let drawQueued = false
let drawing: Promise<void> = Promise.resolve()
function draw(): void {
  // Coalesce bursts (deltas, audio levels) into one BLE update, serialized behind the previous one.
  // Not requestAnimationFrame: the WebView is usually hidden (phone in pocket) and rAF stalls there.
  if (drawQueued) return
  drawQueued = true
  drawing = drawing.then(paint).catch((err) => {
    console.warn('[g2] paint failed', err)
    diag('paint-error', { err: errText(err) })
    diagFlush()
  })
}

async function paint(): Promise<void> {
  drawQueued = false
  // Whatever took the recording screen away (a tap, the phone, a lost connection) also ends the recording.
  if (wakeHere && ui.screen !== 'wakerec') {
    wakeHere = false
    void wake?.cancel()
  }
  if (!params.has('fixture')) {
    if (ui.screen === 'wakerec' && !wake?.view.rec) wakeEnded()
    ui.wake = wake?.view
  }
  const page = render(ui)
  const where = `${ui.link ?? ui.screen}${ui.session ? ':' + ui.session.id.slice(0, 24) : ''}`
  if (where !== lastScreen) {
    lastScreen = where
    diag('screen', { screen: where, cards: ui.sessions.map((s) => `${s.id.slice(0, 12)}=${s.state}`).join(','), approval: !!ui.approval, active: ui.active })
    diagFlush()
  }
  // The phone shows the page also when the glasses do not take it (not connected): then it says so.
  phonePaint({ boxes: page.boxes, mirror: page.mirror })
  try {
    await glasses.show(page.boxes)
  } catch (err) {
    phoneGlasses(false)
    throw err
  }
  phoneGlasses(true)
  reportSeen()
}

function toast(msg: string, ms = 2500): void {
  diag('toast', { msg: msg.slice(0, 80) })
  ui.toast = msg
  draw()
  setTimeout(() => {
    if (ui.toast === msg) {
      ui.toast = undefined
      draw()
    }
  }, ms)
}

const errText = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 60)

function mainSession(): Session {
  return ui.sessions.find((s) => s.main) ?? mainStub()
}

/** The Glass row from live state (faster than the bridge poll); other rows from the bridge. */
function mainRow(base: Session): Session {
  if (following && following === testTurn) return base
  if (ui.approval && !ui.approval.test) return { ...base, state: 'answer', summary: ui.approval.summary, updatedAt: Date.now() }
  if (ui.active) {
    const last = ui.reply.split('\n').map((l) => l.replace(META, '').trim()).filter(Boolean).at(-1)
    return { ...base, state: 'working', summary: ui.lastTool ?? last ?? base.summary, updatedAt: Date.now() }
  }
  return base
}

async function refreshSessions(): Promise<void> {
  const bot = ui.bot.id
  const r = await client.sessions().catch((err) => (diag('sessions-error', { err: errText(err) }), null))
  if (bot !== ui.bot.id) return // the owner opened another bot meanwhile
  if (r) {
    const bytes = JSON.stringify(r).length
    const sig = r.sessions.map((s) => `${s.id.slice(0, 12)}=${s.state}`).join(',')
    if (bytes !== lastSessionsBytes) diag('sessions', { bytes, n: r.sessions.length, cards: sig })
    lastSessionsBytes = bytes
  }
  if (!r) {
    // One failed poll may be a blip; a failed health check means the bridge is gone.
    if (ui.connected && !(await client.health().then(() => true, () => false))) lost()
    return
  }
  const asked = new Set(ui.sessions.filter((s) => s.state === 'answer').map((s) => s.id))
  // Glass asked something on its own (a notice question): attach to it so the buttons show.
  // The button test card attaches the same way.
  const mainAsks = r.sessions.some((s) => (s.main || s.test) && s.state === 'answer')
  // (Not gated on ui.active: a stale followed turn must not hide a new question; syncMain re-attaches.)
  if (mainAsks && !ui.approval) await syncMain().catch(() => {})
  const list = r.sessions.map((s) => (s.main ? mainRow(s) : s))
  const focused = homeItems(ui)[ui.listFocus]?.id
  // 0.8.2: the bot screen's numbered items move as sessions change: keep the cursor on the same one.
  const onButton = ['result', 'convo', 'asks'].includes(ui.screen) ? buttons(ui)[ui.focus]?.action : undefined
  ui.sessions = sortSessions(list.length || isGroup(ui) ? list : [mainRow(mainStub())])
  ui.listFocus = Math.max(0, homeItems(ui).findIndex((s) => s.id === focused))
  if (onButton) {
    const now = buttons(ui)
    const i = now.findIndex((b) => b.action === onButton)
    ui.focus = i >= 0 ? i : Math.min(ui.focus, Math.max(0, now.length - 1))
    if (ui.screen === 'asks' && !askItems(ui).length) ui.screen = 'result'
  }
  if (ui.session) {
    const now = ui.sessions.find((s) => s.id === ui.session!.id)
    if (now) ui.session = now
    else if (ui.screen === 'session' && !ui.session.main) {
      // Closed elsewhere (phone, /chat): back to the list.
      ui.armed = false
      if (ui.session.item) {
        // An Orca Item answered or changed elsewhere: what still needs the owner, if anything.
        toast(tr('처리됐거나 질문이 바뀐 항목이에요'))
        toAsks()
      } else {
        ui.screen = 'list'
        ui.session = undefined
      }
    }
  }
  // Another session just started waiting for the owner: banner it on the screen they are on.
  const other = ui.sessions.find((s) => !s.main && !s.test && s.state === 'answer' && !asked.has(s.id) && s.id !== ui.session?.id)
  if (other && ui.screen !== 'list') showBanner({ id: other.id, name: other.name, botName: botName(ui) })
  draw()
}

function showBanner(b: NonNullable<Ui['banner']>, ms = 8000): void {
  ui.banner = b
  diag('banner', { bot: b.bot ?? ui.bot.id, kind: b.kind ?? 'answer' })
  // Shown here: the glasses notification about the same thing is not needed any more.
  const link = b.pc ? b.pc.split(':')[0] : active
  sendSeen(link, [b.bot ? { bot: b.bot, session: '*', kind: b.kind === 'notice' ? 'report' : 'answer' } : { bot: ui.bot.id, session: b.id }])
  setTimeout(() => {
    if (ui.banner === b) {
      ui.banner = undefined
      draw()
    }
  }, ms)
}

// ── Bots (0.7.0) ─────────────────────────────────────────────────────────────────────────────
/** Last seen state of every bot: a bot that starts asking, or sends a notice, gets a banner. */
let botSeen: Map<string, { state: BotCard['state']; notice?: string }> | null = null
/** The bridge predates 0.7.0 (no /bots): one bot, no bot list. */
let singleBot = false

let noEditors = false

async function refreshBots(): Promise<void> {
  if (singleBot || !ownPc(currentPc(ui)) || currentPc(ui)?.up === false) return // another PC's bots come with the PC list
  const at = ui.pc
  const r = await client.bots().catch((err) => {
    if (/404|no route/.test(String(err))) singleBot = true
    return null
  })
  if (!r || at !== ui.pc) return
  void deviceState(r.device)
  ui.bots = r.bots.length ? r.bots : [GLASS]
  ui.canCreate = r.canCreate
  // Scinco Link: editors attached to the bridge (older bridges: none).
  ui.editors = noEditors ? [] : await client.editors().then((x) => x.editors, (err) => {
    if (/404|no route/.test(String(err))) noEditors = true
    return ui.editors ?? []
  })
  const focused = botItems(ui)[ui.botFocus]?.id
  ui.botFocus = Math.max(0, botItems(ui).findIndex((b) => b.id === focused))
  const cur = ui.bots.find((b) => b.id === ui.bot.id)
  if (cur && cur.name !== ui.bot.name) ui.bot = { id: cur.id, name: cur.name, default: cur.default, group: cur.group }
  // Another bot needs the owner, or said something on its own: banner it (with its name).
  const prev = botSeen
  botSeen = new Map(ui.bots.map((b) => [b.id, { state: b.state, notice: b.notice?.turnId }]))
  if (prev && ui.screen !== 'bots') {
    for (const b of ui.bots) {
      if (b.id === ui.bot.id) continue
      const was = prev.get(b.id)
      if (b.state === 'answer' && was?.state !== 'answer') showBanner({ id: b.id, name: b.name, bot: b.id, botName: b.name, kind: 'answer' })
      else if (b.notice && was && b.notice.turnId !== was.notice) showBanner({ id: b.id, name: b.name, bot: b.id, botName: b.name, kind: 'notice' })
    }
  }
  draw()
}

// ── PCs (0.8.9, docs/design/multi-pc.md) ──────────────────────────────────────────────────────
// `client` talks to the active link (the bridge of the PC that is open). links[0] is the bridge this
// phone was paired with first, kept under the old keys; the others are under `bridge_links`.
let links: PcLink[] = []
let active = 'main'
const reports = new Map<string, LinkReport>()
const others = new Map<string, BridgeClient>()
/** Bridges without GET /pcs (before 0.8.9). */
const oldLinks = new Set<string>()
let pcsAt = 0
let pcsBusy = false
let pcsSaved = ''

const activeLink = (): PcLink | undefined => links.find((l) => l.id === active)
const hereKey = (link = active) => `${link}:here`

async function loadLinks(): Promise<void> {
  links = [{ id: 'main', name: '', ...client.settings }, ...(PUBLIC ? parseLinks(await load('bridge_links')) : [])]
  try {
    for (const r of JSON.parse((await load('pcs_last')) || '[]') as LinkReport[]) {
      if (links.some((l) => l.id === r.link) && Array.isArray(r.cards)) reports.set(r.link, { ...r, up: false })
    }
  } catch {
    // no last known PCs
  }
}

/** Keeps the active link's url and token (a new token, a new address) where it belongs. */
async function saveActive(): Promise<void> {
  const l = activeLink()
  if (l) Object.assign(l, client.settings)
  if (active === 'main') {
    await save('bridge_url', client.settings.url)
    await save('bridge_token', client.settings.token)
  } else await saveLinks()
}

// ── Glasses notifications (notify.ts) ────────────────────────────────────────────────────────
let notifyAt = 0
let notifyBusy = false
let notifyKinds: NotifyKind[] = [...NOTIFY_KINDS]
const peerNames = () => links.map((l) => `${l.id}=${l.name}=${!!l.token}`).join('|')
let notifyPeers = ''

/** Keeps every PC's code where the Even app reads it. Once a minute, or at once after a change. */
async function syncNotify(force = false): Promise<void> {
  if (!PUBLIC || notifyBusy || (!force && peerNames() === notifyPeers && Date.now() - notifyAt < 60_000)) return
  notifyBusy = true
  notifyAt = Date.now()
  notifyPeers = peerNames()
  const kinds = notifyKinds.join()
  try {
    const st = await syncCodes({
      links: () => links, up: (id) => !!reports.get(id)?.up, relay: RELAY, lang: LANG, kinds: () => notifyKinds,
      bind: (id, body) => within(linkClient(id).notifyBind(body), 12_000),
    }, parseCodes(await load('notify_codes')))
    await save('notify_codes', JSON.stringify(st.codes))
    // The Even app reads its own storage, not the page's: compared there, so a failed write is tried again.
    for (const [key, value] of [['notify_lang', LANG], ['notify_code', codeValue(st.codes)]]) {
      if ((await sdk.getLocalStorage(KEY(key)).catch(() => '')) !== value) await save(key, value)
    }
    $('notify-msg').textContent = st.note === 'norelay' ? tr('이 PC 는 릴레이를 쓰지 않아 안경 알림을 보낼 수 없어요 (Even 앱은 정해진 주소 하나만 확인해요)')
      : st.note === 'old' ? tr('PC 의 Scinco 를 최신으로 올리면 안경 알림을 쓸 수 있어요')
      : st.note === 'none' ? tr('PC 에 연결되면 알림을 준비해요')
      : st.polled ? tr('알림 켜짐 · 마지막 확인 {0}', shortTime(st.polled)) : st.bound ? tr('알림 연결됨 · 첫 확인을 기다려요') : tr('알림 준비됨 · Even 앱에서 알림을 켜세요')
  } catch (err) {
    diag('notify-error', { err: errText(err) })
  } finally {
    notifyBusy = false
  }
  if (kinds !== notifyKinds.join()) void syncNotify(true) // changed meanwhile
}

async function wireNotify(): Promise<void> {
  notifyKinds = parseKinds(await load('notify_kinds'))
  $('notifybox').hidden = false
  for (const k of NOTIFY_KINDS) {
    const box = $<HTMLInputElement>(`notify-${k}`)
    box.checked = notifyKinds.includes(k)
    box.onchange = async () => {
      notifyKinds = NOTIFY_KINDS.filter((x) => $<HTMLInputElement>(`notify-${x}`).checked)
      await save('notify_kinds', notifyKinds.join() || 'none')
      await syncNotify(true)
    }
  }
}

let seenSent = ''
/** What is on the screen now needs no notification: told once per question / answer. */
function reportSeen(): void {
  if (!PUBLIC || !ui.connected || ui.link || oldNotify.has(active)) return
  const s = ui.session
  const bot = ui.bot.id
  const items: SeenItem[] = []
  let key = ''
  if (s && !s.main && !s.test && ['session', 'full'].includes(ui.screen) && s.state !== 'working') {
    items.push({ bot, session: s.id })
    key = `${s.id}|${s.state}|${s.summary}`
  } else if (['convo', 'result'].includes(ui.screen) && !isGroup(ui) && (ui.approval ? !ui.approval.test : !ui.active)) {
    items.push({ bot, session: 'main' })
    key = `${active}|${bot}|${ui.approval?.id ?? ''}|${ui.done?.prompt ?? ''}|${ui.done?.text.length ?? 0}`
  }
  if (['asks', 'list'].includes(ui.screen)) {
    for (const x of ui.sessions) if (x.state === 'answer' && !x.test) items.push({ bot, session: x.main ? 'main' : x.id, kind: 'answer' })
    key = items.map((x) => x.session).join()
  }
  if (!items.length || key === seenSent) return
  seenSent = key
  sendSeen(active, items)
}

/** Bridges without /notify. */
const oldNotify = new Set<string>()
function sendSeen(link: string, items: SeenItem[]): void {
  if (!PUBLIC || oldNotify.has(link) || !links.some((l) => l.id === link && l.token)) return
  linkClient(link).notifySeen(items).catch((err) => void (/404|409|no route|no notifications/.test(String(err)) && oldNotify.add(link)))
}

const saveLinks = () => save('bridge_links', JSON.stringify(links.slice(1)))

/** A client for a link that is not the open one; its token goes only to its own url. */
function linkClient(id: string): BridgeClient {
  if (id === active) return client
  const l = links.find((x) => x.id === id)!
  let c = others.get(id)
  if (!c) others.set(id, (c = new BridgeClient({ url: l.url, token: l.token })))
  c.settings = { url: l.url, token: l.token }
  c.onUnauthorized = () => {
    diag('link-unauthorized', { link: id })
    l.token = ''
    void (id === 'main' ? save('bridge_token', '') : saveLinks())
  }
  return c
}

const linkId = async (l: PcLink) => (l.id === 'main' ? (await load('bridge_id')) : l.id)
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))])

/** Asks one bridge for its PCs. Not the open one: first checks it is still the PC that was paired. */
async function askLink(l: PcLink): Promise<void> {
  const was = reports.get(l.id)
  const down = () => void (was && reports.set(l.id, { ...was, up: false }))
  if (!l.token) return down()
  try {
    if (PUBLIC && l.id !== active) {
      const bad = await within(checkBridge(l.url, await linkId(l)), 8000)
      if (bad) return down()
    }
    const c = linkClient(l.id)
    let cards
    if (!oldLinks.has(l.id)) {
      cards = await within(c.pcs(), 12_000).then((r) => r.pcs, (err) => {
        if (!/404|no route/.test(String(err))) throw err
        oldLinks.add(l.id)
      })
    }
    if (!cards) {
      const { bots, last } = await within(c.bots(), 12_000)
      cards = [{ id: 'here', name: l.name || new URL(l.url).hostname, kind: 'here' as const, state: 'on' as const, bots, lastBot: last, live: bots.reduce((n, b) => n + b.live, 0), asks: bots.reduce((n, b) => n + (b.asks ?? 0), 0) }]
    }
    reports.set(l.id, { link: l.id, up: true, at: Date.now(), cards })
    const name = cards[0]?.name ?? l.name
    if (name !== l.name) {
      l.name = name
      if (l.id !== 'main') await saveLinks()
    }
  } catch (err) {
    diag('pcs-error', { link: l.id, err: errText(err) })
    down()
  }
}

function mergeNow(): MergedPc[] {
  return mergePcs(links.flatMap((l) => reports.get(l.id) ?? []))
}

/** Every 15 s (5 s while the PC list or another PC is open). */
async function refreshPcs(force = false): Promise<void> {
  const often = ui.screen === 'pcs' || !ownPc(currentPc(ui))
  if (pcsBusy || (!force && Date.now() - pcsAt < (often ? 4000 : 14_000))) return
  pcsBusy = true
  pcsAt = Date.now()
  try {
    await Promise.all(links.map(askLink))
    const prev = ui.pcs
    const focused = prev?.[ui.pcFocus ?? 0]?.key
    const open = currentPc(ui)
    ui.pcs = mergeNow()
    // The PC that is open may have moved to its other link: the same name is the same PC.
    if (!currentPc(ui) && open && !ownPc(open)) {
      const same = ui.pcs.find((p) => pcKey(p.name) === pcKey(open.name) && p.link === active)
      if (same) ui.pc = same.key
    }
    ui.pcFocus = Math.max(0, ui.pcs.findIndex((p) => p.key === focused))
    const pc = currentPc(ui)
    if (pc && !ownPc(pc)) setBots(pc.bots)
    if (ui.screen !== 'pcs' && ui.screen !== 'bots') {
      for (const n of pcNews(prev, ui.pcs)) {
        // This PC's own bots are announced by refreshBots; the open bot needs no banner.
        if (n.pc.key === ui.pc && (ownPc(n.pc) || n.bot.id === ui.bot.id)) continue
        showBanner({ id: n.bot.id, name: n.bot.name, bot: n.bot.id, pc: n.pc.key, botName: `${n.bot.name} · ${n.pc.name}`, kind: n.kind })
      }
    }
    // Last known state for the next start without the bridge (tokens are not in it).
    const keep = JSON.stringify([...reports.values()].map((r) => ({ ...r, cards: r.cards.map((c) => ({ ...c, bots: c.bots.map((b) => ({ ...b, last: b.last?.slice(0, 80) ?? '' })) })) })))
    if (keep.replace(/"at":\d+/g, '') !== pcsSaved && keep.length < 60_000) {
      pcsSaved = keep.replace(/"at":\d+/g, '')
      await save('pcs_last', keep)
    }
  } finally {
    pcsBusy = false
  }
  void syncNotify()
  draw()
}

/** Replaces the listed bots and keeps the cursor on the same one. */
function setBots(bots: BotCard[]): void {
  const focused = botItems(ui)[ui.botFocus]?.id
  ui.bots = bots
  ui.botFocus = Math.max(0, botItems(ui).findIndex((b) => b.id === focused))
}

/** The PC list: the root when there is more than one PC. */
function toPcs(): void {
  ui.screen = 'pcs'
  ui.armed = false
  ui.banner = undefined
  ui.pcFocus = Math.max(0, (ui.pcs ?? []).findIndex((p) => p.key === ui.pc))
  draw()
  void refreshPcs(true)
}

/** Makes another paired bridge the one `client` talks to; false when it does not answer. */
async function useLink(id: string): Promise<boolean> {
  if (id === active) return true
  const l = links.find((x) => x.id === id)
  if (!l?.token) return false
  if (PUBLIC && (await within(checkBridge(l.url, await linkId(l)), 8000).catch(() => 'down'))) return false
  follower?.abort()
  following = null
  testTurn = null
  turnPrompt = undefined
  active = id
  client.settings = { url: l.url, token: l.token }
  client.bot = ''
  singleBot = false
  noEditors = false
  upgrading = false
  botSeen = null
  Object.assign(ui, { reply: '', done: undefined, approval: undefined, active: false, lastTool: undefined, prompt: undefined, settings: undefined, sessionSettings: undefined, remoteLimits: undefined, editors: undefined, armed: false, pc: hereKey(), host: l.url })
  diag('link', { link: id })
  return true
}

/** Opens a PC: its bots, the cursor on the one used there last (the owner picks; nothing is fixed). */
async function openPc(key: string): Promise<boolean> {
  const pc = ui.pcs?.find((p) => p.key === key)
  if (!pc) return false
  if (pc.up && pc.link !== active) {
    toast(tr('{0} 에 연결 중…', pc.name), 10_000)
    if (!(await useLink(pc.link))) {
      toast(tr('{0} 에 연결할 수 없어요', pc.name))
      void refreshPcs(true)
      return false
    }
    ui.screen = 'bots'
    await connect()
    if (!ui.connected) return false
    ui.toast = undefined
  }
  ui.pc = key
  if (!ownPc(pc) || !pc.up) ui.bots = pc.bots
  diag('pc', { kind: pc.kind, state: pc.state, bots: pc.bots.length })
  toBots(pc.lastBot ?? ui.bot.id)
  // The PC is shared: the phone shows its bots too.
  phoneGo('bots')
  return true
}

/** "PC 추가": one more bridge, or a new token / address for one that is there. */
async function addLink(pc: { url: string; token: string; id: string; addr: string }): Promise<string> {
  if (pc.id === (await load('bridge_id'))) return tr('이미 연결된 PC 예요')
  const was = links.find((l) => l.id === pc.id)
  if (was) Object.assign(was, pc)
  else links.push({ name: '', ...pc })
  await saveLinks()
  if (active === pc.id) client.settings = { url: pc.url, token: pc.token }
  await askLink(links.find((l) => l.id === pc.id)!)
  await refreshPcs(true)
  ui.pcs = mergeNow()
  draw()
  return tr('{0} 을(를) 추가했어요', links.find((l) => l.id === pc.id)?.name || 'PC')
}

/** Takes a directly registered PC off this phone, and this phone off that PC when it answers. */
async function removeLink(l: PcLink): Promise<void> {
  if (l.token) {
    const c = linkClient(l.id)
    const bad = PUBLIC ? await within(checkBridge(l.url, l.id), 5000).catch(() => 'down') : null
    if (!bad) await within(c.devices().then((r) => c.revokeDevice(r.self)), 8000).catch(() => {})
  }
  const here = active === l.id
  links = links.filter((x) => x.id !== l.id)
  reports.delete(l.id)
  others.delete(l.id)
  await saveLinks()
  if (here) {
    active = ''
    if (await useLink('main')) await connect()
    else {
      active = 'main'
      client.settings = { url: links[0].url, token: links[0].token }
      await connect()
    }
    toPcs()
  }
}

/** The open bridge is gone: another paired PC that answers takes over. */
async function tryOtherLink(): Promise<boolean> {
  for (const l of links) {
    if (l.id === active || !l.token) continue
    if (await useLink(l.id)) {
      if (!(await client.health().then(() => true, () => false))) continue
      diag('link-fallback', { link: l.id })
      return true
    }
  }
  return false
}

/** Opens a bot's conversation (Level 1): its turns, sessions and settings replace the last bot's. */
async function switchBot(id: string, opts: { follow?: { turnId: string; prompt: string }; picked?: boolean } = {}, pcKeyOf = ui.pc): Promise<void> {
  const elsewhere = pcKeyOf !== ui.pc
  if (elsewhere && !(await openPc(pcKeyOf!))) return
  const card = ui.bots.find((b) => b.id === id)
  // A bot of another PC the owner picked in PC·봇 바꾸기, gone since its card was read: that PC's bot list (openPc
  // shows it) and a word, not a chat named by its id. Following a bot's answer (deliver) opens it as before: the hub
  // has just named it, and the phone's card of that PC may be older than the bot.
  if (elsewhere && !card && opts.picked) return toast(tr('{0} 에 그 봇이 이제 없어요', currentPc(ui)?.name ?? ''), 5000)
  // Its bridge does not answer: there is nothing to open, only the saved history.
  const pc = currentPc(ui)
  if (pc && !pc.up) return toast(tr('{0} 은(는) 꺼져 있어요. 기록에서 지난 대화를 볼 수 있어요', pc.name), 5000)
  const changed = id !== ui.bot.id
  if (changed) {
    follower?.abort()
    following = null
    testTurn = null
    turnPrompt = undefined
    Object.assign(ui, { reply: '', done: undefined, approval: undefined, active: false, lastTool: undefined, prompt: undefined, settings: undefined, armed: false })
    ui.bot = { id, name: card?.name ?? id, default: card?.default, group: card?.group, remote: card?.remote }
    client.bot = id
    ui.sessions = card?.group ? [] : [mainStub()]
    ui.listFocus = 0
    phoneBotChanged()
  }
  if (ui.banner?.bot === id) ui.banner = undefined
  diag('bot', { bot: id, changed })
  if (!singleBot) void client.openBot(id).catch(() => {})
  // 0.7.4: a group (a bot elsewhere) opens on its bot screen too (reach line, the four buttons).
  if (card?.group) {
    ui.listFocus = 0
    toBot()
    await refreshSessions()
    return
  }
  if (opts.follow) follow(opts.follow.turnId, opts.follow.prompt)
  else if (changed) await syncMain().catch(() => {})
  toBot()
  await refreshSessions()
  void loadSettings()
}

let modelAt = 0
/** Once a minute: the models in use and what is left of their account (header, 설정, phone page). */
function refreshModel(): void {
  if (ui.screen === 'model' || Date.now() - modelAt < 60_000) return
  modelAt = Date.now()
  if (!isGroup(ui)) void loadSettings()
  if (ui.session && !ui.session.main && ['session', 'full', 'botset'].includes(ui.screen)) void loadSessionModel(ui.session)
}

/** The current bot's model (Level 1 header, phone settings line). */
async function loadSettings(): Promise<void> {
  if (onOtherPc(ui)) return isGroup(ui) ? undefined : loadRemoteLimit()
  const bot = ui.bot.id
  modelAt = Date.now()
  const st = await client.agentSettings().catch(() => null)
  // Not under an open model picker: its own change may be newer than this answer.
  if (st && bot === ui.bot.id && ui.screen !== 'model') {
    ui.settings = st
      draw()
  }
}

/** The bot list (root). The cursor lands on the bot that is open (or `focusId`). */
function toBots(focusId?: string): void {
  if (singleBot && !severalPcs(ui)) return void exitApp()
  ui.screen = 'bots'
  ui.armed = false
  ui.banner = undefined
  const want = focusId ?? ui.bot.id
  ui.botFocus = Math.max(0, botItems(ui).findIndex((b) => b.id === want))
  draw()
  void refreshBots()
  if (severalPcs(ui)) void refreshPcs()
}

/** "+ 새 봇" after the purpose was heard: the bridge makes it, and the app opens it. */
async function createBot(name: string, purpose: string, on: { agent?: string; folder?: string } = {}): Promise<void> {
  toast(tr('{0} 봇을 만드는 중…', name), 15000)
  try {
    const r = await client.createBot(name, purpose, on)
    diag('bot-new', { bot: r.bot.id })
    ui.newBot = undefined
    await refreshBots()
    if (!ui.bots.some((b) => b.id === r.bot.id)) ui.bots = [...ui.bots, { id: r.bot.id, name: r.bot.name, purpose: r.bot.purpose, state: 'working', live: 0, last: '' }]
    toast(tr('{0} 봇을 만들었어요', r.bot.name))
    await switchBot(r.bot.id, r.turnId ? { follow: { turnId: r.turnId, prompt: tr('새 봇: {0} · {1}', r.bot.name, r.bot.purpose) } } : {})
  } catch (err) {
    toast(tr('봇 만들기 실패: {0}', errText(err)), 6000)
    toBots()
  }
}

/** "봇 삭제" (0.7.1, after the warning and a second tap): gone for good; back to the bot list. */
async function deleteBot(id: string): Promise<void> {
  const card = ui.bots.find((b) => b.id === id)
  const name = card?.name ?? id
  toast(tr('{0} 봇을 삭제하는 중…', name), 15000)
  try {
    const r = await client.deleteBot(id)
    diag('bot-delete', { bot: id, stopped: r.stopped, warn: r.warnings.join('; ').slice(0, 80) })
    toast(tr('{0} 봇을 삭제했어요{1}{2}', name, r.stopped ? tr(' · 세션 {0}개 끔', r.stopped) : '', r.warnings.length ? tr(' (일부 정리 실패)') : ''), 5000)
    phoneNote(tr('{0} 봇을 삭제했어요{1}', name, r.warnings.length ? tr(' · 경고: {0}', r.warnings.join('; ')) : ''))
    ui.bots = ui.bots.filter((b) => b.id !== id)
    const def = ui.bots.find((b) => b.default) ?? GLASS
    if (ui.bot.id === id) await switchBot(def.id)
    toBots(def.id)
  } catch (err) {
    toast(tr('봇 삭제 실패: {0}', errText(err)), 5000)
    toBot()
  }
}

/** Leaves the "봇 삭제" warning without deleting. */
function cancelDelete(): void {
  toast(tr('삭제를 취소했어요'))
  act('botset')
}

/** "연결된 기기" on the glasses (from the bot list). */
async function openDevices(): Promise<void> {
  ui.screen = 'devices'
  ui.focus = 0
  ui.armed = false
  ui.devices = null
  draw()
  try {
    ui.devices = (await client.devices()).devices
  } catch (err) {
    ui.devices = []
    toast(tr('기기 목록 실패: {0}', errText(err)))
  }
  draw()
}

/** "연결 끊기" (second tap). Cutting off this device locks it at once. */
async function revokeDevice(d: DeviceInfo): Promise<void> {
  try {
    await client.revokeDevice(d.id)
    diag('device-revoke', { id: d.id, self: d.self })
    if (d.self) return void unauthorized()
    toast(tr('{0} 연결을 끊었어요', d.name))
  } catch (err) {
    toast(tr('끊기 실패: {0}', errText(err)))
  }
  if (ui.screen === 'devices') await openDevices()
  void phoneDevices()
}

/** The bridge refused our token: it was cut off (or is wrong). Forget it and ask for a code. */
async function unauthorized(): Promise<void> {
  if (!client.settings.token) return
  diag('unauthorized', { link: active })
  client.settings = { ...client.settings, token: '' }
  if (active !== 'main') {
    // A directly registered PC cut this phone off: back to the first one; add it again with a code.
    const name = activeLink()?.name || 'PC'
    await saveActive()
    if (!(await useLink('main'))) {
      active = 'main'
      client.settings = { url: links[0].url, token: links[0].token }
      ui.pc = hereKey()
    }
    await connect()
    return toast(tr('{0} 이(가) 이 폰의 연결을 끊었어요. 새 코드로 다시 추가하세요', name), 6000)
  }
  $<HTMLInputElement>('token').value = ''
  await saveActive()
  follower?.abort()
  following = null
  if (!PUBLIC) phoneSettings()
  $('pair-msg').textContent = tr('이 기기의 연결이 끊겼어요. 새 연결 코드로 다시 연결하세요.')
  if (PUBLIC) showSetup(true, tr('이 기기의 연결이 끊겼어요. 새 연결 코드로 다시 연결하세요.'))
  setLink('pair', { error: undefined })
}

/**
 * 0.7.1 device bookkeeping from GET /bots: a device still on the shared (pre-0.7.1) token swaps it
 * for its own once (nothing to pair again), and a newly paired device is announced.
 */
let upgrading = false
async function deviceState(d?: DeviceState): Promise<void> {
  if (!d) return
  if (d.legacy && !upgrading) {
    upgrading = true
    try {
      const r = await client.upgrade()
      client.settings = { ...client.settings, token: r.token }
      $<HTMLInputElement>('token').value = r.token
      await saveActive()
      diag('device-upgrade', { id: r.id })
    } catch (err) {
      diag('device-upgrade-error', { err: errText(err) })
      upgrading = false // try again on the next poll
    }
  }
  const n = d.newest
  if (!n) return
  const seen = await load('glass_seen_device')
  if (seen !== n.id) await save('glass_seen_device', n.id)
  if (seen && seen !== n.id && n.id !== d.self) {
    toast(tr('새 기기가 연결됐어요: {0}', n.name), 8000)
    phoneNote(tr('새 기기가 연결됐어요: {0} ({1}) · 설정 > 연결된 기기', n.name, shortTime(n.first)))
  }
}

/**
 * "봇 끄기" (0.7.3, after its confirm): the bridge stops the bot's turn and its live sessions and
 * keeps everything. Glass stays (back on its screen); a made bot leaves the list (to the bot list).
 */
async function botOff(id: string): Promise<void> {
  const card = ui.bots.find((b) => b.id === id)
  try {
    const r = await client.botOff(id)
    diag('bot-off', { bot: id, stopped: r.stopped, kept: r.kept, warn: r.warning?.slice(0, 60) })
    const stopped = r.stopped ? tr(' · 세션 {0}개 멈춤', r.stopped) : ''
    toast(tr('{0} 봇을 껐어요{1}', card?.name ?? id, stopped + (r.warning ? tr(' (일부 실패)') : '')), 4000)
    if (r.kept) {
      await Promise.all([refreshSessions(), refreshBots()])
      return toBot()
    }
    ui.bots = ui.bots.filter((b) => b.id !== id)
    const def = ui.bots.find((b) => b.default) ?? GLASS
    if (ui.bot.id === id) await switchBot(def.id)
    toBots(def.id)
  } catch (err) {
    toast(tr('봇 끄기 실패: {0}', errText(err)), 5000)
  }
}

function line(text: string): void {
  if (ui.reply && !ui.reply.endsWith('\n')) ui.reply += '\n'
  ui.reply += META + text + '\n'
}

function onMain(): boolean {
  return !ui.session || !!ui.session.main || !!ui.session.test
}

function onEvent(ev: BridgeEvent): void {
  switch (ev.type) {
    case 'delta':
      ui.reply += ev.text
      break
    case 'tool':
      ui.lastTool = ev.name === 'auto-approve' ? tr('자동허용 {0}', ev.detail ?? '') : `${ev.name}${ev.detail ? ' ' + ev.detail : ''}`
      line(ui.lastTool)
      break
    case 'approval_request':
      if (ev.test) testTurn = ev.turnId
      ui.approval = { id: ev.id, summary: ev.summary, command: ev.command, choices: ev.choices, options: ev.options, recommended: ev.recommended, test: ev.test }
      ui.armed = false
      if (onMain() && (ui.screen === 'convo' || ui.screen === 'full' || ui.screen === 'result')) {
        ui.screen = 'convo'
        ui.focus = 0
      }
      break
    case 'approval_resolved':
      if (ui.approval?.id === ev.id) {
        ui.approval = undefined
        ui.armed = false
        if (ui.screen === 'convo') ui.focus = 0
      }
      if (ev.by !== 'policy') line(ev.option ? tr('선택: {0}', ev.option) : tr('승인: {0}', ev.choice))
      break
    case 'error':
      line(tr('오류: {0}', ev.message))
      break
    case 'done':
      void refreshMemory()
      following = null
      void loadChat()
      ui.active = false
      ui.approval = undefined
      ui.armed = false
      ui.lastTool = undefined
      ui.done = {
        prompt: turnPrompt ?? ui.prompt,
        text: typeof ev.text === 'string' && ev.text ? ev.text : ui.reply,
        status: ev.status,
        changedFiles: ev.facts?.changedFiles,
        tests: ev.facts?.tests ?? null,
      }
      if (onMain() && (ui.screen === 'convo' || ui.screen === 'stop')) {
        ui.screen = 'result'
        ui.focus = 0
      }
      void refreshSessions()
      break
  }
  draw()
}

function follow(turnId: string, prompt?: string): void {
  following = turnId
  follower?.abort()
  follower = new AbortController()
  ui.reply = ''
  ui.approval = undefined
  ui.lastTool = undefined
  ui.active = true
  if (prompt !== undefined) ui.prompt = prompt
  turnPrompt = prompt ?? ui.prompt
  const signal = follower.signal
  const log = chatLog()
  log.begin(turnId, prompt)
  diag('follow', { turn: turnId })
  void client.follow(turnId, (ev) => {
    if (signal.aborted) return
    log.event(ev)
    onEvent(ev)
  }, signal, (what, detail) => {
    diag(what, { turn: turnId, detail })
    if (what !== 'sse-event') diagFlush()
  }).then(() => {
    // The stream gave up without "done" (the bridge restarted and forgot the turn): do not stay
    // "working" forever, or a later Glass question would never be picked up.
    if (signal.aborted || following !== turnId || !ui.active) return
    following = null
    ui.active = false
    ui.approval = undefined
    draw()
    void refreshSessions()
    void loadChat()
  })
}

/** Re-attach to the Glass conversation: follow a running turn, or load the last answer. */
async function syncMain(): Promise<void> {
  const bot = ui.bot.id
  const st = await client.state()
  if (bot !== ui.bot.id) return
  if (st.activeTurn) {
    // An open question comes from /state directly: the SSE replay can land late on the phone, and
    // without it the Glass row would open the result screen of the previous turn.
    const ask = st.pendingApprovals.at(-1)
    if (ask?.test) testTurn = st.activeTurn
    const show = () => {
      if (ask && !ui.approval) {
        ui.approval = { id: ask.id, summary: ask.summary, command: ask.command, choices: ask.choices, options: ask.options, recommended: ask.recommended, test: ask.test }
        ui.armed = false
      }
    }
    if (st.activeTurn !== following) {
      const t = (await client.turns().catch(() => null))?.turns.find((x) => x.turnId === st.activeTurn)
      follow(st.activeTurn, t?.prompt)
      show()
      // Replay lands asynchronously; give pending questions a moment to arrive.
      await new Promise((r) => setTimeout(r, 400))
    }
    show()
    return
  }
  ui.active = false
  const s = await client.summary().catch(() => null)
  if (bot !== ui.bot.id) return
  if (s && s.turnId) {
    const status = s.status === 'failed' || s.status === 'cancelled' ? s.status : 'completed'
    ui.done = { prompt: s.prompt, text: s.text ?? s.lines.join('\n'), status, changedFiles: s.changedFiles, tests: s.tests ?? null }
    ui.prompt = s.prompt
  }
}

/** "작업 현황 정리" (0.7.3): the bridge builds it from the bot's sessions, so it is instant. */
async function openStatus(): Promise<void> {
  ui.screen = 'status'
  ui.status = null
  ui.focus = 0
  ui.armed = false
  draw()
  try {
    ui.status = await client.botStatus()
    diag('bot-status', { bot: ui.bot.id, lines: ui.status.lines.length })
  } catch (err) {
    ui.status = { lines: [tr('정리하지 못했어요: {0}', errText(err))], counts: { answer: 0, working: 0, done: 0 }, at: Date.now() }
  }
  if (ui.screen === 'status') draw()
}

/**
 * 0.8.2: a numbered work item (bot screen list, "확인 필요"): the bot's own question opens the bot
 * conversation with its numbered option buttons; a session opens its content (and its options).
 */
function openItem(id: string): Promise<void> | void {
  const s = ui.sessions.find((x) => x.id === id)
  if (!s) return draw()
  if (s.main) return toBot()
  ui.listFocus = Math.max(0, homeItems(ui).findIndex((x) => x.id === s.id))
  return open(s)
}

/** "확인 필요": what waits on the owner, the cursor on `id`; the bot screen when nothing does. */
function toAsks(id?: string): void {
  const at = askItems(ui).findIndex((s) => s.id === id)
  if (!askItems(ui).length) return toBot()
  ui.session = mainSession()
  ui.screen = 'asks'
  ui.focus = Math.max(0, at)
  ui.armed = false
  draw()
}

/** Level 3: one session's content and actions. */
function open(s: Session): Promise<void> | void {
  if (s.kind === 'new') return openWhere('session')
  if (s.kind) return
  ui.session = s
  if (ui.picks?.id !== s.id) ui.picks = undefined
  if (ui.banner?.id === s.id) ui.banner = undefined // it led here
  // 0.8.5: 글보기 is the first button; a question with numbered options lands on option 1.
  ui.focus = sessionOptions(s).length ? 1 : 0
  ui.page = 0
  ui.armed = false
  ui.screen = 'session'
  draw()
  void loadSessionModel(s)
}

/**
 * 1.0.7: a bot or session on another PC: what is left of that PC's account, from the hub (GET /limit). A bridge from
 * before answers 404: nothing is shown, as before.
 */
async function loadRemoteLimit(session?: string): Promise<void> {
  const bot = ui.bot.id
  modelAt = Date.now()
  const r = await client.limit(session).catch(() => null)
  if (!r || bot !== ui.bot.id) return
  ui.remoteLimits = { ...ui.remoteLimits, [limitKey(bot, session)]: r.usage ?? null }
  draw()
}

/** 0.8.5: the session's model for its header (and the picker), when it has one that can change. */
async function loadSessionModel(s: Session): Promise<void> {
  if (!s.settings) return void (onOtherPc(ui) && !s.main && loadRemoteLimit(s.id))
  const st = await client.sessionSettings(s.id).catch(() => null)
  if (st && ui.session?.id === s.id && ui.screen !== 'model') {
    ui.sessionSettings = { ...st, id: s.id }
    draw()
  }
}

/** 0.8.5 session screen → "모델·노력": the bot's model picker, for this session. */
async function openSessionSettings(): Promise<void> {
  const s = ui.session
  if (!s?.settings) return
  ui.settingsFor = s.id
  ui.screen = 'model'
  ui.pick = 'model'
  ui.focus = 0
  ui.armed = false
  draw()
  try {
    const st = await client.sessionSettings(s.id)
    if (ui.settingsFor !== s.id) return
    ui.sessionSettings = { ...st, id: s.id }
    ui.focus = Math.max(0, st.models.findIndex((m) => m.id === st.model))
  } catch (err) {
    toast(tr('모델 정보를 못 읽었어요: {0}', errText(err)))
  }
  draw()
}

/** Leaves the model screen: back to 설정, the bot's or the session's. */
function modelBack(): void {
  ui.settingsFor = undefined
  ui.screen = 'botset'
  ui.focus = 0
  ui.armed = false
  draw()
}

// ── Editors (Scinco Link) ────────────────────────────────────────────────────────────────────
function openEditor(id?: string): void {
  const e = id ? ui.editors?.find((x) => x.id === id) : currentEditor(ui)
  ui.editor = { id: e?.id ?? '', mode: 'menu' }
  ui.screen = 'editor'
  ui.focus = 0
  ui.armed = false
  draw()
}

async function editorDo(action: string, args: Record<string, unknown> = {}): Promise<any> {
  const e = currentEditor(ui)
  if (!e) throw new Error(tr('연결된 에디터가 없어요'))
  const r = await client.editorCommand(e.id, action, args)
  if (!r.ok) throw new Error(r.error ?? tr('에디터가 거절했어요'))
  return r.result
}

/** Problems / open files / tasks of the editor as a list; a tap opens the file or runs the task. */
async function editorList(mode: 'problems' | 'files' | 'tasks'): Promise<void> {
  if (!ui.editor) return
  ui.editor = { ...ui.editor, mode, loading: true, items: [], note: undefined }
  ui.focus = 0
  draw()
  try {
    if (mode === 'problems') {
      const r = await editorDo('diagnostics')
      ui.editor.items = (r.items ?? []).map((d: any) => ({ label: `${d.severity === 'error' ? '✕' : '!'} ${folderName(d.path)}:${d.line}`, detail: d.message, action: 'open' as const, args: { path: d.path, line: d.line } }))
    } else if (mode === 'files') {
      const r = await editorDo('files')
      ui.editor.items = (r.files ?? []).map((f: any) => ({ label: `${f.active ? '● ' : ''}${folderName(f.path)}`, detail: f.path, action: 'open' as const, args: { path: f.path } }))
    } else {
      const r = await editorDo('tasks')
      ui.editor.items = (r.tasks ?? []).map((t: string) => ({ label: t, action: 'task' as const, args: { name: t } }))
    }
  } catch (err) {
    ui.editor.note = errText(err)
  }
  ui.editor.loading = false
  draw()
}

async function editorItem(i: number): Promise<void> {
  const it = ui.editor?.items?.[i]
  if (!it || !ui.editor) return
  try {
    await editorDo(it.action, it.args)
    ui.editor.note = it.action === 'open' ? tr('열었어요: {0}', it.label.replace(/^[✕!●]\s*/, '')) : tr('시작했어요: {0}', it.label)
  } catch (err) {
    ui.editor.note = errText(err)
  }
  draw()
}

// ── "+ 새 세션" / "+ 새 봇" with agents (Scinco integrations) ──────────────────────────────────
/**
 * The agent / folder picker. A bridge without agents (older, or none installed) keeps the old way:
 * "+ 새 세션" goes straight to the voice screen (the bot starts a worker), "+ 새 봇" is made on Orca.
 */
async function openWhere(kind: 'session' | 'bot'): Promise<void> {
  const fallback = () => {
    ui.where = undefined
    return kind === 'session' ? startSpeak('new') : createBot(ui.newBot?.name ?? '', ui.newBot?.purpose ?? '')
  }
  ui.where = { for: kind, step: 'agent', agents: null, path: null, dirs: [], recent: [], roots: [] }
  ui.screen = 'where'
  ui.focus = 0
  ui.armed = false
  draw()
  let agents
  try {
    agents = (await client.agents()).agents
  } catch {
    return fallback()
  }
  if (ui.screen !== 'where' || !ui.where) return
  const usable = agents.filter((a) => a.installed)
  if (!usable.length && !agentBot(ui)) return fallback()
  ui.where.agents = agents
  // An agent bot starts its sessions with its own agent first.
  const own = agentBot(ui)
  const list = buttons(ui)
  ui.focus = Math.max(0, own && kind === 'session' ? list.findIndex((b) => b.action === `where:agent:${own}`) : 0)
  draw()
}

async function whereFolders(path: string | null): Promise<void> {
  const w = ui.where
  if (!w) return
  try {
    const r = await client.folders(path)
    Object.assign(w, { step: 'folder', path: r.path, parent: r.parent, dirs: r.dirs, recent: r.recent, roots: r.roots })
    ui.focus = 0
  } catch (err) {
    toast(tr('폴더를 못 열었어요: {0}', errText(err)))
  }
  draw()
}

/** The folder is chosen: "+ 새 세션" asks for the task by voice, "+ 새 봇" makes the bot there. */
async function wherePick(cwd: string): Promise<void> {
  const w = ui.where
  if (!w?.agent) return
  w.cwd = cwd
  if (w.for === 'bot') {
    ui.where = undefined
    return createBot(ui.newBot?.name ?? '', ui.newBot?.purpose ?? '', { agent: w.agent, folder: cwd })
  }
  toast(`${folderName(cwd)} · ${w.agents?.find((a) => a.id === w.agent)?.label ?? w.agent}`)
  return startSpeak('new')
}

function whereBack(): void | Promise<void> {
  const w = ui.where
  if (!w) return toList()
  if (w.step === 'folder' && w.path !== null) return whereFolders(w.parent ?? null)
  if (w.step === 'folder') {
    w.step = 'agent'
    w.agent = undefined
    ui.focus = 0
    return draw()
  }
  ui.where = undefined
  if (w.for === 'bot') {
    ui.newBot = undefined
    return toBots()
  }
  return toList()
}

/** Level 1: the Glass conversation (the root). */
function toBot(): void {
  ui.settingsFor = undefined
  // 0.7.4: a group has a bot screen too (no conversation: its reach line and the four buttons).
  if (isGroup(ui)) {
    ui.session = undefined
    ui.screen = 'result'
    ui.focus = 0
    ui.armed = false
    ui.banner = undefined
    return draw()
  }
  ui.session = mainSession()
  ui.screen = ui.approval || ui.active ? 'convo' : 'result'
  ui.focus = 0
  ui.armed = false
  ui.banner = undefined
  draw()
}

/** Level 2: the sessions Glass started; the cursor on `focusId` (or where it was). */
function toList(focusId?: string): void {
  ui.screen = 'list'
  ui.session = undefined
  ui.where = undefined
  ui.armed = false
  // Coming back because of the banner: land on the session that asked.
  const want = focusId ?? ui.banner?.id
  ui.banner = undefined
  if (want) ui.listFocus = Math.max(0, homeItems(ui).findIndex((s) => s.id === want))
  ui.listFocus = Math.min(ui.listFocus, homeItems(ui).length - 1)
  draw()
  void refreshSessions()
}

/** Level 1 → model picker: loads Glass's current model / effort. */
async function openSettings(): Promise<void> {
  ui.settingsFor = undefined
  ui.screen = 'model'
  ui.pick = 'model'
  ui.focus = 0
  ui.armed = false
  draw()
  try {
    ui.settings = await client.agentSettings()
    ui.focus = Math.max(0, ui.settings.models.findIndex((m) => m.id === ui.settings!.model))
  } catch (err) {
    toast(tr('모델 정보를 못 읽었어요: {0}', errText(err)))
  }
  draw()
}

async function changeSettings(change: { model?: string; effort?: string }): Promise<void> {
  toast(tr('바꾸는 중…'), 12000)
  const sid = ui.settingsFor
  try {
    let st: AgentSettings & { id?: string }
    if (sid) {
      // 0.8.5: one session (its conversation stays).
      st = ui.sessionSettings = { ...(await client.setSessionSettings(sid, change)), id: sid }
      diag('session-settings', { id: sid, model: st.model, effort: st.effort })
      toast(tr('바꿨어요: {0} (대화는 그대로)', settingsText(st)))
    } else {
      st = ui.settings = await client.setAgentSettings(change)
      diag('settings', { model: st.model, effort: st.effort })
      toast(tr('바꿨어요: {0}', settingsText(st)))
    }
    // After a model, go on to its effort levels (if it has any).
    if (change.model && st.efforts.length) {
      ui.pick = 'effort'
      ui.focus = Math.max(0, st.efforts.indexOf(st.effort ?? ''))
    }
  } catch (err) {
    toast(tr('바꾸기 실패: {0}', errText(err)), 5000)
  }
  draw()
}

/** "지난 세션 모두 닫기" (after the second tap). */
async function closeAllPast(): Promise<void> {
  const n = pastSessions(ui).length
  try {
    const r = await client.closePast()
    diag('close-past', { closed: r.closed, released: r.released, warnings: r.warnings.length })
    toast(tr('지난 세션 {0}개 닫았어요{1}', r.closed, r.warnings.length ? tr(' (경고 {0})', r.warnings.length) : ''))
  } catch (err) {
    toast(tr('닫기 실패 ({0}개): {1}', n, errText(err)))
  }
  await refreshSessions()
  ui.listFocus = 0
  draw()
}

async function answer(option: string | undefined, choice: 'once' | 'deny'): Promise<void> {
  const a = ui.approval
  if (!a) return
  try {
    const r = await client.approve(a.id, choice, option)
    ui.prompt = option ?? (choice === 'deny' ? tr('거부') : tr('허용'))
    // A notice question's answer runs as a new turn: follow that one.
    if (r.turnId && r.turnId !== following) {
      follow(r.turnId, ui.prompt)
      ui.screen = 'convo'
      ui.focus = 0
    }
    toast(option ? tr('선택: {0}', option) : choice === 'deny' ? tr('거부함') : tr('허용함'))
  } catch (err) {
    toast(errText(err))
  }
}

/**
 * A typed or spoken message. To Glass (`glass`): answers the open question, steers a running turn,
 * or starts one. `new`: Glass starts a worker. `tell` ("Glass에게 묻기"): Glass answers about
 * `about`. All of these land on Level 1 to show Glass's reply. `direct` ("직접 지시"): straight to
 * the worker, and the owner stays on its Level 3.
 */
/** The listed PC a `pc-…` reference (a PC or one of its bots) belongs to. */
function pcOf(ref: string): string | undefined {
  const key = `${active}:${ref.split('.')[0]}`
  return ui.pcs?.some((p) => p.key === key) ? key : undefined
}

async function sendText(text: string, about?: Session, intent: Intent = 'glass'): Promise<void> {
  try {
    await deliver(text, about, intent)
  } catch (err) {
    if (isGroup(ui) && intent !== 'direct') {
      toast(errText(err), 6000)
      return toBot()
    }
    toast(errText(err), about?.item ? 6000 : undefined)
    if (about?.item) {
      // Not sent: the item stays open (or the next refresh says it is gone); back from the voice screen.
      ui.session = about
      ui.screen = 'session'
      ui.focus = 0
      ui.armed = false
      draw()
      void refreshSessions()
    }
  }
}

/** The glasses are in the middle of something: words sent from the phone do not take its screen away. */
const BUSY = new Set<ScreenId>(['speak', 'heard', 'wake', 'wakerec', 'stop', 'botoff', 'botdel', 'model', 'where'])

/** Sends it; throws when that failed. `stay`: the glasses keep their screen. */
async function deliver(text: string, about?: Session, intent: Intent = 'glass', from: { phone?: boolean; stay?: boolean } = {}): Promise<void> {
  const worker = about && !about.main && !about.test ? about : undefined
  const home = () => (from.stay ? draw() : toBot())
  if (isGroup(ui) && intent !== 'direct') {
    // 0.7.4: to the bot behind the group (a question in its own chat elsewhere); its reply is not shown here.
    const r = await client.turn(text)
    // The answer comes in that bot's own conversation, on its PC: open it there.
    const at = r.open && r.turnId ? pcOf(r.open) : undefined
    if (at) return switchBot(r.open!, { follow: { turnId: r.turnId, prompt: text } }, at)
    toast(tr('{0} 에게 보냈어요. 답은 그 봇 쪽에서 와요', botName(ui)), 5000)
    return home()
  }
  if (worker?.item) {
    // The owner's answer to an Orca Item: after its last question it goes to the bot that owns it.
    const a = itemAnswer(ui, worker, text)
    if ('picks' in a) {
      ui.picks = a.picks
      toast(tr('답 {0}/{1}. 다음 질문이에요', a.picks.list.length, worker.item.decisions.length))
      return from.stay ? draw() : open(ui.sessions.find((s) => s.id === worker.id) ?? worker)
    }
    const r = await client.direct(worker.id, a.text)
    diag('item-answer', { steered: r.steered })
    ui.picks = undefined
    ui.sessions = ui.sessions.filter((s) => s.id !== worker.id)
    if (r.turnId && !r.steered) follow(r.turnId, `[#${worker.item.number} ${worker.name}] ${a.text}`)
    toast(tr('{0} 에게 답을 보냈어요', botName(ui)), 4000)
    void refreshSessions()
    return home()
  }
  if (intent === 'direct' && worker) {
    const r = await client.direct(worker.id, text)
    diag('direct', { id: worker.id.slice(0, 24), via: r.via })
    if (r.via === 'glass') {
      // The worker had no live input left (terminal released): Glass carries it.
      if (r.turnId && !r.steered) follow(r.turnId, `[${worker.name}] ${text}`)
      toast(tr('세션이 닫혀 있어 {0} 를 거쳐 보냈어요', botName(ui)), 4000)
      void refreshSessions()
      return home()
    }
    toast(tr('{0} 에 바로 보냈어요', worker.name))
    if (!from.stay) {
      ui.session = ui.sessions.find((s) => s.id === worker.id) ?? worker
      ui.screen = 'session'
      ui.focus = 0
      ui.armed = false
    }
    draw()
    setTimeout(() => void refreshSessions(), 1200)
    return
  }
  if (intent === 'notify') {
    await editorDo('notify', { text })
    if (ui.editor) ui.editor.note = tr('알림을 띄웠어요: {0}', text)
    ui.screen = 'editor'
    ui.focus = 0
    return draw()
  }
  const where = from.phone ? undefined : ui.where
  if (intent === 'new' && where?.agent && where.cwd) {
    // An agent session in the chosen folder, on this bot's list (bridge POST /sessions/start).
    ui.where = undefined
    const r = await client.startSession(where.agent, where.cwd, text)
    toast(tr('{0} 에서 새 세션을 시작했어요', folderName(where.cwd)))
    await refreshSessions()
    return toList(r.id)
  }
  if (intent === 'new' || (intent === 'tell' && worker)) {
    // Orchestration through Glass: it starts the worker / answers about it. Follow Glass's reply.
    const r = intent === 'new' ? await client.newSession(text) : await client.tell(worker!.id, text, true)
    const shown = intent === 'new' ? tr('새 세션으로 시작: {0}', text) : `[${worker!.name}] ${text}`
    if (!r.steered) follow(r.turnId, shown)
    else ui.prompt = shown
    toast(intent === 'new' ? tr('새 세션을 {0} 에게 맡겼어요', botName(ui)) : tr('{0} 에게 물었어요', botName(ui)))
    void refreshSessions()
  } else if (ui.approval && !worker) {
    if (!ui.approval.options?.length) {
      // A permission request takes allow or deny, not words. Bridges up to 0.8.10 read words sent to /approve
      // as "allow", so it is denied here and the words go as an instruction of their own (denyAndTell).
      const r = await denyAndTell(client, ui.approval.id, text)
      if (r) {
        ui.prompt = text
        if (!r.steered && r.turnId !== following) follow(r.turnId, text)
        toast(tr('명령은 거부하고 말을 전했어요'), 4000)
      } else {
        const lost = tr('명령은 거부했어요. 말은 못 전했으니 일이 끝난 뒤 다시 보내세요')
        if (from.phone) throw new Error(lost)
        toast(lost, 6000)
      }
    } else {
      const r = await client.answerText(ui.approval.id, text)
      ui.prompt = text
      if (r.turnId && r.turnId !== following) follow(r.turnId, text)
    }
  } else {
    const body = worker ? `[${worker.name}] ${text}` : text
    const r = await client.steer(body)
    if (!r.steered) follow(r.turnId, body)
    else ui.prompt = body
  }
  if (from.stay) return draw()
  ui.session = mainSession()
  ui.screen = 'convo'
  ui.focus = 0
  ui.armed = false
  draw()
}

// ── Voice ────────────────────────────────────────────────────────────────────────────────────
interface Voice {
  id: string | null
  chunks: Uint8Array[]
  timer?: ReturnType<typeof setInterval>
  back: ScreenId
  about?: Session
  intent: Intent
  closed: boolean
  /** Started by the wake word: ends by itself after the speaker goes quiet (hands-free). */
  wake?: boolean
  spoke?: number
  quietSince?: number
  startedAt?: number
}
let voice: Voice | null = null
let lastLevelDraw = 0

function level(pcm: Uint8Array): number {
  const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let sum = 0
  const n = Math.floor(pcm.byteLength / 2)
  for (let i = 0; i < n; i++) {
    const x = v.getInt16(i * 2, true)
    sum += x * x
  }
  const rms = Math.sqrt(sum / Math.max(1, n))
  return Math.min(1, Math.log10(1 + rms) / 3.6)
}

async function stopVoice(cancel: boolean): Promise<void> {
  const v = voice
  if (!v || v.closed) return
  v.closed = true
  clearInterval(v.timer)
  if (!demoVoice) await glasses.microphone(false).catch(() => false)
  if (cancel && v.id) void client.voiceCancel(v.id)
}

async function flushVoice(): Promise<void> {
  const v = voice
  if (!v?.id || !v.chunks.length) return
  const total = v.chunks.reduce((n, c) => n + c.length, 0)
  const pcm = new Uint8Array(total)
  let at = 0
  for (const c of v.chunks.splice(0)) {
    pcm.set(c, at)
    at += c.length
  }
  try {
    const r = await client.voiceAppend(v.id, pcm)
    if (voice === v && r.text) {
      ui.heard = r.text
      draw()
    }
  } catch (err) {
    ui.voiceNote = tr('음성 전송 실패: {0}', errText(err))
    draw()
  }
}

/**
 * Long press / 말하기. What the words are for: on the session list, the focused row decides
 * ("+ 새 세션" → a new session, a session → a direct instruction to it); on a session's screens →
 * a direct instruction ("직접 지시"; "Glass에게 묻기" passes `tell`); elsewhere → Glass.
 */
async function startSpeak(want?: Intent): Promise<void> {
  const again = ui.screen === 'speak' || ui.screen === 'heard'
  // Talking instead of recording: the recording lets go of the microphone first.
  if (wake?.view.rec) {
    if (ui.screen === 'wakerec') wakeEnded()
    await wake.cancel()
  }
  const back: ScreenId = again ? (voice?.back ?? 'result') : ui.screen
  // On the bot list, speaking is for "+ 새 봇": the name first, then (botpurpose) what it is for.
  if (want === 'botname' || want === 'botpurpose' || (!want && !again && back === 'bots') || (again && (voice?.intent === 'botname' || voice?.intent === 'botpurpose'))) {
    const intent: Intent = want ?? (again ? voice!.intent : 'botname')
    if (intent === 'botname') ui.newBot = {}
    ui.intent = intent
    ui.fresh = false
    await stopVoice(true)
    voice = { id: null, chunks: [], back: 'bots', intent, closed: false }
    ui.session = undefined
    return listen(voice)
  }
  const row = back === 'list' && !again ? homeItems(ui)[ui.listFocus] : undefined
  let about = again ? voice?.about : row && !row.kind ? row : back === 'list' ? undefined : ui.session
  const worker = about && !about.main && !about.test
  let intent: Intent = want ?? (again ? (voice?.intent ?? 'glass') : row?.kind === 'new' ? 'new' : worker ? (takesDirect(about) ? 'direct' : 'tell') : 'glass')
  if ((intent === 'tell' || intent === 'direct') && !worker) intent = 'glass'
  if (intent === 'direct' && !takesDirect(about)) intent = 'tell'
  // A group: a direct instruction to one of its sessions, or (0.7.4) words to its bot when it can be
  // reached from here; otherwise the one-line reason.
  if (isGroup(ui) && intent !== 'direct') {
    if (about && !about.main && !takesDirect(about)) return toast(tr('이 세션에는 직접 보낼 수 없어요'))
    const blocked = groupBlocked(ui)
    if (blocked) {
      // Its PC has bots to choose from, or says what to turn on there.
      const ref = ui.bots.find((b) => b.id === ui.bot.id)?.reach?.open
      const at = ref ? pcOf(ref) : undefined
      if (at) await openPc(at)
      else if (ui.bot.remote || /^pc-[^.]+$/.test(ui.bot.id)) toBots(currentPc(ui)?.lastBot) // all of a PC's sessions: pick one of its bots
      return toast(blocked, 6000)
    }
    intent = 'glass'
  }
  const off = remoteBlocked(ui)
  if (off) return toast(off, 6000)
  if (intent === 'glass' || intent === 'new') about = mainSession()
  ui.fresh = false
  ui.intent = intent
  await stopVoice(true)
  voice = { id: null, chunks: [], back, about, intent, closed: false }
  ui.session = about
  return listen(voice)
}

/** The voice screen: microphone on, live transcript. */
async function listen(v: Voice): Promise<void> {
  ui.screen = 'speak'
  ui.focus = 0
  ui.armed = false
  ui.levels = []
  ui.heard = ''
  ui.voiceNote = undefined
  draw()
  if (demoVoice) return runDemoVoice(v)
  try {
    v.id = (await client.voiceOpen()).id
  } catch (err) {
    ui.voiceNote = /503|configured/.test(String(err)) ? tr('음성 인식이 꺼져 있어요') : tr('음성 시작 실패: {0}', errText(err))
    return draw()
  }
  if (!(await glasses.microphone(true).catch(() => false))) {
    ui.voiceNote = tr('마이크를 켤 수 없어요')
    return draw()
  }
  v.timer = setInterval(() => void flushVoice(), 700)
}

function onAudio(pcm: Uint8Array): void {
  const v = voice
  if (!v || v.closed || ui.screen !== 'speak') {
    if (PUBLIC && !v) wakeAudio(pcm)
    if (ui.screen === 'wakerec') showLevel(level(pcm))
    return
  }
  v.chunks.push(pcm)
  const lv = level(pcm)
  if (v.wake) {
    // Hands-free: speech, then 1.5 s of quiet (or 20 s in all) ends it like "다 말했어요".
    const now = Date.now()
    v.startedAt ??= now
    if (lv > 0.42) {
      v.spoke = (v.spoke ?? 0) + 1
      v.quietSince = undefined
    } else v.quietSince ??= now
    if ((v.spoke ?? 0) > 3 && v.quietSince && now - v.quietSince > 1500) void finishSpeak()
    else if (now - v.startedAt > 20_000) void finishSpeak()
  }
  showLevel(lv)
}

function showLevel(lv: number): void {
  ui.levels.push(lv)
  if (ui.levels.length > 32) ui.levels.splice(0, ui.levels.length - 32)
  if (Date.now() - lastLevelDraw > 150) {
    lastLevelDraw = Date.now()
    draw()
  }
}

async function finishSpeak(): Promise<void> {
  const v = voice
  if (!v) return
  await stopVoice(false)
  if (v.id) {
    ui.voiceNote = tr('정리하는 중…')
    draw()
    await flushVoice()
    try {
      // The final pass is authoritative: '' means silence, noise or only Whisper's made-up lines
      // (the live text may hold them), so nothing is offered for sending.
      ui.heard = (await client.voiceEnd(v.id)).text
    } catch (err) {
      ui.voiceNote = tr('인식 실패: {0}', errText(err))
    }
  }
  ui.screen = 'heard'
  ui.focus = ui.heard.trim() ? 0 : 1 // nothing heard: focus 다시 말하기
  ui.voiceNote = undefined
  draw()
}

async function cancelSpeak(): Promise<void> {
  const back = voice?.back ?? 'result'
  const about = voice?.about
  await stopVoice(true)
  voice = null
  ui.fresh = false
  ui.intent = undefined
  ui.focus = 0
  if (back === 'bots') {
    ui.newBot = undefined
    return toBots()
  }
  if (back === 'list') return toList()
  if (about && !about.main && ['session', 'botset', 'full'].includes(back)) {
    ui.session = ui.sessions.find((s) => s.id === about.id) ?? about
    ui.screen = back
    return draw()
  }
  if (['full', 'botset', 'wake', 'status', 'asks', 'editor'].includes(back)) {
    ui.screen = back
    return draw()
  }
  toBot()
}

// Simulator demo only (`?demo_voice=<text>`): the headless simulator has no microphone, so this
// fakes levels and a growing transcript to exercise the voice screens. Never set on the phone.
const demoVoice = params.get('demo_voice')
/** `a|b|c`: each time the microphone opens, the next phrase (the last one repeats). */
let demoTurn = 0
function runDemoVoice(v: Voice): void {
  const phrases = demoVoice!.split('|')
  const words = phrases[Math.min(demoTurn++, phrases.length - 1)].split(' ')
  let t = 0
  v.timer = setInterval(() => {
    if (v.closed) return
    t++
    ui.levels.push(0.25 + 0.7 * Math.abs(Math.sin(t * 1.7)) * (t % 7 === 0 ? 0.3 : 1))
    if (t % 4 === 0) ui.heard = words.slice(0, Math.min(words.length, t / 4)).join(' ')
    draw()
  }, 150)
}

// ── The wake word: heard, or its microphone on the phone tapped (wake-control.ts `tap`) ─────────
/** The voice input "헤이 신코" starts is on its way (until `voice.wake` is set on it). */
let wakeStarting = false

/** "헤이 신코" was heard, or the phone's microphone tapped: the hands-free voice input (ends after the speaker goes quiet). */
function wakeSpeak(): void {
  diag('wake', {})
  wakeStarting = true
  draw()
  void startSpeak().then(() => voice && (voice.wake = true)).finally(() => {
    wakeStarting = false
    draw()
  })
}

/** The voice input the wake word started is open and listening. */
const wakeListening = () => ui.screen === 'speak' && !!voice && !voice.closed && (!!voice.wake || wakeStarting)

/** The phone's microphone: a second tap cancels like 취소 on the glasses; otherwise what the phrase does, when it could. */
function micTap(): void {
  if (wakeListening()) return void act('cancel')
  wake?.tap()
}

// ── The wake word's settings on the glasses (wake-control.ts holds the state) ─────────────────
/** A recording was started on the glasses: it ends with its screen. */
let wakeHere = false

/** Records with the recording screen; `start` begins it. */
function wakeRecord(start: () => unknown): void {
  ui.screen = 'wakerec'
  ui.focus = 0
  ui.armed = false
  ui.levels = []
  start()
  wakeHere = true
  draw()
}

/** The recording ended (done or cancelled): its settings again. */
function wakeEnded(): void {
  wakeHere = false
  ui.screen = 'wake'
  ui.focus = 0
  ui.armed = false
}

async function wakeAct(action: string): Promise<void> {
  if (!wake) return
  switch (action) {
    case 'wake':
      ui.screen = 'wake'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'wake:on':
      if (wake.view.takes < 3) return wakeRecord(() => wake!.setOn(true))
      await wake.setOn(true)
      return toast(tr('웨이크 워드를 켰어요'))
    case 'wake:off':
      await wake.setOn(false)
      return toast(tr('웨이크 워드를 껐어요'))
    case 'wake:rec':
      return wakeRecord(() => void wake!.record())
    case 'wake:again':
      return wakeRecord(() => void wake!.again())
    case 'wake:clear':
      if (!ui.armed) {
        ui.armed = true
        return draw()
      }
      ui.armed = false
      await wake.clear()
      ui.focus = 0
      return toast(tr('녹음을 지웠어요'))
    case 'wake:cancel':
      wakeEnded()
      await wake.cancel()
      return draw()
  }
}

// ── Gestures ─────────────────────────────────────────────────────────────────────────────────
async function act(action: string): Promise<void> {
  const a = ui.approval
  if (action.startsWith('opt:')) {
    const b = buttons(ui)[ui.focus]
    if (b?.arm && b.action === action && !ui.armed) {
      ui.armed = true
      return draw()
    }
    ui.armed = false
    return answer(a?.options?.[Number(action.slice(4))], 'once')
  }
  if (action.startsWith('hist:')) return history(action.slice(5))
  if (action.startsWith('item:')) return openItem(action.slice(5))
  if (action.startsWith('sopt:')) {
    // 0.8.2: a numbered option of a worker's question, sent to it as a direct instruction.
    const s = ui.session
    const opts = sessionOptions(s)
    const i = Number(action.slice(5))
    const b = buttons(ui)[ui.focus]
    if (b?.arm && b.action === action && !ui.armed) {
      ui.armed = true
      return draw()
    }
    ui.armed = false
    if (s?.item) {
      const o = itemQuestion(ui)?.options[i]
      return o ? sendText(o.label, s, 'direct') : undefined
    }
    if (!s || !opts[i]) return
    return sendText(`${i + 1}. ${opts[i]}`, s, 'direct')
  }
  if (action.startsWith('devoff:')) {
    const d = ui.devices?.find((x) => x.id === action.slice(7))
    if (!d) return
    if (!ui.armed) {
      ui.armed = true
      return draw()
    }
    ui.armed = false
    return revokeDevice(d)
  }
  if (action === 'ed:close') return toBots('+editors')
  if (action === 'ed:menu' && ui.editor) {
    ui.editor = { id: ui.editor.id, mode: 'menu', note: ui.editor.note }
    ui.focus = 0
    return draw()
  }
  if (action === 'ed:problems') return editorList('problems')
  if (action === 'ed:files') return editorList('files')
  if (action === 'ed:tasks') return editorList('tasks')
  if (action === 'ed:notify') return startSpeak('notify')
  if (action === 'ed:next' && ui.editors?.length) {
    const i = ui.editors.findIndex((e) => e.id === currentEditor(ui)?.id)
    return openEditor(ui.editors[(i + 1) % ui.editors.length].id)
  }
  if (action.startsWith('ed:item:')) return editorItem(Number(action.slice(8)))
  if (action === 'where:close') return whereBack()
  if (action === 'where:recent') return whereFolders(null)
  if (action === 'where:orca') {
    const w = ui.where
    ui.where = undefined
    return w?.for === 'bot' ? createBot(ui.newBot?.name ?? '', ui.newBot?.purpose ?? '') : startSpeak('new')
  }
  if (action.startsWith('where:agent:')) {
    if (ui.where) ui.where.agent = action.slice(12)
    return whereFolders(null)
  }
  if (action.startsWith('where:browse:')) return whereFolders(action.slice(13))
  if (action.startsWith('where:pick:')) return wherePick(action.slice(11))
  if (action.startsWith('model:')) return changeSettings({ model: action.slice(6) })
  if (action.startsWith('effort:')) return changeSettings({ effort: action.slice(7) })
  if (action.startsWith('pick:')) {
    ui.pick = action.slice(5) as 'model' | 'effort'
    const st = pickSettings(ui)
    ui.focus = Math.max(0, ui.pick === 'effort' ? (st?.efforts.indexOf(st.effort ?? '') ?? 0) : (st?.models.findIndex((m) => m.id === st.model) ?? 0))
    return draw()
  }
  if (action === 'wake' || action.startsWith('wake:')) return wakeAct(action)
  switch (action) {
    case 'speak':
    case 'again':
      return startSpeak()
    case 'tell':
      return startSpeak('tell')
    case 'direct':
      return startSpeak('direct')
    case 'sessions':
      return toList()
    case 'related': {
      const s = relatedSession(ui)
      if (!s) return toList()
      ui.listFocus = Math.max(0, homeItems(ui).findIndex((x) => x.id === s.id))
      return open(s)
    }
    case 'settings':
      return openSettings()
    case 'ssettings':
      return openSessionSettings()
    case 'back':
      return ui.screen === 'model' ? modelBack() : toBot()
    case 'kill': {
      // Close this session only; it runs on the second tap. Live: stop the worker (it stays, as
      // finished). Finished: release it in Orca if still held and drop it from the list.
      if (!ui.armed) {
        ui.armed = true
        return draw()
      }
      ui.armed = false
      const s = ui.session
      if (!s) return
      try {
        const r = await client.closeSession(s.id)
        diag('session-close', { id: s.id.slice(0, 24), action: r.action, warn: r.warning?.slice(0, 60) })
        toast(r.action === 'stopped' ? tr('{0} 껐어요', s.name) : tr('{0} 닫았어요{1}', s.name, r.warning ? tr(' (Orca 정리는 실패)') : ''))
        await refreshSessions()
        if (r.action === 'stopped') {
          ui.session = ui.sessions.find((x) => x.id === s.id) ?? s
          // 0.8.7: from 설정, back on the session screen (now finished).
          if (ui.screen === 'botset') {
            ui.screen = 'session'
            ui.focus = 0
          }
          return draw()
        }
        toList()
      } catch (err) {
        toast(tr('닫기 실패: {0}', errText(err)))
      }
      return
    }
    case 'status':
      return openStatus()
    case 'asks':
      // 0.8.2 "확인 필요 (n)": only the items waiting on the owner, numbered as on the bot screen.
      ui.screen = 'asks'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'offask':
      // "봇 끄기" (0.7.3): a "확인 필요" screen first, "그대로 두기" focused.
      ui.offCount = liveSessions(ui).filter((s) => s.canStop !== false).length
      ui.screen = 'botoff'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'offcancel':
      toast(tr('그대로 뒀어요'))
      return act('botset')
    case 'botoff':
      return botOff(ui.bot.id)
    case 'botdel':
      // "봇 삭제": the warning first, 취소 focused.
      ui.screen = 'botdel'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'delcancel':
      return cancelDelete()
    case 'botdelete':
      if (!ui.armed) {
        ui.armed = true
        return draw()
      }
      ui.armed = false
      return deleteBot(ui.bot.id)
    case 'devclose':
      return toBots()
    case 'full':
      // 0.8.5 "글보기": the reader from the top.
      ui.screen = 'full'
      ui.page = 0
      ui.armed = false
      return draw()
    case 'setback':
      return toOrigin()
    case 'botset':
      // 0.8.7 "설정": 모델·노력 / 봇 끄기 / 봇 삭제 (a session: its 모델·노력).
      ui.screen = 'botset'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'later':
      return answer(a?.options?.at(-1), 'deny')
    case 'do':
      if (!ui.armed) {
        ui.armed = true
        return draw()
      }
      ui.armed = false
      return answer(a?.options?.[0], 'once')
    case 'list':
      return toList()
    case 'stopask':
      // Stop confirmation: the safe "계속하기" is focused; stopping needs a second tap.
      ui.screen = 'stop'
      ui.focus = 0
      ui.armed = false
      return draw()
    case 'resume':
      ui.screen = ui.active ? 'convo' : 'result'
      ui.focus = 0
      return draw()
    case 'halt':
      if (!ui.armed) {
        ui.armed = true
        return draw()
      }
      ui.armed = false
      try {
        await client.stop()
        toast(tr('멈추는 중…'))
      } catch (err) {
        toast(errText(err))
      }
      return
    case 'rerun': {
      const again = ui.done?.prompt
      if (!again) return startSpeak()
      try {
        follow((await client.turn(again)).turnId, again)
        ui.screen = 'convo'
        ui.focus = 0
        draw()
      } catch (err) {
        toast(errText(err))
      }
      return
    }
    case 'retry':
      return connect()
    case 'repair':
      if (PUBLIC) showSetup(true)
      else phoneSettings()
      return setLink('pair')
    case 'stop':
      return finishSpeak()
    case 'cancel':
      return cancelSpeak()
    case 'send': {
      const text = ui.heard.trim()
      if (!text) return toast(NOT_HEARD)
      const about = voice?.about
      const intent = voice?.intent ?? 'glass'
      if (intent === 'botname') {
        // "+ 새 봇": the name is set; now what the bot is for.
        ui.newBot = { name: text.replace(/[.。!?]+$/, '').slice(0, 24) }
        return startSpeak('botpurpose')
      }
      voice = null
      ui.fresh = false
      ui.intent = undefined
      if (intent === 'botpurpose') {
        // Which agent and folder the bot runs on (Orca as before when the bridge has no agents).
        ui.newBot = { ...ui.newBot, purpose: text }
        return openWhere('bot')
      }
      return sendText(text, about, intent)
    }
  }
}

/** ●● (0.8.10, owner): always one level back, at the top the system exit dialog; see backOf(). */
function goBack(): Promise<void> | void {
  const b = backOf(ui, { singleBot, voiceBack: voice?.back })
  ui.armed = false
  if (b.to === 'exit') return exitApp()
  switch (ui.screen) {
    case 'history': return act('hist:back')
    case 'speak':
    case 'heard': return cancelSpeak()
    case 'where': return whereBack()
    case 'stop': return act('resume')
    case 'botoff': return act('offcancel')
    case 'botdel': return cancelDelete()
    case 'wake': return act('botset')
    case 'wakerec': return act('wake:cancel')
    case 'model': return b.patch?.pick ? act('pick:model') : modelBack()
    case 'editor': return b.to === 'editor' ? act('ed:menu') : toBots('+editors')
    case 'devices': return toBots('+devices')
    case 'session':
      if (b.to === 'session') {
        Object.assign(ui, b.patch, { focus: 1 }) // an item with several questions: the one before
        return draw()
      }
      return b.to === 'asks' ? toAsks(ui.session?.id) : toList(ui.session?.id)
    case 'full':
    case 'botset': return toOrigin()
    case 'bots': return toPcs()
    case 'result':
    case 'convo': return toBots(ui.banner?.pc && ui.banner.pc !== ui.pc ? undefined : ui.banner?.bot)
    default: return toBot()
  }
}

async function onGesture(g: Gesture): Promise<void> {
  diag('gesture', { g, screen: ui.screen, focus: ui.screen === 'list' ? ui.listFocus : ui.focus })
  console.log('[g2] gesture', g, ui.screen)
  if (g === 'long_release') return
  void wake?.away(false) // somebody is here, whatever the exit events said
  if (g === 'double') return goBack()
  if (ui.screen === 'history') {
    // Saved history (Continuity): works the same with the PC off.
    if (ui.history?.level === 'read') {
      if (g === 'up') ui.page = Math.max(0, ui.page - 1)
      if (g === 'down') ui.page = Math.min(historyPages(ui) - 1, ui.page + 1)
      if (g === 'tap') return act('hist:back')
      return draw()
    }
    const list = buttons(ui)
    if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
    if (g === 'down') ui.focus = Math.min(Math.max(0, list.length - 1), ui.focus + 1)
    if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
    return draw()
  }
  if (!ui.connected) {
    const list = buttons(ui)
    if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
    if (g === 'down') ui.focus = Math.min(Math.max(0, list.length - 1), ui.focus + 1)
    if (g === 'tap') return list[ui.focus] ? act(list[ui.focus].action) : connect()
    return draw()
  }
  if (ui.armed) {
    // Second confirm: only a second tap on the armed button runs it; anything else cancels.
    const b = buttons(ui)[ui.focus]
    const onClose = ui.screen === 'list' && homeItems(ui)[ui.listFocus]?.kind === 'closeall'
    if (!(g === 'tap' && (onClose || (b && (b.arm || ARMED_ACTIONS.has(b.action)))))) {
      // "봇 삭제": any other gesture leaves the warning without deleting.
      if (ui.screen === 'botdel') return cancelDelete()
      ui.armed = false
      toast(tr('취소했어요'))
      return
    }
  }
  if (g === 'long' && ui.screen === 'botdel') return cancelDelete()
  if (g === 'long' && ui.screen === 'pcs') return onGesture('tap')
  // On another PC's bot list a long press talks to the bot under the cursor (new bots are made there).
  if (g === 'long' && ui.screen === 'bots' && !ownPc(currentPc(ui))) {
    const row = ui.bots[ui.botFocus]
    if (!row) return
    await switchBot(row.id)
    return ui.screen === 'bots' ? undefined : startSpeak()
  }
  if (g === 'long') return ui.screen === 'speak' ? finishSpeak() : startSpeak()
  switch (ui.screen) {
    case 'pcs': {
      // The root with several PCs. Tap opens a PC (its bots); double tap leaves.
      const rows = ui.pcs ?? []
      const at = Math.min(ui.pcFocus ?? 0, Math.max(0, rows.length - 1))
      if (g === 'up') ui.pcFocus = Math.max(0, at - 1)
      if (g === 'down') ui.pcFocus = Math.max(0, Math.min(rows.length - 1, at + 1))
      if (g === 'tap' && rows[at]) return void openPc(rows[at].key)
      return draw()
    }
    case 'bots': {
      // The root: every bot. Tap opens one (its Level 1), "+ 새 봇" asks for a name.
      const rows = botItems(ui)
      if (g === 'up') ui.botFocus = Math.max(0, ui.botFocus - 1)
      if (g === 'down') ui.botFocus = Math.min(rows.length - 1, ui.botFocus + 1)
      const row = rows[ui.botFocus]
      if (g === 'tap' && row?.kind === 'new') return startSpeak('botname')
      if (g === 'tap' && row?.kind === 'devices') return openDevices()
      if (g === 'tap' && row?.kind === 'editors') return openEditor()
      if (g === 'tap' && row?.kind === 'history') return act('hist:open')
      if (g === 'tap' && row) return switchBot(row.id)
      return draw()
    }
    case 'list': {
      const rows = homeItems(ui)
      if (g === 'up') ui.listFocus = Math.max(0, ui.listFocus - 1)
      if (g === 'down') ui.listFocus = Math.min(rows.length - 1, ui.listFocus + 1)
      const row = rows[ui.listFocus]
      if (g === 'tap' && row?.kind === 'closeall') {
        if (!ui.armed) {
          ui.armed = true
          return draw()
        }
        ui.armed = false
        return closeAllPast()
      }
      if (g === 'tap' && row) return open(row)
      return draw()
    }
    case 'full': {
      if (g === 'up') ui.page = Math.max(0, Math.min(ui.page, readerLast(ui)) - 1)
      if (g === 'down') ui.page = Math.min(readerLast(ui), ui.page + 1)
      // ● and ●● both go back to the screen it came from (an open question: ● answers it).
      if (g === 'tap') {
        if (onMain() && ui.approval) {
          ui.screen = 'convo'
          ui.focus = 0
          return draw()
        }
        return toOrigin()
      }
      return draw()
    }
    case 'botdel':
    case 'devices': {
      const list = buttons(ui)
      if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
      if (g === 'down') ui.focus = Math.min(list.length - 1, ui.focus + 1)
      if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
      return draw()
    }
    case 'editor': {
      const list = buttons(ui)
      if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
      if (g === 'down') ui.focus = Math.min(list.length - 1, ui.focus + 1)
      if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
      return draw()
    }
    case 'where': {
      const list = buttons(ui)
      if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
      if (g === 'down') ui.focus = Math.min(list.length - 1, ui.focus + 1)
      if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
      return draw()
    }
    case 'model': {
      const list = buttons(ui)
      if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
      if (g === 'down') ui.focus = Math.min(list.length - 1, ui.focus + 1)
      if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
      return draw()
    }
    case 'convo':
    case 'result':
    case 'status':
    case 'asks':
    case 'botset':
    case 'botoff':
    case 'wake':
    case 'wakerec':
    case 'stop':
    case 'session':
    case 'speak':
    case 'heard': {
      const list = buttons(ui)
      if (g === 'up') ui.focus = Math.max(0, ui.focus - 1)
      if (g === 'down') ui.focus = Math.min(list.length - 1, ui.focus + 1)
      if (g === 'tap' && list[ui.focus]) return act(list[ui.focus].action)
      return draw()
    }
  }
}

/** Back to the screen the reader or 설정 belongs to: the session, or the bot screen. */
function toOrigin(): void {
  if (!onMain() && ui.session) {
    ui.screen = 'session'
    ui.focus = 0
    ui.armed = false
    return draw()
  }
  toBot()
}

/** Root-page double tap: the system exit confirmation (mode 1), as Even Hub review requires. */
async function exitApp(): Promise<void> {
  // Nothing is stopped here: the owner may answer "no" and stay. (Leaving for real: main()'s exit event.)
  await sdk.shutDownPageContainer(1)
}

// ── Connection ───────────────────────────────────────────────────────────────────────────────
// No token: "pair". First try: "connecting", then "offline" on failure. A bridge lost while in use:
// "retry" with a countdown (RETRY_S), then "offline". The screen the owner was on is kept.
const RETRY_S = [2, 4, 8, 15, 30]
let countdown: ReturnType<typeof setInterval> | undefined
let everConnected = false

function setLink(link: Link, extra: Partial<Ui> = {}): void {
  ui.connected = false
  ui.link = link
  ui.focus = 0
  ui.armed = false
  Object.assign(ui, extra)
  draw()
}

function lost(): void {
  if (!ui.connected) return
  ui.attempt = 0
  scheduleRetry()
}

function scheduleRetry(): void {
  clearInterval(countdown)
  const n = (ui.attempt ?? 0) + 1
  if (n > RETRY_S.length) {
    phoneSettings()
    return setLink('offline')
  }
  let left = RETRY_S[n - 1]
  setLink('retry', { attempt: n, retryIn: left })
  countdown = setInterval(() => {
    ui.retryIn = Math.max(0, --left)
    draw()
    if (left <= 0) void connect()
  }, 1000)
}

async function connect(): Promise<void> {
  clearInterval(countdown)
  ui.host = client.settings.url
  if (!client.settings.token && !(await tryOtherLink())) {
    if (PUBLIC) showSetup(true)
    else phoneSettings()
    ui.error = undefined
    return setLink('pair')
  }
  const retrying = ui.link === 'retry'
  if (!retrying) setLink('connecting', { error: undefined })
  else {
    ui.retryIn = 0
    draw()
  }
  try {
    // Public: the token only goes to the PC this phone paired with (its bridge id).
    if (PUBLIC) {
      const bad = await checkBridge(client.settings.url, await linkId(activeLink()!))
      if (bad) {
        showSetup(true, bad)
        throw new Error(bad)
      }
    }
    await client.health()
    ui.connected = true
    everConnected = true
    if (PUBLIC) showSetup(false)
    ui.link = undefined
    ui.attempt = 0
    ui.error = undefined
    ui.focus = 0
    // Several bots (0.7.0): open the bot used last (a reconnect keeps the one that is open).
    const first = !client.bot && !singleBot
    const list = singleBot ? null : await client.bots().catch((err) => {
      if (/404|no route/.test(String(err))) singleBot = true
      return null
    })
    if (list) {
      await deviceState(list.device)
      ui.bots = list.bots.length ? list.bots : [GLASS]
      ui.canCreate = list.canCreate
      botSeen = new Map(ui.bots.map((b) => [b.id, { state: b.state, notice: b.notice?.turnId }]))
      ui.pc ??= hereKey()
      const want = first ? list.last : ui.bot.id
      if (!first && ui.bot.remote) {
        // A bot on another PC stays open over a reconnect; its card comes with the PC list.
        const pc = currentPc(ui)
        if (pc) ui.bots = pc.bots
      } else {
        const card = ui.bots.find((b) => b.id === want) ?? ui.bots[0]
        ui.bot = { id: card.id, name: card.name, default: card.default, group: card.group, remote: card.remote }
        client.bot = card.id
        ui.pc = hereKey()
      }
      if (first) diag('bot', { bot: ui.bot.id, start: true })
    }
    await syncMain()
    await refreshSessions()
    void loadSettings()
    void loadChat()
    void refreshMemory(true)
    void refreshPcs(true)
    if (ui.screen === 'bots' || ui.screen === 'pcs') draw()
    else if (isGroup(ui) && !['session', 'full', 'list', 'status', 'asks', 'botoff', 'botset', 'wake', 'wakerec'].includes(ui.screen)) ui.screen = 'result'
    else if (!ui.session || (ui.session.main && ['convo', 'result'].includes(ui.screen))) {
      ui.session = mainSession()
      ui.screen = ui.approval || ui.active ? 'convo' : 'result'
    }
    if (retrying) toast(tr('다시 연결됐어요'))
  } catch (err) {
    ui.error = errText(err)
    // A short drop is waited out; then another paired PC that answers takes over.
    if ((!retrying || (ui.attempt ?? 0) >= 3) && (await tryOtherLink())) {
      ui.link = undefined
      await connect()
      if (ui.connected) toast(tr('{0} 로 연결했어요', activeLink()?.name || 'PC'), 5000)
      return
    }
    if (retrying) return scheduleRetry()
    if (PUBLIC) {
      // A conversation is on the phone already: it stays, with how to connect again above it.
      if (!everConnected) showSetup(true)
    }
    else phoneSettings()
    setLink('offline')
  }
  draw()
}

function wirePhoneUi(settings: Settings): void {
  $<HTMLInputElement>('url').value = settings.url
  $<HTMLInputElement>('token').value = settings.token
  $('save').onclick = async () => {
    const url = pickBridgeUrl({ param: params.get('bridge'), saved: $<HTMLInputElement>('url').value.trim() })
    $<HTMLInputElement>('url').value = url
    client.settings = { url, token: $<HTMLInputElement>('token').value.trim() }
    await saveActive()
    await connect()
  }
  // iOS WebViews may not show the paste callout: read the clipboard on an explicit tap instead.
  $('paste').onclick = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (text) $<HTMLInputElement>('token').value = text
      else $('pair-msg').textContent = tr('클립보드가 비어 있어요')
    } catch {
      $('pair-msg').textContent = tr('붙여넣기를 쓸 수 없어요. 아래 연결 코드를 쓰세요.')
    }
  }
  // Pairing: a 6-digit code from the web chat (안경 앱 연결 코드) is traded for the token.
  $('pair-go').onclick = async () => {
    const code = $<HTMLInputElement>('pair-code').value.replace(/\D/g, '')
    if (code.length !== 6) return void ($('pair-msg').textContent = tr('6자리 코드를 넣으세요'))
    const url = pickBridgeUrl({ param: params.get('bridge'), saved: $<HTMLInputElement>('url').value.trim() })
    try {
      const res = await fetch(`${url}/pair/claim`, { method: 'POST', headers: { 'content-type': 'application/json', ...CLIENT_HEADER }, body: JSON.stringify({ code }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.token) throw new Error(json.error ?? `HTTP ${res.status}`)
      client.settings = { url, token: json.token }
      $<HTMLInputElement>('url').value = url
      $<HTMLInputElement>('token').value = json.token
      $<HTMLInputElement>('pair-code').value = ''
      await saveActive()
      $('pair-msg').textContent = tr('연결됐어요. 이 기기만의 토큰을 저장했습니다.')
      await connect()
    } catch (err) {
      $('pair-msg').textContent = tr('연결 코드 실패: {0}', err instanceof Error ? err.message : err)
    }
  }
  // 0.7.1: a code for a new device (only a connected device can make it).
  $('newcode').onclick = async () => {
    try {
      const { code, expiresIn } = await client.pairCode()
      $('codemsg').textContent = tr('새 기기 연결 코드: {0} {1} · {2}분 동안 한 번', code.slice(0, 3), code.slice(3), Math.round(expiresIn / 60))
    } catch (err) {
      $('codemsg').textContent = tr('코드 만들기 실패: {0}', errText(err))
    }
  }
}

/** A PC that can be taken off the list: registered on this phone directly, or off and known to the first PC. */
const extraLink = (p: MergedPc) => (p.kind === 'direct' ? links.slice(1).find((l) => l.id === p.link) : undefined)

function wirePhone(): void {
  setupPhone({
    ui, load, save, draw, isPublic: PUBLIC, version: VERSION,
    client: () => client,
    chatKey: () => `${active}|${ui.bot.id}`,
    singleBot: () => singleBot,
    following: () => following,
    send: (text, about, intent) => deliver(text, about, intent, { phone: true, stay: BUSY.has(ui.screen) }),
    answer, botOff, deleteBot, createBot, revokeDevice, refreshSessions, refreshBots, openPc,
    openBot: (id, pc) => switchBot(id, { picked: true }, pc ?? ui.pc),
    stop: () => client.stop(),
    canRemovePc: (p) => (extraLink(p) ? tr('이 폰에서 PC 빼기') : p.state === 'off' && !ownPc(p) && p.up ? tr('목록에서 지우기') : undefined),
    async removePc(p) {
      const extra = extraLink(p)
      if (extra) await removeLink(extra)
      else await linkClient(p.link).forgetPc(p.id)
      await refreshPcs(true)
    },
    // 1.0.8: the switch for a paired PC's limits lives on the hub that reaches it.
    pcLimits: async (p) => (await within(linkClient(p.link).pcLimits(), 12_000)).pcs.find((x) => x.id === p.id) ?? null,
    setPcLimits: (p, on) => within(linkClient(p.link).setPcLimits(p.id, on), 15_000),
    refreshPcs: () => refreshPcs(true),
    retry: () => {
      ui.link = undefined
      void connect()
    },
    repair: () => (PUBLIC ? showSetup(true) : phoneSettings()),
    mic: () => (wake ? micState(wake.view, wakeListening()) : undefined),
    micTap,
  })
}

/**
 * Settings precedence: URL `?bridge=` > saved settings (a saved loopback/private URL is ignored) >
 * DEFAULT_BRIDGE. See settings.ts. 0.7.1: a token is never taken from a URL, except `#token=`
 * together with a loopback `?bridge=` (the simulator scripts' throwaway fake bridge).
 */
async function resolveSettings(): Promise<Settings> {
  const hash = new URLSearchParams(location.hash.slice(1))
  const urlBridge = params.get('bridge')
  const urlToken = urlBridge && isLocal(urlBridge) ? hash.get('token') : null
  if (urlToken) await save('bridge_token', urlToken)
  if (hash.has('token') || params.has('token')) {
    const clean = new URL(location.href)
    clean.searchParams.delete('token')
    clean.hash = ''
    window.history.replaceState(null, '', clean.toString())
  }
  const url = pickBridgeUrl({ param: urlBridge, saved: await load('bridge_url'), origin: location.origin })
  if (!urlBridge) await save('bridge_url', url) // replaces a stale loopback value
  // Public: a token is only used together with the bridge id it was paired with.
  const token = urlToken ?? (await load('bridge_token'))
  return {
    url,
    token: PUBLIC && !(await load('bridge_id')) ? '' : token,
  }
}

/**
 * Glass also speaks on its own (a worker finished, …): the bridge stores those as "(Glass 알림)"
 * turns. While nothing runs, poll for them and show the newest one like a finished turn.
 */
async function main(): Promise<void> {
  sdk = await waitForEvenAppBridge()
  glasses = new Glasses(sdk)
  const settings = await resolveSettings()
  client = new BridgeClient(settings)
  client.poll = PUBLIC
  await loadLinks()
  ui.pcs = mergeNow()
  // Continuity: the saved history is readable before (and without) any connection.
  ui.memory = await loadMemory(load).catch(() => undefined)
  client.onUnauthorized = () => void unauthorized()
  wirePhoneUi(settings)
  wirePhone()
  if (PUBLIC) {
    translateDom()
    phonePaint()
    wireAddPc(addLink)
    await wireNotify()
    setupPublic({
      load, save,
      async use(url, token) {
        client.settings = { url, token }
        $<HTMLInputElement>('url').value = url
        $<HTMLInputElement>('token').value = token
        // The setup card is about the PC paired first.
        active = 'main'
        ui.pc = hereKey()
        client.bot = ''
        await saveActive()
        await connect()
      },
      token: () => client.settings.token,
      microphone: (on) => glasses.microphone(on),
      onAudio: (fn) => glasses.onAudio(fn),
      idle: () => ui.connected && !voice && !['speak', 'heard', 'wakerec'].includes(ui.screen) && !ui.approval,
      speaking: () => !!voice && !voice.closed,
      changed: () => {
        // A glasses recording leaves `wakerec` when the final take is saved. Keep the
        // screen at the shared settings page; otherwise the finished screen would only
        // offer "그만하기" and trap the user there.
        if (wakeHere && !wake?.view.rec) wakeEnded()
        wakeUi()
        draw()
      },
      setup: phoneSetup,
      wake: wakeSpeak,
    })
  }
  glasses.onGesture((g) => void onGesture(g))
  glasses.onAudio(onAudio)
  // The app is left (the glasses' exit dialog, another app): nothing records or listens for the phrase.
  glasses.onLeave((gone) => {
    diag('leave', { gone })
    void wake?.away(gone)
  })
  window.addEventListener('pagehide', () => void wake?.away(true))
  window.addEventListener('pageshow', () => void wake?.away(false))
  // A recording started on the phone ends when its page goes; one started on the glasses goes on (phone in the pocket).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !wakeHere) void wake?.cancel()
  })
  // Hook for scripted demos and debugging from the WebView inspector.
  Object.assign(window, { g2: { ui, sendText, open, draw } })
  // Design mockups (simulator only): `?fixture=extra-8-result` draws a fixed state, no bridge.
  const fixture = params.get('fixture')
  if (fixture) {
    const { extraScreens, phoneScreens, phoneStatus, phoneTurns } = await import('./fixtures')
    // No bridge: 작업 현황 is the fixture's (`&notice=open|folded|closed`; `,loading`: it never comes; `,failed`: only
    // the first read works).
    const notice = (params.get('notice') ?? '').split(',')
    let reads = 0
    client.botStatus = notice.includes('loading') ? () => new Promise(() => {})
      : async () => {
        if (notice.includes('failed') && reads++) throw new Error('Failed to fetch')
        return structuredClone(phoneStatus)
      }
    const promo = fixture.startsWith('promo-') ? (await import('./promo-fixtures.ts')).promoScreens()[fixture] : undefined
    Object.assign(ui, extraScreens[fixture] ?? phoneScreens[fixture] ?? promo ?? {})
    for (const m of notice) phoneNoticeMode(m)
    // `phone-*`: the phone's conversation as if read from the bridge.
    if (phoneTurns[fixture]) Object.assign(chatLog(), { turns: structuredClone(phoneTurns[fixture]), listed: true })
    // `&phone=chat|sessions|session:<id>|…`: that part of the phone page (screenshots; phone.ts phoneShow).
    const phone = params.get('phone')
    draw()
    if (params.has('phone_devices')) void phoneDevices(false, ui.devices ?? [])
    if (phone) phoneShow(phone)
    return
  }
  ui.toast = `${APP_NAME} ${VERSION}`
  draw()
  diagFlush = startDiag(
    (entries) => (ui.connected ? client.clientLog(entries) : Promise.reject(new Error('offline'))),
    () => ({
      v: VERSION, screen: lastScreen, connected: ui.connected, n: ui.sessions.length,
      cards: ui.sessions.map((s) => `${s.id.slice(0, 12)}=${s.state}`).join(','), approval: ui.approval?.id ?? null,
      active: ui.active, following, sessionsBytes: lastSessionsBytes, hidden: document.hidden,
    }),
  ).flushSoon
  diag('start', { v: VERSION, ua: navigator.userAgent.slice(0, 80) })
  window.addEventListener('error', (e) => diag('js-error', { err: String(e.message).slice(0, 120) }))
  window.addEventListener('unhandledrejection', (e) => diag('js-reject', { err: String(e.reason).slice(0, 120) }))
  await connect()
  // The version stays in the footer for a few seconds after start so the owner can see which build runs.
  setTimeout(() => {
    if (ui.toast === `${APP_NAME} ${VERSION}`) {
      ui.toast = undefined
      draw()
    }
  }, 6000)
  // Keep the session list fresh (Glass's workers change state on their own).
  setInterval(() => {
    if (ui.connected && ui.screen !== 'speak' && ui.screen !== 'heard') {
      void refreshSessions()
      void refreshBots()
      void refreshPcs()
      refreshModel()
      phoneTick()
    }
  }, 5000)
}

void main()

// ── Saved history (Continuity) ────────────────────────────────────────────────────────────────
let memoryAt = 0
/** Fetches the bridge's snapshot and keeps it on the phone (at most every minute unless forced). */
async function refreshMemory(force = false): Promise<void> {
  if (!ui.connected || (!force && Date.now() - memoryAt < 60_000)) return
  memoryAt = Date.now()
  try {
    const snap = await client.memorySnapshot()
    if (!snap?.bots) return
    await saveMemory(save, snap)
    ui.memory = await loadMemory(load) ?? snap
    if (ui.screen === 'bots') draw()
  } catch (err) {
    diag('memory', { error: String(err).slice(0, 120) }) // 404: Continuity is off on this bridge
  }
}

let historyFrom: ScreenId = 'bots'
function history(cmd: string): void {
  if (cmd === 'open') {
    if (ui.screen !== 'history') historyFrom = ui.screen
    ui.history = { level: 'bots' }
    ui.screen = 'history'
    ui.focus = 0
  } else if (cmd.startsWith('bot:')) {
    ui.history = { level: 'sessions', bot: cmd.slice(4) }
    ui.focus = 0
  } else if (cmd.startsWith('read:')) {
    ui.history = { ...ui.history!, level: 'read', session: cmd.slice(5) }
    ui.page = 0
  } else if (cmd === 'back') {
    const h = ui.history
    if (h?.level === 'read') {
      ui.history = { level: 'sessions', bot: h.bot }
      ui.focus = Math.max(0, historyBot(ui)?.sessions.findIndex((x) => x.id === h.session) ?? 0)
    } else if (h?.level === 'sessions') {
      ui.history = { level: 'bots' }
      ui.focus = Math.max(0, ui.memory?.bots.filter((b) => b.sessions.length).findIndex((b) => b.id === h.bot) ?? 0)
    } else {
      ui.history = undefined
      ui.screen = ui.connected ? 'bots' : historyFrom
      ui.focus = 0
    }
  }
  draw()
}
