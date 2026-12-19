// The phone page's conversation as data: the turns of one bot (GET /turns, then /summary?turn= for each, both as old as
// the bridge itself), what streams in for the running one, and messages on their way. phone.ts draws the items.
// No DOM, no network here.

import type { BridgeEvent } from './bridge-client.ts'
import { isDangerous, riskyOption, type Done } from './screens.ts'
import { LANG, t as tr } from './i18n.ts'
import { META, type Approval, type SummaryView } from './view.ts'

/** "한 일 3단계" (phone) and "작업 중 · 3단계" (glasses): English has a singular, "1 step". */
export const doneSteps = (n: number) => tr(n === 1 ? '한 일 1단계' : '한 일 {0}단계', n)
export const workingSteps = (n: number) => tr(n === 1 ? '작업 중 · 1단계' : '작업 중 · {0}단계', n)

export type TurnStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface AskPart { k: 'ask'; ask: Approval; answer?: string; closed?: boolean }
export type Part = { k: 'text' | 'tool' | 'me' | 'error'; text: string } | AskPart

export interface ChatTurn {
  id: string
  prompt: string
  /** When it started (the PC's clock); unknown for a turn that just began. */
  at?: number
  status: TurnStatus
  text: string
  files: string[]
  tests: { passed: number; failed: number } | null
  /** What streamed in while this page followed it. */
  parts: Part[]
  /** `text` is here (finished turns: from /summary or the stream's end). */
  loaded: boolean
}

export interface TurnRow { turnId: string; prompt: string; status: string; startedAt?: number }
export interface Pending { id: number; text: string; state: 'sending' | 'failed'; error?: string }

/** Finished turns loaded at once (opening a bot, "이전 대화 보기"). */
export const PAGE = 8

/** "(Scinco 알림)": the bot spoke on its own, nobody asked. */
export const isNotice = (prompt: string) => /^\(.*\)$/.test(prompt.trim())
const statusOf = (s: string): TurnStatus => (s === 'running' || s === 'failed' || s === 'cancelled' ? s : 'completed')

export class ChatLog {
  turns: ChatTurn[] = []
  pending: Pending[] = []
  /** The bridge's list was read at least once. */
  listed = false
  /** How many of the newest turns are shown. */
  shown = PAGE
  private seq = 0

  get(id: string): ChatTurn | undefined {
    return this.turns.find((t) => t.id === id)
  }

  /** The page follows this turn from its first event on (also again after a lost connection). */
  begin(id: string, prompt = ''): ChatTurn {
    let t = this.get(id)
    if (!t) this.turns.push((t = { id, prompt, status: 'running', text: '', files: [], tests: null, parts: [], loaded: false }))
    if (prompt) t.prompt = prompt
    Object.assign(t, { status: 'running', parts: [], text: '', loaded: false })
    return t
  }

  event(ev: BridgeEvent): void {
    const t = this.get(ev.turnId) ?? this.begin(ev.turnId)
    const last = t.parts.at(-1)
    switch (ev.type) {
      case 'delta':
        if (last?.k === 'text') last.text += ev.text
        else t.parts.push({ k: 'text', text: ev.text })
        break
      case 'tool':
        // What the owner sent into a running turn comes back as this tool line (bridge steer()).
        if (/^(지시 전달|Instruction)$/.test(ev.name) && ev.detail) t.parts.push({ k: 'me', text: ev.detail })
        else t.parts.push({ k: 'tool', text: ev.name === 'auto-approve' ? tr('자동허용 {0}', ev.detail ?? '') : `${ev.name}${ev.detail ? ` ${ev.detail}` : ''}` })
        break
      case 'approval_request':
        if (!t.parts.some((p) => p.k === 'ask' && p.ask.id === ev.id)) {
          t.parts.push({ k: 'ask', ask: { id: ev.id, summary: ev.summary, command: ev.command, choices: ev.choices, options: ev.options, recommended: ev.recommended, test: ev.test } })
        }
        break
      case 'approval_resolved': {
        const p = t.parts.find((x): x is AskPart => x.k === 'ask' && x.ask.id === ev.id)
        // What the policy allowed by itself is only a step.
        if (p && ev.by === 'policy') t.parts = t.parts.filter((x) => x !== p)
        else if (p) Object.assign(p, { closed: true, answer: ev.by === 'timeout' ? tr('답이 없어 넘어갔어요') : (ev.option ?? (ev.choice === 'deny' ? tr('거부') : tr('허용'))) })
        break
      }
      case 'error':
        t.parts.push({ k: 'error', text: String(ev.message ?? '') })
        break
      case 'done': {
        const streamed = t.parts.flatMap((p) => (p.k === 'text' ? [p.text] : [])).join('\n')
        t.status = statusOf(String(ev.status))
        t.text = typeof ev.text === 'string' && ev.text ? ev.text : streamed
        t.files = ev.facts?.changedFiles ?? []
        t.tests = ev.facts?.tests ?? null
        t.loaded = true
        for (const p of t.parts) if (p.k === 'ask') p.closed = true
        break
      }
    }
  }

