// Even Realities glasses notifications and the Widget (docs/design/notifications.md).
//
// The Even app polls ONE fixed address (the relay) for every user; the relay asks this bridge. This
// file is the authority: which phone may ask (bindings), what happened (events), what each phone was
// already given (queue). The relay keeps no text.
//
//  - A binding belongs to one paired device. The phone page gets a random code over its own paired
//    connection and the Even app sends it with the Widget's data request, together with an opaque
//    recipient id. A code is tied to the first recipient that brings it; another one is refused and
//    the phone page gets a new code the next time it is open (a new pair of glasses, a reinstall).
//    Only hashes of both are kept. Cutting the device off ends its binding at once.
//  - Events are found by comparing the bots' turns and sessions with what was known at the last look.
//    A look happens when the phone asks (at most one per few seconds): no phone asks, no work.
//  - An event leaves the queue when the Even app acknowledges its id, the owner saw it in the app, the
//    question was answered, the session went on, or it is too old.
//  - The Even app drops its pending acknowledgements after any valid answer, also the relay's "nothing
//    new" while this PC was off. Such an event would be offered for ever and block the rest: after a
//    few offers without an acknowledgement it goes behind the others.

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile } from './platform.ts'
import { redact } from './continuity/redact.ts'
import { HttpError, type SessionInfo } from './types.ts'
import type { Tightest } from './usage.ts'

export type Kind = 'answer' | 'failed' | 'done' | 'report'
export const KINDS: readonly Kind[] = ['answer', 'failed', 'done', 'report']
type Lang = 'ko' | 'en'

const RANK: Record<Kind, number> = { answer: 0, failed: 1, report: 2, done: 3 }
const HOUR = 3600_000
/** How long an event is worth showing. A question stays as long as it is open, at most this long. */
export const TTL: Record<Kind, number> = { answer: 12 * HOUR, failed: 3 * HOUR, done: 2 * HOUR, report: 2 * HOUR }
export const MAX_EVENTS = 60
/** Characters of a Widget row's text: the relay wraps it into the expanded view's 8 lines (about 29 Hangul each). */
export const WIDGET_LINE = 240
/** Rows the Widget gets: the card's board has a line per work (8); the relay counts the rest. */
export const WIDGET_ROWS = 12
/** The most other PCs' limits one view carries (relay/worker.js reads as many). */
export const WIDGET_PCS = 8
/** A look this long after the one before cannot say when a work started. */
const SINCE_GAP = 10 * 60_000
/** This many finished / reported at once become one notification. */
export const DIGEST_FROM = 3
/** Offers without an acknowledgement before an event goes behind the others. */
export const OFFERS = 3
const MAX_IDS = 64 // receivedIds per request (the Even app's limit)
const FRESH_MS = 5000

const WORDS = {
  ko: {
    answer: '확인 필요', failed: '실패', done: '완료', report: '보고', many: (n: number) => `새 소식 ${n}건`,
    command: (p: string) => `명령을 실행해도 될지 물어요${p ? ` (${p})` : ''}`, nothing: '앱에서 자세히 볼 수 있어요', working: '작업 중',
  },
  en: {
    answer: 'Needs your answer', failed: 'Failed', done: 'Done', report: 'Report', many: (n: number) => `${n} updates`,
    command: (p: string) => `Asks to run a command${p ? ` (${p})` : ''}`, nothing: 'Open the app for details', working: 'Working',
  },
} as const

/** What one turn of a bot's conversation means for the owner (TurnManager.news). */
export interface TurnNews {
  /** Unique for this turn's question or ending. */
  key: string
  kind: Kind
  at: number
  text: string
  /** The question is about running this command: never shown, only its program name. */
  command?: string
}

