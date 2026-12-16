// Orca Items in "Needs you": a bot's work items that wait on the owner's decision, shown in
// the same 확인 필요 list as the sessions that ask.
//
// Reading: `orca bot item list --bot <bot> --status needs-you --json`, on the hub or on a paired
// server (`--environment`). Answering: Orca has no command that writes the OWNER's answer into an
// item. `item comment` / `item set` speak as the calling bot, so they are never used here. The answer
// goes to the owning bot as the owner's own chat message (turns.ts answerItem); the bot changes its
// item itself. A computer that only exposes its bots (`client`) gives no items at all.

import { parse, type OrcaRunner } from './adapters/orca.ts'
import { parseQuestion } from './confirm.ts'
import { T } from './lang.ts'
import { HttpError, type ItemRef, type SessionInfo } from './types.ts'

export interface ItemOption { label: string; detail?: string }
export interface ItemDecision { question: string; options: ItemOption[]; recommended?: number; multi?: boolean }

/** One item that waits on the owner. */
export interface OwnerItem {
  /** `item:<uid>:<eventId of the question>`: another question on the same item is another id. */
  id: string
  uid: string
  number: number
  title: string
  description?: string
  doneMeans?: string
  /** The bot's words that ask, as Orca keeps them (options included). */
  text: string
  /** One line of it. */
  gist: string
  decisions: ItemDecision[]
  images: string[]
  snoozedUntil?: number
  updatedAt?: number
}

const MAX_ITEMS = 50
const MAX_TEXT = 8000
const MAX_ABOUT = 1500
const TTL_MS = 15_000
/** The first read of a bot's items holds its list up at most this long. */
const FIRST_WAIT_MS = 2500
/** A failing read keeps the last known items this long. */
const KEEP_MS = 5 * 60_000
/** An older Orca is asked again after this long (it may have been updated). */
const UNSUPPORTED_MS = 10 * 60_000
/** An answered item the bot did not touch is shown again after this long. */
const ANSWERED_MS = 10 * 60_000

const flat = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const why = (err: unknown) => String(err instanceof Error ? err.message : err).replace(/\s+/g, ' ').slice(0, 200)
const time = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : undefined
}

export const isItemId = (id: string) => id.startsWith('item:')

/** Reads one row of `item list`; null for anything that is not an item waiting on the owner. */
export function readItem(raw: any): OwnerItem | null {
  if (!raw || typeof raw !== 'object' || String(raw.status ?? '').replace('-', '_') !== 'needs_you') return null
  const number = Number(raw.number)
  const uid = str(raw.uid) || (Number.isFinite(number) ? String(number) : '')
  if (!uid) return null
  const q = raw.question && typeof raw.question === 'object' ? raw.question : {}
  const title = flat(str(raw.title)) || T('제목 없는 항목', 'Untitled item')
  const text = str(q.text).slice(0, MAX_TEXT)
  const decisions: ItemDecision[] = (Array.isArray(q.decisions) ? q.decisions : []).map((d: any): ItemDecision => {
    const replies = (Array.isArray(d?.replies) ? d.replies : []).filter((r: any) => str(r?.label))
    const recommended = replies.findIndex((r: any) => r.recommended === true)
    return {
      question: flat(str(d?.question)) || title,
      options: replies.map((r: any) => ({ label: flat(str(r.label)), ...(str(r.detail) ? { detail: flat(str(r.detail)) } : {}) })),
      ...(recommended >= 0 ? { recommended } : {}), ...(d?.multi === true ? { multi: true } : {}),
    }
  }).filter((d: ItemDecision) => d.options.length > 0)
  if (!decisions.length && text) {
    // An item asked in plain words: the choices are read from them, like a chat reply's.
    const ask = parseQuestion(text)
    if (ask) decisions.push({ question: flat(ask.question), options: ask.options.map((label) => ({ label })), ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}) })
  }
  const lines = text.split('\n').map(flat).filter(Boolean)
  const snoozedUntil = time(raw.snoozedUntil)
  const updatedAt = time(raw.lastActivityAt) ?? time(raw.updatedAt)
  return {
    id: `item:${uid}:${str(q.eventId) || `v${raw.version ?? 0}`}`, uid, number, title,
    ...(str(raw.description) ? { description: str(raw.description) } : {}), ...(str(raw.doneMeans) ? { doneMeans: str(raw.doneMeans) } : {}),
    text, decisions,
    gist: (decisions.length === 1 && decisions[0].question) || flat(str(q.gist)) || lines.findLast((l) => l.endsWith('?')) || decisions[0]?.question || lines[0] || title,
    images: (Array.isArray(q.images) ? q.images : []).map((i: any) => str(i?.name)).filter(Boolean),
    ...(snoozedUntil ? { snoozedUntil } : {}), ...(updatedAt ? { updatedAt } : {}),
  }
}