  /** The bridge's list: its order, with turns it has forgotten kept where they were. `live`: the turn being followed. */
  list(rows: TurnRow[], live?: string | null): void {
    this.listed = true
    const out: ChatTurn[] = rows.map((r) => {
      const status = statusOf(r.status)
      const was = this.get(r.turnId)
      if (!was) return { id: r.turnId, prompt: r.prompt, at: r.startedAt, status, text: '', files: [], tests: null, parts: [], loaded: false }
      was.prompt = r.prompt || was.prompt
      was.at = r.startedAt ?? was.at
      // It ended while nothing was followed (a lost connection): its text comes from /summary.
      if (was.status === 'running' && was.id !== live) Object.assign(was, { status, loaded: false })
      return was
    })
    let after = -1
    for (const t of this.turns) {
      const i = out.indexOf(t)
      if (i >= 0) after = i
      else out.splice(++after, 0, t)
    }
    this.turns = out
  }

  summary(s: SummaryView): void {
    const t = this.get(s.turnId)
    if (!t || t.loaded) return
    const status = statusOf(s.status)
    Object.assign(t, { status, text: s.text ?? s.lines.join('\n'), files: s.changedFiles ?? [], tests: s.tests ?? null, loaded: status !== 'running' })
  }

  /** The shown turns whose text is still to be read, newest first. */
  missing(): string[] {
    return this.turns.slice(-this.shown).filter((t) => !t.loaded && t.status !== 'running').map((t) => t.id).reverse()
  }

  get more(): number {
    return Math.max(0, this.turns.length - this.shown)
  }

  send(text: string): Pending {
    const p: Pending = { id: ++this.seq, text, state: 'sending' }
    this.pending.push(p)
    return p
  }
  settle(p: Pending, error?: string): void {
    if (error === undefined) this.pending = this.pending.filter((x) => x !== p)
    else Object.assign(p, { state: 'failed', error })
  }
}

/** Something on the conversation, in order. `key` stays the same while it changes. */
export type Item = { key: string } & (
  | { k: 'me'; text: string; at?: number; pending?: Pending }
  | { k: 'bot'; text: string; live?: boolean; bad?: boolean; at?: number; files?: string[]; tests?: { passed: number; failed: number } }
  | { k: 'steps'; list: string[] }
  /** The bot is at it (typing): a short line; what it ran so far (`list`) opens under it. */
  | { k: 'work'; text: string; list?: string[] }
  | { k: 'ask'; ask: Approval; open: boolean; answer?: string }
  | { k: 'note' | 'error'; text: string }
  | { k: 'retry'; prompt: string }
  | { k: 'loading' }
)

export interface Now {
  /** The question that is open now (none: every question shown is past). */
  approval?: Approval
  /** The bot works. */
  active: boolean
  lastTool?: string
}

/** The streamed reply as the app keeps it (text with META lines) as parts: fixtures, bridges without /turns. */
export function partsOf(reply: string): Part[] {
  const out: Part[] = []
  for (const l of reply.split('\n')) {
    const last = out.at(-1)
    if (l.startsWith(META)) out.push({ k: 'tool', text: l.slice(1).trim() })
    else if (last?.k === 'text') last.text += `\n${l}`
    else if (l.trim()) out.push({ k: 'text', text: l })
  }
  return out
}