/** One bot (its conversation and sessions), one group of sessions, or one other PC. */
export interface NotifySource {
  /** `?bot=` of the clients. */
  ref: string
  name: string
  /** Set for another PC. */
  pc?: string
  news?: () => TurnNews[]
  /** The bot's own row, for the Widget. */
  main?: () => SessionInfo
  /** Session id of this conversation on its PC, when its sessions list it too. */
  chatId?: () => string | undefined
  sessions?: () => Promise<SessionInfo[]>
}

export interface NotifyEvent {
  id: string
  key: string
  kind: Kind
  /** Where it is: the bot and the session (`main` = the bot's conversation). */
  ref: string
  session: string
  title: string
  text: string
  command?: string
  pc?: string
  /** When it happened, and when the bridge noticed (a phone only gets what came after it was bound). */
  at: number
  seen: number
}

interface Digest { id: string; of: string[]; at: number }

interface Binding {
  device: string
  /** sha256 of the code and of the recipient id. */
  code: string
  recipient?: string
  /** Another recipient brought this code: the phone page must fetch a new one. */
  conflict?: boolean
  lang: Lang
  kinds: Kind[]
  /** Other PCs this phone is paired with directly: they speak for themselves. */
  peers: string[]
  since: number
  polled?: number
  /** Event ids this phone is done with (acknowledged or seen). */
  gone: string[]
  digests: Digest[]
}

/** `since`: when it started working, when a look saw that happen (not on the first look, not after a long gap). */
interface Known { state: SessionInfo['state']; sig: string; at: number; seen: number; since?: number }

interface Saved { bindings: Binding[]; events: NotifyEvent[]; known: Record<string, Known>; keys: string[]; looked: number; ok: Record<string, number> }

export interface Offer { id: string; title: string; description: string; kind: Kind; at: number; tier: number }
/**
 * One work on the Widget's board. `at`: its latest change; `since`: when it started working, when known;
 * `bot`: whose it is; `pc`: the other PC it runs on (relay/worker.js widgetFields).
 */
export interface WidgetRow { state: SessionInfo['state']; title: string; line: string; at: number; since?: number; bot?: string; pc?: string }
/**
 * `now`: this PC's clock, so the relay's "12분" does not depend on its own. `limit` (1.0.6): what is left of
 * this PC's AI accounts in use, the tightest trusted window (usage.ts ownLimit); absent when unknown. `limits`
 * (1.0.7): the same for each PC this one reaches that sent its own (pcs.ts widgetLimits), named; a relay from
 * before ignores it, and `limit` never holds another PC's number (that relay would put this PC's name on it).
 */