/** The question without its list of options (the buttons show those), for a reader. */
function body(i: OwnerItem): string {
  let text = i.text
  const first = i.decisions[0]
  if (first) {
    const lines = text.split('\n')
    const at = lines.findLastIndex((l) => flat(l.replace(/^\s*\d+\.\s+/, '')) === first.question)
    const inLine = text.lastIndexOf(first.question)
    if (at >= 0) text = lines.slice(0, at).join('\n')
    else if (inLine >= 0) text = text.slice(0, inLine)
  }
  return text
    // An attached file is a path on the bot's computer: its name is enough here.
    .replace(/^\s*@"?([^\n"]*[\\/][^\n"]*?)"?\s*$/gm, (_m, path: string) => `${T('첨부', 'Attached')}: ${path.split(/[\\/]/).at(-1)}`)
    .trim()
}

const REC = () => T(' (추천)', ' (recommended)')

/** What the item says, top to bottom; the question and its numbered options are the last lines. */
export function itemText(i: OwnerItem): string {
  const about = i.description && i.description.length > MAX_ABOUT ? i.description.slice(0, MAX_ABOUT).trimEnd() + '…' : i.description
  const parts = [
    `#${i.number} ${i.title}`, body(i),
    i.images.length ? `${T('사진', 'Pictures')}: ${i.images.join(', ')}` : '',
    i.doneMeans ? `${T('끝난 상태', 'Done means')}: ${i.doneMeans}` : '',
    about ? `${T('설명', 'About')}: ${about}` : '',
  ]
  const ask = `(${T(`Orca 항목 #${i.number} · 말로 답하세요`, `Orca item #${i.number} · answer in your own words`)})`
  const several = i.decisions.length > 1
  for (const [n, d] of i.decisions.entries()) {
    const detail = d.options.filter((o) => o.detail).map((o) => `· ${o.label}: ${o.detail}`)
    const rows = d.options.map((o, k) => `${several ? '· ' : `${k + 1}. `}${o.label}${k === d.recommended ? REC() : ''}`)
    if (several) parts.push([`${n + 1}/${i.decisions.length} ${d.question}`, ...d.options.map((o, k) => rows[k] + (o.detail ? `: ${o.detail}` : ''))].join('\n'))
    else parts.push(detail.join('\n'), [d.multi ? `${d.question} ${T('(여러 개 가능)', '(several allowed)')}` : d.question, ...rows].join('\n'))
  }
  // Without one list of options, a last line no client can mistake for a question with choices.
  if (i.decisions.length !== 1) parts.push(ask)
  return parts.filter(Boolean).join('\n\n')
}

/** The item as a row of a bot's session list (every client lists `answer` rows under 확인 필요). */
export function itemRow(i: OwnerItem): SessionInfo {
  const item: ItemRef = { number: i.number, decisions: i.decisions, body: [body(i), ...i.images.map((n) => `${T('사진', 'Picture')}: ${n}`)].filter(Boolean).join('\n') }
  return {
    id: i.id, name: i.title, state: 'answer',
    summary: i.decisions.length > 1 ? T(`질문 ${i.decisions.length}개 · ${i.gist}`, `${i.decisions.length} questions · ${i.gist}`) : i.gist, text: itemText(i), canDirect: true, item,
    ...(i.updatedAt ? { updatedAt: i.updatedAt } : {}),
  }
}

/** Letters and digits only: the same question typed twice differs in marks and spaces. */
const key = (t: string) => t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Does the chat ask what this item asks? */
export function sameQuestion(item: OwnerItem, chat: string): boolean {
  const a = key(chat)
  if (a.length < 4 || item.decisions.length > 1) return false // several questions: the chat asks at most one of them
  const own = [item.decisions[0]?.question ?? '', item.gist, ...item.text.split('\n').filter((l) => /\?\s*$/.test(l.trim()))].map(key)
  return own.some((b) => b === a || (Math.min(a.length, b.length) >= 10 && (b.includes(a) || a.includes(b))))
}