/** One turn out of what the glasses show, for when there is no list to read. */
export function turnOf(o: { prompt?: string; reply: string; active: boolean; done?: Done }): ChatTurn | null {
  const base = { id: 'now', files: [], tests: null, loaded: true }
  if (o.active) return { ...base, prompt: o.prompt ?? '', status: 'running', text: '', parts: partsOf(o.reply) }
  if (!o.done) return null
  return { ...base, prompt: o.done.prompt ?? '', status: o.done.status ?? 'completed', text: o.done.text, files: o.done.changedFiles ?? [], tests: o.done.tests ?? null, parts: [] }
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** The conversation from its turns: my message, what the bot asked, what it said, what it did. */
export function itemsOf(turns: ChatTurn[], pending: Pending[], now: Now): Item[] {
  const out: Item[] = []
  let asked = false
  turns.forEach((t, i) => {
    const id = t.id
    const newest = i === turns.length - 1
    const notice = isNotice(t.prompt)
    if (notice) out.push({ key: `${id}/n`, k: 'note', text: t.prompt.trim().slice(1, -1) })
    else if (t.prompt) out.push({ key: `${id}/p`, k: 'me', text: t.prompt, at: t.at })
    const ask = (p: AskPart, j: number) => {
      const open = p.ask.id === now.approval?.id
      asked ||= open
      out.push({ key: `${id}/${j}`, k: 'ask', ask: p.ask, open, ...(p.answer ? { answer: p.answer } : {}) })
    }
    if (t.status === 'running') {
      const steps: string[] = []
      t.parts.forEach((p, j) => {
        const key = `${id}/${j}`
        if (p.k === 'ask') ask(p, j)
        else if (p.k === 'tool') steps.push(p.text)
        else if (p.k === 'me' || p.k === 'error') out.push({ key, k: p.k, text: p.text })
        else if (p.text.trim()) out.push({ key, k: 'bot', text: p.text.trim(), live: newest && j === t.parts.length - 1 })
      })
      if (!now.approval) out.push({ key: `${id}/w`, k: 'work', text: steps.length ? workingSteps(steps.length) : tr('생각하고 있어요…'), ...(steps.length ? { list: steps } : {}) })
      return
    }
    // Finished: questions and my words stay where they were, then the answer; what it did folds into one quiet line under it.
    const steps = t.parts.flatMap((p) => (p.k === 'tool' || (p.k === 'text' && p.text.trim() && !squash(t.text).includes(squash(p.text))) ? [p.text.trim()] : []))
    t.parts.forEach((p, j) => {
      if (p.k === 'ask') ask(p, j)
      else if (p.k === 'me' || p.k === 'error') out.push({ key: `${id}/${j}`, k: p.k, text: p.text })
    })
    if (!t.loaded) return void out.push({ key: `${id}/l`, k: 'loading' })
    if (t.text.trim()) out.push({ key: `${id}/t`, k: 'bot', text: t.text.trim(), bad: t.status === 'failed', at: notice ? t.at : undefined, ...(t.files.length ? { files: t.files } : {}), ...(t.tests ? { tests: t.tests } : {}) })
    if (steps.length) out.push({ key: `${id}/s`, k: 'steps', list: steps })
    if (t.status === 'cancelled') out.push({ key: `${id}/c`, k: 'note', text: tr('작업을 멈췄어요') })
    else if (t.status === 'failed') out.push({ key: `${id}/f`, k: 'note', text: tr('작업이 실패했어요') })
    else if (!t.text.trim()) out.push({ key: `${id}/e`, k: 'note', text: tr('(응답 없음)') })
    if (t.status === 'failed' && newest && !now.active && !notice && t.prompt) out.push({ key: `${id}/r`, k: 'retry', prompt: t.prompt })
  })
  // The bridge says it works or asks before (or without) the turn's own events.
  if (now.approval && !asked) out.push({ key: `q/${now.approval.id}`, k: 'ask', ask: now.approval, open: true })
  else if (now.active && !now.approval && turns.at(-1)?.status !== 'running') out.push({ key: 'w', k: 'work', text: now.lastTool ? tr('작업 중') : tr('생각하고 있어요…'), ...(now.lastTool ? { list: [now.lastTool] } : {}) })
  for (const p of pending) out.push({ key: `m/${p.id}`, k: 'me', text: p.text, pending: p })
  return out
}

// ── One session's conversation ──────────────────────────────────────────────────────────────
/** The bridge gives a session's latest words only: what was said and sent while this page was open is kept here. */
export class SessionLog {
  list: Array<{ who: 'me' | 'bot'; text: string }> = []
  pending: Pending[] = []
  private heard = ''
  private seq = 0

  /** The session's words now. They replace its last ones, unless I said something in between. */
  update(text: string): void {
    if (!text || text === this.heard) return
    this.heard = text
    const last = this.list.at(-1)
    if (last?.who === 'bot') last.text = text
    else this.list.push({ who: 'bot', text })
  }
  send(text: string): Pending {
    const p: Pending = { id: ++this.seq, text, state: 'sending' }
    this.pending.push(p)
    return p
  }
  settle(p: Pending, error?: string): void {
    if (error !== undefined) return void Object.assign(p, { state: 'failed', error })
    this.pending = this.pending.filter((x) => x !== p)
    this.list.push({ who: 'me', text: p.text })
  }
  items(working: boolean): Item[] {
    return [
      ...this.list.map((x, i): Item => ({ key: `s/${i}`, k: x.who, text: x.text })),
      ...(working ? [{ key: 's/w', k: 'work' as const, text: tr('작업 중') }] : []),
      ...this.pending.map((p): Item => ({ key: `m/${p.id}`, k: 'me', text: p.text, pending: p })),
    ]
  }
}

// ── A question's buttons ────────────────────────────────────────────────────────────────────
export interface Choice { label: string; n?: number; rec?: boolean; arm: boolean; option?: string; choice: 'once' | 'deny' }

/** The numbered options, or allow / not now for a permission question without any. `arm`: runs on a second tap. */
export function choicesOf(a: Approval): Choice[] {
  if (a.options?.length) return a.options.map((o, i) => ({ label: o, n: i + 1, rec: i === a.recommended, arm: riskyOption(a, o), option: o, choice: 'once' }))
  return [{ label: tr('허용'), arm: isDangerous(a), choice: 'once' }, { label: tr('거부'), arm: false, choice: 'deny' }]
}

// ── Who speaks ──────────────────────────────────────────────────────────────────────────────
/** Whose side of the conversation an item is on: mine (right), the bot's (left), or the page's own (centered notes). */
export type Side = 'me' | 'bot' | 'page'
export function sideOf(it: Item): Side {
  if (it.k === 'me') return 'me'
  if (it.k === 'note' || it.k === 'loading' || it.k === 'retry') return 'page'
  return 'bot'
}

/** How long one sender's messages share one header (avatar, name, time). */
export const SAME_TIME = 5 * 60_000

/**
 * One item on the page. `lead`: it starts a run of one side (more room above it). `head`: it shows the sender's
 * avatar, name and time: where the sender changes, after a date line, or when the sender speaks again after a while.
 * `day`: a date line goes above it (the first item of a day whose time is known).
 */
export interface Row { item: Item; side: Side; lead: boolean; head: boolean; day?: number }

const timeOf = (it: Item): number | undefined => (it.k === 'me' || it.k === 'bot' ? it.at : undefined)
const dayKey = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export function groupsOf(items: Item[], gap = SAME_TIME): Row[] {
  let was: Side | '' = ''
  let day = ''
  let headAt: number | undefined
  return items.map((item) => {
    const side = sideOf(item)
    const at = timeOf(item)
    const lead = side !== was
    was = side
    const newDay = at !== undefined && dayKey(at) !== day
    if (newDay) day = dayKey(at)
    const late = at !== undefined && headAt !== undefined && at - headAt > gap
    const head = side !== 'page' && (lead || newDay || late)
    if (head || (at !== undefined && headAt === undefined)) headAt = at
    return { item, side, lead, head, ...(newDay ? { day: at } : {}) }
  })
}

const locale = () => (LANG === 'en' ? 'en-US' : 'ko-KR')
/** "오후 2:54" / "2:54 PM". */
export function clockOf(t: number): string {
  return new Date(t).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
}
/** A list's time: the clock today, the date before ("12월 17일" / "Dec 17"), with the year in another year. */
export function whenOf(t: number, now = Date.now()): string {
  const a = new Date(t)
  const b = new Date(now)
  if (a.toDateString() === b.toDateString()) return clockOf(t)
  return a.toLocaleDateString(locale(), { ...(a.getFullYear() !== b.getFullYear() ? { year: 'numeric' } : {}), month: LANG === 'en' ? 'short' : 'long', day: 'numeric' })
}
/** The date line: "12월 2일" / "December 2", with the year when it is not this year's. */
export function dayLabel(t: number, now = Date.now()): string {
  const year = new Date(t).getFullYear() !== new Date(now).getFullYear()
  return new Date(t).toLocaleDateString(locale(), { ...(year ? { year: 'numeric' } : {}), month: 'long', day: 'numeric' })
}

// ── Text in a reply ─────────────────────────────────────────────────────────────────────────
export interface Span { text: string; b?: boolean; code?: boolean }
export type Block =
  | { code: true; lang: string; text: string }
  | { code?: false; list: 'ul' | 'ol'; start: number; items: Span[][] }
  | { code?: false; list?: undefined; head?: boolean; spans: Span[] }

const BULLET = /^\s*[-*+•]\s+/
const NUMBER = /^\s*(\d{1,4})[.)]\s+/