export interface WidgetView {
  lang: Lang; pc: string; now: number; counts: { answer: number; working: number; done: number }; rows: WidgetRow[]
  limit?: Tightest; limits?: Array<Tightest & { pc: string }>
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const pcKey = (name: string) => name.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
const newId = () => 'n' + randomBytes(12).toString('hex')

/** Secrets that the repository rules let through because they are short, or that no rule names. */
const NAMED = /((?:password|passwd|passphrase|secret|token|api[ _-]?key|credentials?|비밀번호|암호|토큰|비밀\s*키)["']?\s*(?:[:=]|\bis\b|은|는)\s*["']?)[^\s"',]+/gi
const RANDOM = /[A-Za-z0-9+/_=-]{24,}/g
const mixed = (s: string) => [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(s)).length === 3

/** One plain line for the glasses: no markdown, no secrets, at most `max` characters. */
export function cleanLine(text: string, max = 160): string {
  const plain = redact(text)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/<\/?[a-z][^>\n]*>/gi, ' ')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*[-=*_|: ]{3,}\s*$/gm, ' ')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/[*`|]/g, '')
  const masked = plain
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(NAMED, '$1***')
    .replace(RANDOM, (s) => (mixed(s) ? '***' : s))
    .replace(/\[REDACTED[A-Z_]*\]/g, '***')
  const line = masked.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  const chars = [...line]
  return chars.length <= max ? line : chars.slice(0, max - 1).join('').trimEnd() + '…'
}

/** The program of a command, when it is a plain word ("git"); never its arguments. */
const program = (command: string) => /^\s*([a-z][a-z0-9_.-]{0,20})(?=\s|$)/i.exec(command)?.[1] ?? ''

/** The same wait for at most `ms`; undefined when it takes longer or fails. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([p, new Promise<undefined>((r) => (timer = setTimeout(() => r(undefined), ms)))])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export interface NotifyOptions {
  sources: () => Promise<NotifySource[]>
  /** Is this paired device still allowed? */
  device: (id: string) => boolean
  /** The relay's name for this bridge; part of the code, so the relay knows whom to ask. */
  bridgeId?: string
  pcName: () => string
  /** notify.json: bindings (hashes), the queue, what was known. Mode 600. */
  file?: string
  now?: () => number
  /** Longest wait for one source, and for a whole look before answering with what is known. */
  sourceMs?: number
  lookMs?: number
  /** What is left of this PC's AI account for the Widget (1.0.6); undefined when not known or too old. */
  limit?: () => Promise<Tightest | undefined>
  /** 1.0.7: the same for the other PCs this one reaches, each with its name. */
  limits?: () => Promise<Array<Tightest & { pc: string }>>
}

export class Notifier {
  private o: NotifyOptions
  private s: Saved
  /** Offers per binding and event since the bridge started. */
  private offers = new Map<string, number>()
  private rows: Array<{ source: NotifySource; row: SessionInfo }> = []
  private at = 0
  private running?: Promise<void>

  constructor(o: NotifyOptions) {
    this.o = o
    this.s = { bindings: [], events: [], known: {}, keys: [], looked: 0, ok: {} }
    if (o.file && existsSync(o.file)) {
      try {
        const j = JSON.parse(readFileSync(o.file, 'utf8')) as Partial<Saved>
        this.s = { bindings: j.bindings ?? [], events: j.events ?? [], known: j.known ?? {}, keys: j.keys ?? [], looked: j.looked ?? 0, ok: j.ok ?? {} }
      } catch (err) {
        console.warn(`could not load ${o.file}: ${err}`)
      }
    }
  }

  private now = () => this.o.now?.() ?? Date.now()

  private save(): void {
    if (!this.o.file) return
    try {
      writeFileSync(this.o.file + '.tmp', JSON.stringify(this.s), { mode: 0o600 })
      replaceFile(this.o.file + '.tmp', this.o.file)
    } catch (err) {
      console.warn(`could not save ${this.o.file}: ${err}`)
    }
  }

  // ── Bindings ──────────────────────────────────────────────────────────────────────────────

  /** Drops the bindings of devices that were cut off (and the queue once nobody is left). */
  prune(): void {
    const left = this.s.bindings.filter((b) => this.o.device(b.device))
    if (left.length === this.s.bindings.length) return
    this.s.bindings = left
    if (!left.length) Object.assign(this.s, { events: [], known: {}, keys: [], looked: 0, ok: {} })
    this.save()
  }

  /**
   * The phone page (a paired device) sets up or refreshes its binding. Its `code` stays when it is
   * still good; else it gets a new one and the old one stops working.
   */
  async bind(device: string, want: { code?: unknown; lang?: unknown; kinds?: unknown; peers?: unknown }): Promise<{ code: string; kinds: Kind[]; bound: boolean; polled: number | null }> {
    if (!this.o.bridgeId) throw new HttpError(409, 'this bridge has no relay address')
    this.prune()
    let b = this.s.bindings.find((x) => x.device === device)
    const lang: Lang = want.lang === 'ko' ? 'ko' : 'en'
    const kinds = Array.isArray(want.kinds) ? KINDS.filter((k) => (want.kinds as unknown[]).includes(k)) : b?.kinds ?? [...KINDS]
    const peers = Array.isArray(want.peers) ? want.peers.filter((p): p is string => typeof p === 'string').slice(0, 20).map((p) => pcKey(p.slice(0, 120))) : b?.peers ?? []
    const secret = typeof want.code === 'string' ? this.secretOf(want.code) : null
    const good = !!b && !b.conflict && !!secret && sha(secret) === b.code
    let code = good ? (want.code as string) : ''
    if (!good) {
      // What is there now is on the phone's screen already: only what comes after this counts.
      await this.look()
      const fresh = randomBytes(32).toString('base64url')
      code = `${this.o.bridgeId}.${fresh}`
      const next: Binding = { device, code: sha(fresh), lang, kinds, peers, since: this.now(), gone: [], digests: [] }
      // Only the glasses changed: what this phone was given before stays given.
      if (b) Object.assign(next, { since: b.since, gone: b.gone })
      this.s.bindings = [...this.s.bindings.filter((x) => x.device !== device), next]
      b = next
      console.log(`notify-bind device=${device}`)
    }
    // A kind that is turned on starts now, not with what happened while it was off.
    const added = kinds.filter((k) => !b!.kinds.includes(k))
    if (added.length) this.done(b!, this.s.events.filter((e) => added.includes(e.kind)).map((e) => e.id))
    Object.assign(b!, { lang, kinds, peers })
    this.save()
    return { code, kinds, bound: !!b!.recipient, polled: b!.polled ?? null }
  }

  unbind(device: string): void {
    this.s.bindings = this.s.bindings.filter((b) => b.device !== device)
    this.save()
  }

  private secretOf(code: string): string | null {
    const i = code.indexOf('.')
    const secret = code.slice(i + 1)
    return code.slice(0, i) === this.o.bridgeId && /^[A-Za-z0-9_-]{43}$/.test(secret) ? secret : null
  }

  /** The Widget's data request: checks the code and ties it to the recipient. Null: not (any more) allowed. */
  private admit(code: unknown, recipient: unknown): Binding | null {
    const secret = typeof code === 'string' ? this.secretOf(code) : null
    if (!secret) return null
    this.prune()
    const hash = sha(secret)
    const b = this.s.bindings.find((x) => x.code === hash)
    if (!b) return null
    if (typeof recipient !== 'string' || !recipient) return b // Widget only, notifications are off
    const r = sha(recipient)
    if (b.recipient === r) return b
    if (b.recipient) {
      if (!b.conflict) console.log(`notify-conflict device=${b.device}: another recipient, a new code is needed`)
      b.conflict = true
      this.save()
      return null
    }
    // The same glasses paired this phone again: the newest binding has them.
    for (const x of this.s.bindings) if (x.recipient === r) x.recipient = undefined
    b.recipient = r
    this.save()
    return b
  }

  // ── Looking for events ────────────────────────────────────────────────────────────────────

  /** Compares every bot and session with the last look (callers at the same time share one). */
  private look(): Promise<void> {
    if (this.running) return this.running
    if (this.now() - this.at < FRESH_MS) return Promise.resolve()
    return (this.running = this.compare().catch((err) => console.warn(`notify: ${err}`)).finally(() => {
      this.at = this.now()
      this.running = undefined
    }))
  }

  private async compare(): Promise<void> {
    const sourceMs = this.o.sourceMs ?? 5000
    const sources = (await within(this.o.sources(), sourceMs)) ?? []
    const lists = await Promise.all(sources.map((s) => (s.sessions ? within(s.sessions(), sourceMs) : Promise.resolve([]))))
    const now = this.now()
    const first = !this.s.looked
    // Only a look soon after the one before knows roughly when a work started.
    const recent = !first && now - this.s.looked < SINCE_GAP
    const open = new Set<string>() // questions that are still open
    const rows: typeof this.rows = []
    const readOk = new Set<string>() // bots / PCs that answered this time
    const used = new Set<string>() // one session can be listed under two
    const found: NotifyEvent[] = []
    const event = (e: Omit<NotifyEvent, 'id' | 'seen' | 'title' | 'text'> & { title: string; text: string }) =>
      void found.push({ ...e, id: newId(), seen: now, title: cleanLine(e.title, 60), text: cleanLine(e.text) })

    sources.forEach((source, i) => {
      const { ref, name, pc } = source
      for (const n of source.news?.() ?? []) {
        const key = `${ref}|${n.key}`
        if (n.kind === 'answer') open.add(key)
        if (this.s.keys.includes(key)) continue
        if (n.kind !== 'answer' && n.at <= this.s.looked - sourceMs) continue
        this.s.keys.push(key)
        if (first) continue
        event({ key, kind: n.kind, ref, session: 'main', title: name, text: n.text, at: n.at, ...(n.command ? { command: program(n.command) || '?' } : {}), ...(pc ? { pc } : {}) })
      }
      const main = source.main?.()
      if (main) rows.push({ source, row: main })
      const list = lists[i]
      if (!list) return
      readOk.add(ref)
      // A list that could not be read for a while is compared with when it last could.
      const since = (this.s.ok[ref] ?? this.s.looked) - sourceMs
      this.s.ok[ref] = now
      for (const row of list) {
        if (row.main || row.test) continue
        const ids = [row.id, ...(row.dispatchId ? [row.dispatchId] : [])]
        if (ids.some((x) => used.has(x))) continue
        for (const x of ids) used.add(x)
        rows.push({ source, row })
        const sig = sha(row.summary).slice(0, 16)
        const at = Math.min(now, row.updatedAt ?? now)
        const was = this.s.known[row.id]
        const key = `${ref}|${row.id}|${row.state}|${sig}`
        // A question that was read before stays the same event while its words are the same.
        const changed = was ? was.state !== row.state || (row.state !== 'working' && was.sig !== sig && at > was.at)
          : row.state === 'answer' || (row.state === 'done' && at > since)
        if (row.state === 'answer') open.add(was && !changed ? `${ref}|${row.id}|answer|${was.sig}` : key)
        if (!was || changed) this.s.known[row.id] = { state: row.state, sig, at, seen: now, ...(row.state === 'working' && recent ? { since: at } : {}) }
        else was.seen = now
        if (first || !changed) continue
        if (row.state !== 'answer' || was) this.drop((e) => e.session === row.id) // it went on: the old news is over
        if (row.state === 'working') continue
        event({ key, kind: row.state === 'answer' ? 'answer' : row.failed ? 'failed' : 'done', ref, session: row.id, title: row.name, text: row.summary, at, ...(pc ? { pc } : {}) })
      }
    })
    this.rows = rows
    // Answered, or its session is gone. A bot or PC that did not answer keeps its questions.
    const listed = new Set(sources.map((s) => s.ref))
    this.drop((e) => e.kind === 'answer' && !open.has(e.key) && (e.session === 'main' ? listed.has(e.ref) : readOk.has(e.ref)))
    this.s.events.push(...found)
    this.drop((e) => now - e.at > TTL[e.kind])
    if (this.s.events.length > MAX_EVENTS) {
      // Too much at once: the oldest of the least urgent go.
      const keep = [...this.s.events].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at).slice(0, MAX_EVENTS)
      this.drop((e) => !keep.includes(e))
    }
    this.s.keys = this.s.keys.slice(-500)
    for (const [ref, at] of Object.entries(this.s.ok)) if (now - at > 7 * 24 * HOUR) delete this.s.ok[ref]
    for (const [id, k] of Object.entries(this.s.known)) if (now - k.seen > 7 * 24 * HOUR) delete this.s.known[id]
    this.s.looked = now
    this.save()
  }

  private drop(gone: (e: NotifyEvent) => boolean): void {
    this.s.events = this.s.events.filter((e) => !gone(e))
  }

  // ── The queue of one phone ────────────────────────────────────────────────────────────────

  /** This phone is done with these events. */
  private done(b: Binding, ids: string[]): void {
    for (const id of ids) if (!b.gone.includes(id)) b.gone.push(id)
    b.gone = b.gone.slice(-400)
  }

  private mine = (b: Binding, pc: string | undefined) => !pc || !b.peers.includes(pcKey(pc))

  private pending(b: Binding): NotifyEvent[] {
    return this.s.events.filter((e) => b.kinds.includes(e.kind) && e.seen > b.since && !b.gone.includes(e.id) && this.mine(b, e.pc))
  }

  /** The next notification for this phone; it stays in the queue until its id comes back. */
  private head(b: Binding): Offer | null {
    const events = this.pending(b)
    const byId = new Map(events.map((e) => [e.id, e]))
    b.digests = b.digests.map((d) => ({ ...d, of: d.of.filter((id) => byId.has(id)) })).filter((d) => d.of.length)
    const inDigest = new Set(b.digests.flatMap((d) => d.of))
    const tier = (id: string) => Math.floor((this.offers.get(`${b.device}|${id}`) ?? 0) / OFFERS)
    const burst = events.filter((e) => (e.kind === 'done' || e.kind === 'report') && !inDigest.has(e.id) && !this.offers.has(`${b.device}|${e.id}`))
    // Three or more at once, or a bot's report together with the session it reports about.
    if (burst.length >= DIGEST_FROM || burst.some((r) => r.kind === 'report' && burst.some((d) => d.kind === 'done' && d.ref === r.ref))) {
      b.digests.push({ id: newId(), of: burst.map((e) => e.id), at: Math.min(...burst.map((e) => e.at)) })
      for (const e of burst) inDigest.add(e.id)
      this.save()
    }
    const w = WORDS[b.lang]
    const offers: Offer[] = [
      ...events.filter((e) => !inDigest.has(e.id)).map((e) => ({
        id: e.id, kind: e.kind, at: e.at, tier: tier(e.id),
        title: `${w[e.kind]} · ${e.title}${e.pc || b.peers.length ? ` (${cleanLine(e.pc ?? this.o.pcName(), 24)})` : ''}`,
        description: e.command ? w.command(e.command === '?' ? '' : e.command) : e.text || w.nothing,
      })),
      ...b.digests.map((d) => ({
        id: d.id, kind: 'done' as const, at: d.at, tier: tier(d.id), title: w.many(d.of.length),
        description: cleanLine(d.of.map((id) => byId.get(id)!).map((e) => `${w[e.kind]} ${e.title}${d.of.length < DIGEST_FROM ? `: ${cleanLine(e.text, 100)}` : ''}`).join(' · '), 300),
      })),
    ]
    return offers.sort((x, y) => x.tier - y.tier || RANK[x.kind] - RANK[y.kind] || x.at - y.at)[0] ?? null
  }

  /** The Even app's notification request. Null: this recipient has no binding here (any more). */
  async poll(recipient: unknown, receivedIds: unknown): Promise<{ offer: Offer | null } | null> {
    this.prune()
    const r = typeof recipient === 'string' && recipient ? sha(recipient) : ''
    const b = r ? this.s.bindings.find((x) => x.recipient === r) : undefined
    if (!b) return null
    const ids = Array.isArray(receivedIds) ? receivedIds.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS) : []
    if (ids.length) {
      const all = ids.flatMap((id) => [...(b.digests.find((d) => d.id === id)?.of ?? []), ...(this.s.events.some((e) => e.id === id) ? [id] : [])])
      this.done(b, all)
      b.digests = b.digests.filter((d) => !ids.includes(d.id))
      for (const id of ids) this.offers.delete(`${b.device}|${id}`)
      if (all.length) this.save()
    }
    await within(this.look(), this.o.lookMs ?? 7000)
    b.polled = this.now()
    // Cut off while we were looking.
    if (!this.s.bindings.includes(b) || !this.o.device(b.device)) return null
    const offer = this.head(b)
    if (offer) {
      const k = `${b.device}|${offer.id}`
      this.offers.set(k, (this.offers.get(k) ?? 0) + 1)
      if (this.offers.size > 2000) this.offers.clear()
    }
    return { offer }
  }

  /**
   * The owner saw this in the app (the conversation, a session, or the app's own banner): this phone
   * does not get it again. `session` may be `*` for a banner about a whole bot.
   */
  async seen(device: string, items: unknown): Promise<void> {
    const b = this.s.bindings.find((x) => x.device === device)
    if (!b || !Array.isArray(items)) return
    // Seen a moment after it came up: a look from before that does not have it yet, and it would pop up later.
    await within((this.running ?? Promise.resolve()).then(() => ((this.at = 0), this.look())), this.o.lookMs ?? 7000)
    for (const it of items.slice(0, 20)) {
      const { bot, session, kind } = (it ?? {}) as Record<string, unknown>
      if (typeof session !== 'string') continue
      const chat = this.rows.find((r) => r.source.ref === bot)?.source.chatId?.()
      this.done(b, this.s.events.filter((e) =>
        (session === '*' || session === 'main' ? e.ref === bot && (session === '*' || e.session === 'main') || (!!chat && e.session === chat) : e.session === session)
        && (kind === undefined || e.kind === kind)).map((e) => e.id))
    }
    this.save()
  }

  /** The owner stopped or closed this session in the app: its end is not news. */
  closed(session: string): void {
    if (!this.s.bindings.length) return
    this.drop((e) => e.session === session)
    const k = this.s.known[session]
    if (k) Object.assign(k, { state: 'done', sig: '', at: this.now() + 60_000 })
    this.save()
  }

  // ── The Widget ────────────────────────────────────────────────────────────────────────────

  async widget(code: unknown, recipient: unknown): Promise<WidgetView | null> {
    const b = this.admit(code, recipient)
    if (!b) return null
    const limit = this.o.limit ? within(this.o.limit(), this.o.lookMs ?? 7000) : undefined
    const limits = this.o.limits ? within(this.o.limits(), this.o.lookMs ?? 7000) : undefined
    await within(this.look(), this.o.lookMs ?? 7000)
    const order = { answer: 0, working: 1, done: 2 }
    const now = this.now()
    const rows = this.rows
      .filter(({ source, row }) => this.mine(b, source.pc) && !row.old && (row.state !== 'done' || now - (row.updatedAt ?? 0) < 3 * HOUR))
      .map(({ source, row }): WidgetRow => {
        const ask = row.main && row.state === 'answer' ? source.news?.().find((n) => n.kind === 'answer') : undefined
        const since = row.state !== 'working' ? undefined : row.main ? row.since : this.s.known[row.id]?.since
        return {
          state: row.state, at: row.updatedAt ?? 0,
          title: cleanLine(row.main ? source.name : row.name, 60),
          line: ask?.command ? WORDS[b.lang].command(program(ask.command)) : cleanLine(row.summary, WIDGET_LINE),
          ...(since ? { since } : {}),
          ...(source.name !== source.pc ? { bot: cleanLine(source.name, 40) } : {}),
          ...(source.pc ? { pc: cleanLine(source.pc, 30) } : {}),
        }
      })
      .sort((x, y) => order[x.state] - order[y.state] || y.at - x.at)
    const n = (s: SessionInfo['state']) => rows.filter((r) => r.state === s).length
    const left = await limit
    // A PC the phone also reaches by its own bridge tells its own (the same rule as for its rows).
    const others = ((await limits) ?? []).filter((l) => this.mine(b, l.pc)).slice(0, WIDGET_PCS).map((l) => ({ ...l, pc: cleanLine(l.pc, 30) }))
    return {
      lang: b.lang, pc: cleanLine(this.o.pcName(), 30), now, counts: { answer: n('answer'), working: n('working'), done: n('done') }, rows: rows.slice(0, WIDGET_ROWS),
      ...(left ? { limit: left } : {}), ...(others.length ? { limits: others } : {}),
    }
  }
}