/** The items whose question is not already open in a chat on the same list. */
export function unasked(items: OwnerItem[], rows: SessionInfo[]): OwnerItem[] {
  const asked = rows.filter((s) => s.state === 'answer' && !s.test && !s.item).map((s) => s.summary)
  return items.filter((i) => !asked.some((q) => sameQuestion(i, q)))
}

/** A tapped "2. 유지", "2" or "2번" as the option's own words; anything else is the owner's. */
export function optionText(i: OwnerItem, text: string): string {
  const t = text.trim()
  if (i.decisions.length !== 1) return t
  const labels = i.decisions[0].options.map((o) => o.label)
  const plain = t.replace(/^\d{1,2}[.)]\s*/, '')
  const hit = labels.find((l) => l === t) ?? labels.find((l) => l === plain)
  if (hit) return hit
  const n = /^(\d{1,2})\s*(?:번|[.)])?$/.exec(t)?.[1]
  return (n && labels[Number(n) - 1]) || t
}

/** The owner's message to the bot that owns the item. */
export function answerMessage(i: OwnerItem, answer: string): string {
  const q = i.gist.length > 300 ? i.gist.slice(0, 299) + '…' : i.gist
  return T(
    `항목 답변 (#${i.number} 「${i.title}」): ${answer}\n\n질문: ${q}\n소유자가 Scinco 로 보낸 답이에요. Orca 의 이 항목은 아직 Needs you 예요. \`orca bot item show ${i.number}\` 로 확인하고, 답대로 이어서 한 뒤 항목 상태를 직접 바꿔 주세요.`,
    `Item answer (#${i.number} "${i.title}"): ${answer}\n\nQuestion: ${q}\nThe owner sent this answer with Scinco. The item is still in Needs you in Orca. Check it with \`orca bot item show ${i.number}\`, carry on as answered, and change the item's status yourself.`,
  )
}

export type Settled = 'running' | 'ok' | 'failed'

export interface ItemsOptions {
  ttlMs?: number
  firstWaitMs?: number
  now?: () => number
}

/** Boxes on one computer share a limit of commands at once and what is known about its Orca. */
interface Host { run: OrcaRunner; busy: number; queue: Array<() => void>; unsupportedAt?: number }

const UNSUPPORTED = /unknown (?:command|option|flag|method)|unrecognized|method[ _]not[ _]found|unsupported|not supported|incompatible|unknown_command/i
const AT_ONCE = 3

async function limited<R>(h: Host, job: () => Promise<R>): Promise<R> {
  if (h.busy >= AT_ONCE) await new Promise<void>((r) => h.queue.push(r))
  else h.busy++
  try {
    return await job()
  } finally {
    const next = h.queue.shift()
    if (next) next() // its place is handed over
    else h.busy--
  }
}

/** The items of the bots on one computer: `itemsOn(run)(bot)` is that bot's. */
export function itemsOn(run: OrcaRunner, o: ItemsOptions = {}): (bot: string) => OwnerItems {
  const host: Host = { run, busy: 0, queue: [] }
  const boxes = new Map<string, OwnerItems>()
  return (bot) => {
    let box = boxes.get(bot)
    if (!box) boxes.set(bot, (box = new OwnerItems(host, bot, o)))
    return box
  }
}

/** One bot's items that wait on the owner: cached, and never a reason for a list to fail or hang. */
export class OwnerItems {
  private host: Host
  private bot: string
  private o: ItemsOptions
  private items: OwnerItem[] = []
  private at = 0
  private goodAt = 0
  private failed = false
  private reading?: Promise<OwnerItem[]>
  /** Dropped (its computer went off) while a read was running: that read is not kept. */
  private epoch = 0
  private answers = new Map<string, { settled: () => Settled; doneAt?: number }>()
  private sending = new Set<string>()

  constructor(host: Host, bot: string, o: ItemsOptions = {}) {
    this.host = host
    this.bot = bot
    this.o = o
  }

  private now = () => this.o.now?.() ?? Date.now()

  private get unsupported(): boolean {
    return this.host.unsupportedAt !== undefined && this.now() - this.host.unsupportedAt < UNSUPPORTED_MS
  }

  /** Why the list may be missing items, one line; none when it was read. */
  get note(): string | undefined {
    if (this.unsupported) return T('이 PC 의 Orca 가 항목 읽기를 지원하지 않아요. Orca 를 업데이트하세요', 'The Orca on this PC cannot list items. Update Orca')
    if (this.failed) return T('Orca 항목을 지금 읽지 못했어요', 'Could not read the Orca items just now')
    return undefined
  }