/**
 * Markdown as far as a reply needs it: paragraphs, headings, lists, code blocks, **bold** and `code`.
 * Everything stays text: the page puts it into text nodes, never into HTML.
 */
export function blocksOf(text: string): Block[] {
  const out: Block[] = []
  let code: { lang: string; lines: string[] } | null = null
  let para: string[] = []
  let list: { list: 'ul' | 'ol'; start: number; items: string[] } | null = null
  const flushPara = () => {
    const s = para.join('\n').replace(/^\n+|\n+$/g, '')
    para = []
    if (s) out.push({ spans: spansOf(s) })
  }
  const flushList = () => {
    if (list) out.push({ list: list.list, start: list.start, items: list.items.map(spansOf) })
    list = null
  }
  const flush = () => (flushPara(), flushList())
  for (const l of text.replace(/\r\n?/g, '\n').split('\n')) {
    const fence = /^\s*```\s*(\S*)/.exec(l)
    if (fence && code) {
      out.push({ code: true, lang: code.lang, text: code.lines.join('\n') })
      code = null
      continue
    }
    if (fence) {
      flush()
      code = { lang: fence[1], lines: [] }
      continue
    }
    if (code) {
      code.lines.push(l)
      continue
    }
    if (/^\s*#{1,6}\s+\S/.test(l)) {
      flush()
      out.push({ head: true, spans: spansOf(l.replace(/^\s*#{1,6}\s+/, '')) })
      continue
    }
    const bullet = BULLET.exec(l)
    const number = bullet ? null : NUMBER.exec(l)
    if (bullet || number) {
      const kind = bullet ? 'ul' : 'ol'
      flushPara()
      if (list && list.list !== kind) flushList()
      list ??= { list: kind, start: number ? Number(number[1]) : 1, items: [] }
      list.items.push(l.slice((bullet ?? number)![0].length))
    } else if (list && l.trim() && /^\s{2,}\S/.test(l)) {
      // An indented line goes on with the item above it.
      list.items[list.items.length - 1] += `\n${l.trim()}`
    } else if (!l.trim()) {
      flush()
    } else {
      flushList()
      para.push(l)
    }
  }
  if (code) out.push({ code: true, lang: code.lang, text: code.lines.join('\n') })
  flush()
  return out
}

export function spansOf(s: string): Span[] {
  return s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).filter(Boolean).map((x) =>
    /^`[^`]+`$/.test(x) ? { text: x.slice(1, -1), code: true } : /^\*\*[^*]+\*\*$/.test(x) ? { text: x.slice(2, -2), b: true } : { text: x })
}