  /** The items to show now: what is known, refreshed behind. Never throws. */
  async list(): Promise<OwnerItem[]> {
    if (!this.unsupported && this.now() - this.at > (this.o.ttlMs ?? TTL_MS)) {
      const read = this.read().catch(() => [])
      if (!this.at) {
        let t: NodeJS.Timeout | undefined
        await Promise.race([read, new Promise<void>((r) => (t = setTimeout(r, this.o.firstWaitMs ?? FIRST_WAIT_MS)))])
        clearTimeout(t)
      }
    }
    return this.open()
  }

  private open(): OwnerItem[] {
    const now = this.now()
    if (now - this.goodAt > KEEP_MS && this.failed) return []
    return this.items.filter((i) => !(i.snoozedUntil && i.snoozedUntil > now) && !this.isAnswered(i.id))
  }

  private isAnswered(id: string): boolean {
    if (this.sending.has(id)) return true
    const a = this.answers.get(id)
    if (!a) return false
    const s = a.settled()
    if (s === 'running') return true
    if (s === 'ok') {
      if (a.doneAt === undefined) {
        a.doneAt = this.now()
        this.at = Math.min(this.at, 1) // the bot had its say: read the list again
      }
      if (this.now() - a.doneAt < ANSWERED_MS) return true
    }
    this.answers.delete(id) // not delivered, or the bot left the item as it was
    return false
  }

  private read(): Promise<OwnerItem[]> {
    const epoch = this.epoch
    return (this.reading ??= limited(this.host, async () => {
      try {
        const r = parse(await this.host.run(['bot', 'item', 'list', '--bot', this.bot, '--status', 'needs-you', '--limit', String(MAX_ITEMS), '--json'], 10_000), 'bot item list')
        const items = (Array.isArray(r.items) ? r.items : []).map(readItem).filter((i): i is OwnerItem => !!i)
        this.host.unsupportedAt = undefined
        if (epoch !== this.epoch) return items
        this.items = items
        this.goodAt = this.now()
        this.failed = false
        return items
      } catch (err) {
        if (UNSUPPORTED.test(why(err))) {
          this.host.unsupportedAt = this.now()
          this.items = []
        } else this.failed = true
        throw err
      } finally {
        this.at = this.now()
      }
    }).finally(() => (this.reading = undefined)))
  }

  /** The item as Orca has it this moment, before an answer is sent: throws when that cannot be said. */
  private async check(id: string): Promise<OwnerItem> {
    await this.reading?.catch(() => {}) // a read from before the tap is not proof
    let items: OwnerItem[]
    try {
      items = await this.read()
    } catch (err) {
      throw new HttpError(502, T(`Orca 항목을 확인하지 못해 답을 보내지 않았어요: ${why(err)}`, `Could not check the Orca item, so nothing was sent: ${why(err)}`))
    }
    const hit = items.find((i) => i.id === id)
    if (hit) return hit
    const uid = id.slice(0, id.lastIndexOf(':') + 1)
    throw new HttpError(409, items.some((i) => i.id.startsWith(uid))
      ? T('그사이 질문이 바뀌었어요. 다시 읽고 답하세요', 'The question has changed. Read it again before you answer')
      : T('이미 처리된 항목이에요. 답을 보내지 않았어요', 'This item is already handled. Nothing was sent'))
  }

  /** Sends one answer: only to the question still open in Orca, and only once. */
  async answer<R>(id: string, send: (item: OwnerItem) => Promise<{ result: R; settled: () => Settled }>): Promise<R> {
    if (this.isAnswered(id)) throw new HttpError(409, T('이미 답을 보냈어요. 봇이 처리하는 중이에요', 'Already answered. The bot is on it'))
    this.sending.add(id)
    try {
      const { result, settled } = await send(await this.check(id))
      this.answers.set(id, { settled })
      return result
    } finally {
      this.sending.delete(id)
    }
  }

  /** The owner answered the same question in the chat: the item waits for the bot, not for the owner. */
  answeredInChat(question: string, settled: () => Settled): void {
    for (const i of this.items) if (sameQuestion(i, question)) this.answers.set(i.id, { settled })
  }

  /** Its computer went off: what it asked is not answerable from here. */
  drop(): void {
    this.epoch++
    this.items = []
    this.at = 0
    this.failed = false
  }
}
