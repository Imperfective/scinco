// Every PC in one place (docs/design/multi-pc.md): one level above the bots, PC → bot → session.
//
// A PC gets here through this Orca's pairings:
//   env     this Orca has the PC's Orca saved as a server (`orca environment add`): its bots, every
//           session, talking, direct instructions, stopping workers
//   client  the PC's Orca has this server saved: only the bots it exposes, reached by mail
//   ssh     an SSH machine of this Orca: the sessions it runs there
// plus `here` (this bridge's own bots). The phone adds `direct` PCs (their own bridge) itself.
//
// A bot on another PC is a TurnManager like a local one, so questions, approvals, notices and the
// reader are the same code. Addresses: `pc-<hex8>` (all of a PC's sessions, a group) and
// `pc-<hex8>.<bot>` (one bot). A PC that is off keeps its last known bots and sessions, read-only.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile, WIN } from './platform.ts'
import { join } from 'node:path'
import { OrcaAdapter, OrcaDirectory, parse, type OrcaRunner } from './adapters/orca.ts'
import type { BotCard } from './bots.ts'
import { answerFor, parseConfirm, parseQuestion } from './confirm.ts'
import { SessionGroup, type GroupDef, type Reach } from './others.ts'
import { itemsOn, unasked, type OwnerItems } from './items.ts'
import { T } from './lang.ts'
import type { NotifySource } from './notify.ts'
import type { TurnManager } from './turns.ts'
import { usageOf, type PcReport } from './pc-limits.ts'
import { lowest, providersInUse, tightest, type Tightest, type Usage } from './usage.ts'
import { HttpError, type Adapter, type ApprovalChoice, type Emit, type SessionInfo, type TurnHandle } from './types.ts'

export type PcKind = 'here' | 'env' | 'client' | 'ssh' | 'saved'
/** on: everything works; limited: only talking to the bots it exposes; off: last known state. */
export type PcState = 'on' | 'limited' | 'off'

/** One bot a PC exposes. */
export interface PcBot {
  id: string
  name: string
  purpose?: string
  /** Its latest words, one line. */
  last?: string
  updatedAt?: number
  /** Known from before, not listed now: a message needs the owner's tap on that PC. */
  tap?: boolean
  /**
   * The tool it runs on (`claude`, `codex`), as its PC's Orca lists it: whose account limit is its own. Kept on the
   * hub: a bot card's `agent` means a bot run without Orca to the clients.
   */
  agent?: string
}

/** One line of the PC list (GET /pcs). */
export interface PcCard {
  id: string
  name: string
  kind: PcKind
  state: PcState
  /** One line: why it is limited / off. */
  note?: string
  lastSeen?: number
  /** The bot the owner opened last on this PC. */
  lastBot?: string
  bots: BotCard[]
  live: number
  asks: number
}

/** What a source knows about one PC right now. */
export interface PcDef {
  name: string
  kind: PcKind
  online: boolean
  note?: string
  lastSeen?: number
  bots: PcBot[]
  /** env / ssh: its sessions. */
  sessions?: GroupDef['adapter']
  /** The conversation with one of its bots. */
  talk?: (bot: PcBot) => Adapter
  /** env: the Orca Items of one of its bots that wait on the owner. */
  items?: (bot: string) => OwnerItems
  /** What drives it (another address = another adapter). */
  via?: string
}
export type PcSource = () => Promise<PcDef[]>

interface SavedPc {
  name: string
  kind: PcKind
  lastSeen?: number
  lastBot?: string
  bots: PcBot[]
  sessions: SessionInfo[]
  forgotten?: boolean
}

const flat = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
export const pcName = (t: string) => t.normalize('NFC').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim()
/** The same PC gets the same id however it is reached: the id comes from its name. */
export const pcId = (name: string) => `pc-${createHash('sha256').update(pcName(name).toLowerCase()).digest('hex').slice(0, 8)}`
const PC_REF = /^(pc-[0-9a-f]{8})(?:\.([\w-]{1,80}))?$/

const short = (err: unknown) => String(err instanceof Error ? err.message : err).replace(/\s+/g, ' ').slice(0, 200)
const MAX_SAVED = 30

export interface PcHubOptions {
  source: PcSource
  /** pcs.json: the last known state of every PC, the last bot used on each. */
  file?: string
  /** others-dismissed style list for closed sessions on other PCs. */
  dismissedFile?: string
  /** Builds the conversation of one remote bot. */
  make: (ref: string, name: string, adapter: Adapter, items?: OwnerItems) => TurnManager
  /** PCs known only from the owner's memory repo (Continuity). */
  saved?: () => PcDef[]
  /** 1.0.7: the limits a PC sent (pc-limits.ts), by its id; absent: no paired PC's limit is ever shown. */
  limits?: (id: string) => PcReport | undefined
  ttlMs?: number
  now?: () => number
}

/** `rows`: its sessions as last read (for the accounts in use there), while it is on. */
interface Live { id: string; def: PcDef; group?: SessionGroup; rows?: SessionInfo[] }

export class PcHub {
  private o: PcHubOptions
  private saved = new Map<string, SavedPc>()
  private live = new Map<string, Live>()
  private managers = new Map<string, { m: TurnManager; via: string }>()
  private dismissed = new Set<string>()
  private at = 0
  private running?: Promise<void>

  constructor(o: PcHubOptions) {
    this.o = o
    for (const [id, p] of Object.entries(read<Record<string, SavedPc>>(o.file, {}))) if (PC_REF.test(id) && p?.name) this.saved.set(id, p)
    for (const x of read<string[]>(o.dismissedFile, [])) if (typeof x === 'string') this.dismissed.add(x)
  }

  static isRef(id: string | null | undefined): id is string {
    return !!id && PC_REF.test(id)
  }

  private now = () => this.o.now?.() ?? Date.now()

  private save(): void {
    write(this.o.file, Object.fromEntries(this.saved))
  }

  /** Reads every PC once (concurrent callers share it). A failing source keeps what is known. */
  refresh(): Promise<void> {
    return (this.running ??= this.load().finally(() => {
      this.running = undefined
      this.at = this.now()
    }))
  }

  /** First call waits; later ones answer at once and refresh behind, so a slow PC never blocks the glasses. */
  private async fresh(): Promise<void> {
    if (!this.at) return this.refresh()
    if (this.now() - this.at > (this.o.ttlMs ?? 12_000)) void this.refresh()
  }

  private async load(): Promise<void> {
    const defs = await this.o.source().catch((err) => {
      console.warn(`pcs: ${short(err)}`)
      return null
    })
    if (!defs) return
    const next = new Map<string, Live>()
    for (const def of defs) {
      const id = pcId(def.name)
      const other = next.get(id)
      // The same PC paired both ways: the full link wins while it is up, else the mail link.
      if (other && rank(other.def) <= rank(def)) continue
      next.set(id, { id, def })
    }
    for (const [id, l] of next) {
      const was = this.saved.get(id)
      const { def } = l
      if (def.online) {
        const listed = new Set(def.bots.map((b) => b.id))
        // A bot this PC exposed before and does not list now can still be asked (its owner is asked there).
        const before = def.kind === 'client' ? (was?.bots ?? []).filter((b) => !listed.has(b.id)).map((b) => ({ ...b, tap: true })) : []
        def.bots = [...def.bots, ...before]
        const rows = def.sessions?.sessions ? await def.sessions.sessions().catch(() => null) : null
        this.saved.set(id, {
          name: pcName(def.name), kind: def.kind, lastSeen: this.now(), ...(was?.lastBot ? { lastBot: was.lastBot } : {}),
          bots: def.bots.map(({ tap: _tap, ...b }) => b),
          sessions: rows ? rows.slice(0, MAX_SAVED).map((s) => ({ ...s, text: s.text?.slice(0, 1500) })) : (was?.sessions ?? []),
        })
        if (def.sessions) l.group = this.group(id, def, def.sessions)
        if (rows) l.rows = rows
      } else this.offline(l, was)
    }
    // PCs seen before that no source lists any more (unpaired, or a client that is off).
    for (const [id, was] of this.saved) {
      if (next.has(id) || was.forgotten) continue
      const l: Live = { id, def: { name: was.name, kind: was.kind, online: false, bots: was.bots } }
      this.offline(l, was)
      next.set(id, l)
    }
    // PCs known only from the memory repo.
    for (const def of this.o.saved?.() ?? []) {
      const id = pcId(def.name)
      if (next.has(id) || this.saved.get(id)?.forgotten) continue
      const l: Live = { id, def: { ...def, online: false } }
      if (def.sessions) l.group = this.group(id, l.def, def.sessions)
      next.set(id, l)
    }
    this.live = next
    this.save()
  }

  private offline(l: Live, was?: SavedPc): void {
    const { def } = l
    if (was) {
      def.lastSeen = was.lastSeen
      if (!def.bots.length) def.bots = was.bots
    }
    def.sessions = { async sessions() { return lastKnown(was?.sessions ?? []) } }
    if (was?.sessions.length) l.group = this.group(l.id, def, def.sessions)
  }

  private group(id: string, def: PcDef, adapter: GroupDef['adapter']): SessionGroup {
    return new SessionGroup({
      id, name: `${pcName(def.name)} 세션`, purpose: `${pcName(def.name)} 에서 도는 모든 세션`, adapter,
      reach: async () => ({ ok: false, reason: def.online ? '세션 묶음이에요. 말하려면 이 PC 의 봇을 고르세요' : OFF(def.name) }),
    }, this.dismissed, () => write(this.o.dismissedFile, [...this.dismissed].slice(-2000)))
  }

  /** The PC list (without this PC, which the server adds). */
  async cards(): Promise<PcCard[]> {
    await this.fresh()
    const order: Record<PcState, number> = { on: 0, limited: 1, off: 2 }
    const cards = await Promise.all([...this.live.values()].map((l) => this.card(l)))
    return cards.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name))
  }

  private async card({ id, def, group }: Live): Promise<PcCard> {
    const state: PcState = !def.online ? 'off' : def.kind === 'client' ? 'limited' : 'on'
    const rows = group ? await group.sessions() : []
    const live = def.online ? rows.filter((s) => s.state !== 'done') : []
    const bots = await Promise.all(def.bots.map((b) => this.botCard(id, def, b, live)))
    if (group) {
      const g = await group.card()
      bots.push({ ...g, ...(def.online ? {} : { state: 'idle' as const, live: 0, asks: 0, past: rows.length }) })
    }
    const asks = live.filter((s) => s.state === 'answer').length + bots.reduce((n, b) => n + (b.group ? 0 : b.asks), 0)
    const was = this.saved.get(id)
    return {
      id, name: pcName(def.name), kind: def.kind, state, bots, live: live.length, asks,
      ...(def.note ? { note: def.note } : {}), ...(def.online ? {} : def.lastSeen ? { lastSeen: def.lastSeen } : {}),
      ...(was?.lastBot ? { lastBot: was.lastBot } : {}),
    }
  }

  private async botCard(id: string, def: PcDef, b: PcBot, rows: SessionInfo[]): Promise<BotCard> {
    const ref = `${id}.${b.id}`
    const main = this.managers.get(ref)?.m.mainSession()
    const notice = this.managers.get(ref)?.m.lastNotice()
    const said = main?.updatedAt ? main.summary : b.last
    const updatedAt = Math.max(main?.updatedAt ?? 0, b.updatedAt ?? 0) || undefined
    const box = def.online ? def.items?.(b.id) : undefined
    const items = box ? unasked(await box.list(), [...(main ? [main] : []), ...rows]) : []
    const asks = (def.online && main?.state === 'answer' ? 1 : 0) + items.length
    const note = def.online && def.kind === 'client' ? NO_ITEMS() : box?.note
    return {
      id: ref, name: b.name, purpose: b.purpose || (b.tap ? '보내면 그 PC 에서 허용을 물어요' : ''), default: false, remote: true,
      state: !def.online ? 'idle' : asks ? 'answer' : main?.state === 'working' ? 'working' : 'idle',
      live: 0, asks, last: flat(said ?? '').slice(0, 160), ...(updatedAt ? { updatedAt } : {}),
      ...(notice ? { notice: { turnId: notice.turnId, at: notice.at } } : {}),
      reach: def.online ? { ok: true } : { ok: false, reason: OFF(def.name) }, ...(note ? { itemsNote: note } : {}),
    }
  }

  private async find(ref: string): Promise<{ l: Live; bot?: string }> {
    const [, id, bot] = PC_REF.exec(ref) ?? []
    if (!id) throw new HttpError(404, `no pc ${ref}`)
    await this.fresh()
    const l = this.live.get(id)
    if (!l) throw new HttpError(404, '등록되지 않은 PC 예요')
    return { l, bot }
  }

  /** What `?bot=<ref>` means: a PC's sessions, or the conversation with one of its bots. */
  async resolve(ref: string): Promise<{ online: boolean; name: string; group?: SessionGroup; manager?: TurnManager }> {
    const { l, bot } = await this.find(ref)
    const name = pcName(l.def.name)
    if (!bot) {
      if (!l.group) throw new HttpError(409, `${name} 의 세션은 여기서 볼 수 없어요`)
      return { online: l.def.online, name, group: l.group }
    }
    const b = l.def.bots.find((x) => x.id === bot)
    if (!b) throw new HttpError(404, `${name} 에 그 봇이 없어요`)
    let had = this.managers.get(ref)
    const via = l.def.online ? (l.def.via ?? l.def.kind) : had?.via ?? 'off'
    // Another link to the PC (it came back, or was paired the other way): a new adapter, the same saved turns.
    if (had && had.via !== via && !had.m.active()) {
      had.m.dispose()
      this.managers.delete(ref)
      had = undefined
    }
    if (!had) {
      const adapter = (l.def.online && l.def.talk?.(b)) || offAdapter(l.def)
      had = { m: this.o.make(ref, b.name, adapter, l.def.online ? l.def.items?.(b.id) : undefined), via }
      this.managers.set(ref, had)
    }
    return { online: l.def.online, name, manager: had.m }
  }

  forTurn(turnId: string | null | undefined): TurnManager | undefined {
    if (!turnId) return undefined
    for (const { m } of this.managers.values()) if (m.has(turnId)) return m
    return undefined
  }

  /** The owner opened this bot: the next visit to that PC starts on it. */
  async opened(ref: string): Promise<void> {
    const { l, bot } = await this.find(ref)
    const was = this.saved.get(l.id)
    if (!bot || !was || was.lastBot === ref) return
    was.lastBot = ref
    this.save()
  }

  /** Takes a PC that is off from the list (it comes back by itself when it connects again). */
  async forget(id: string): Promise<{ id: string; name: string }> {
    const { l, bot } = await this.find(id)
    if (bot) throw new HttpError(400, 'a PC id is required')
    if (l.def.online) throw new HttpError(409, '켜져 있는 PC 예요. 먼저 Orca 에서 연결을 끊으세요')
    for (const [ref, x] of this.managers) {
      if (!ref.startsWith(id + '.')) continue
      x.m.dispose()
      this.managers.delete(ref)
    }
    this.saved.set(id, { name: pcName(l.def.name), kind: l.def.kind, bots: [], sessions: [], forgotten: true })
    this.live.delete(id)
    this.save()
    return { id, name: pcName(l.def.name) }
  }

  /**
   * "직접 말하기" to the bot behind a session group started from another PC (others.ts): the bot used
   * last on that PC, or its only one; several and none chosen yet: the owner picks on the PC's screen.
   */
  async reach(name: string): Promise<Reach> {
    await this.fresh()
    const id = pcId(name)
    const l = this.live.get(id)
    if (!l?.def.online) return { ok: false, open: l ? id : undefined, reason: OFF(name) }
    const bots = l.def.bots
    if (!bots.length) return { ok: false, open: id, reason: l.def.note ?? NO_BOTS(name) }
    const want = this.saved.get(id)?.lastBot
    const bot = bots.find((b) => `${id}.${b.id}` === want) ?? (bots.length === 1 ? bots[0] : undefined)
    if (!bot) return { ok: false, open: id, reason: `${pcName(name)} 에 봇이 ${bots.length}개예요. PC 목록에서 말할 봇을 고르세요` }
    const ref = `${id}.${bot.id}`
    return {
      ok: true, open: ref,
      send: async (text) => {
        const r = await this.resolve(ref)
        return (await r.manager!.steer(text)).turnId
      },
    }
  }

  /**
   * The other PCs that are on, for notifications (notify.ts). With its sessions listed, a PC's chats
   * are among them; only a PC reached by mail has nothing but the conversations held from here.
   */
  async notifySources(waitMs = 4000): Promise<NotifySource[]> {
    await Promise.race([this.refresh(), new Promise((r) => setTimeout(r, waitMs).unref())])
    return [...this.live.values()].filter((l) => l.def.online).flatMap((l): NotifySource[] => {
      const pc = pcName(l.def.name)
      const bots = l.def.bots.flatMap((b) => {
        const m = this.managers.get(`${l.id}.${b.id}`)?.m
        return m ? [{ ref: `${l.id}.${b.id}`, name: b.name, pc, m }] : []
      })
      const group = l.group
      if (!group) return bots.map(({ m, ...b }) => ({ ...b, news: () => m.news(), main: () => m.mainSession() }))
      return [{ ref: l.id, name: pc, pc, sessions: () => group.sessions() }, ...bots.map(({ m, ...b }) => ({ ...b, chatId: () => m.chatId() }))]
    })
  }

  /**
   * What is left of the account a bot or session on another PC runs on (GET /limit): from that PC's own report,
   * for its provider, while the PC is on. Undefined when the PC is off, sent nothing, or the provider is not known.
   */
  async limitOf(ref: string, session?: string | null): Promise<Usage | undefined> {
    if (!this.o.limits) return undefined
    const { l, bot } = await this.find(ref)
    if (!l.def.online) return undefined
    const agent = session ? l.rows?.find((s) => s.id === session || s.dispatchId === session)?.agent : bot ? l.def.bots.find((b) => b.id === bot)?.agent : undefined
    return usageOf(this.o.limits(l.id), agent)
  }

  /**
   * For the Widget: per PC that is on, the tightest trusted limit of its accounts in use (an agent of that provider
   * worked there in the last 5 hours, usage.ts providersInUse), from its own report; PCs with none are left out.
   */
  async widgetLimits(waitMs = 4000, now = () => Date.now()): Promise<Array<Tightest & { pc: string }>> {
    if (!this.o.limits) return []
    await Promise.race([this.refresh(), new Promise((r) => setTimeout(r, waitMs).unref())])
    const out: Array<Tightest & { pc: string }> = []
    for (const l of this.live.values()) {
      if (!l.def.online || !l.rows) continue
      const report = this.o.limits(l.id)
      if (!report) continue
      const t = now()
      const low = lowest([...providersInUse(l.rows, t)].map((p) => tightest(usageOf(report, p), t)))
      if (low) out.push({ ...low, pc: pcName(l.def.name) })
    }
    return out
  }

  /** What the memory repo keeps about the paired PCs (Continuity, encrypted). */
  snapshot(): Array<{ name: string; lastSeen?: number; bots: PcBot[]; sessions: SessionInfo[] }> {
    return [...this.saved.values()].filter((p) => !p.forgotten).map(({ name, lastSeen, bots, sessions }) => ({ name, lastSeen, bots, sessions }))
  }

  dispose(): void {
    for (const { m } of this.managers.values()) m.dispose()
  }
}

/** The better link to one PC first: up before down, full before mail. */
const rank = (d: PcDef) => (d.online ? 0 : 10) + (d.kind === 'env' ? 0 : d.kind === 'ssh' ? 1 : 2)
export const OFF = (name: string) => `${pcName(name)} 이(가) 꺼져 있어요. 마지막 상태만 볼 수 있어요`
/** A computer that only exposes its bots by mail: what its Orca Items say stays there. */
export const NO_ITEMS = () => T('이 PC 의 Orca 항목은 여기서 안 보여요. 그 PC 의 Orca 에서 확인하세요', 'Orca items on this PC cannot be shown here. Check them in Orca on that PC')
export const NO_BOTS = (name: string) =>
  `${pcName(name)} 이(가) 내보인 봇이 없어요. 그 PC 의 Orca 에서 Settings → Bots → Messages from other computers 를 항상 허용으로 켜세요`

const STATE_WORD = { answer: '답변 필요', working: '작업 중', done: '완료' } as const
/** Sessions of a PC that is off: nothing runs or can be stopped; what it was doing is in the line. */
function lastKnown(rows: SessionInfo[]): SessionInfo[] {
  return rows.map(({ canStop: _c, canDirect: _d, ...s }) => ({
    ...s, state: 'done' as const, summary: s.state === 'done' ? s.summary : `마지막 상태 ${STATE_WORD[s.state]} · ${s.summary}`,
  }))
}

function offAdapter(def: PcDef): Adapter {
  const no = () => {
    throw new HttpError(409, OFF(def.name))
  }
  return {
    name: 'off',
    start(_id, _text, emit) {
      emit({ type: 'done', status: 'failed', text: OFF(def.name) })
      return { finished: Promise.resolve() }
    },
    approve: async () => no(),
    stop: async () => {},
    sessions: async () => (await def.sessions?.sessions?.()) ?? [],
  }
}

function read<T>(file: string | undefined, fallback: T): T {
  if (!file || !existsSync(file)) return fallback
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as T) ?? fallback
  } catch (err) {
    console.warn(`could not load ${file}: ${err}`)
    return fallback
  }
}

function write(file: string | undefined, value: unknown): void {
  if (!file) return
  try {
    writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600 })
    replaceFile(file + '.tmp', file)
  } catch (err) {
    console.warn(`could not save ${file}: ${err}`)
  }
}

// ── The PCs this Orca reaches ─────────────────────────────────────────────────────────────────

/** Every command on that paired server (`--environment <id>`). */
export function envRunner(run: OrcaRunner, environment: string): OrcaRunner {
  return (args, timeoutMs) => {
    const json = args.at(-1) === '--json'
    return run([...(json ? args.slice(0, -1) : args), '--environment', environment, ...(json ? ['--json'] : [])], timeoutMs)
  }
}

export interface OrcaPcsOptions {
  run: OrcaRunner
  directory: OrcaDirectory
  mailbox: Mailbox
  watchMs?: number
  /** Timeout of the first question to a paired server (it may be off). */
  timeoutMs?: number
}

export function orcaPcs(o: OrcaPcsOptions): PcSource {
  const envs = new Map<string, { run: OrcaRunner; dir: OrcaDirectory; sessions: PcSessions; items: (bot: string) => OwnerItems; bots: string[] }>()
  const ssh = new Map<string, PcSessions>()
  const t = o.timeoutMs ?? 10_000
  return async () => {
    const [hosts, roster] = await Promise.all([
      o.run(['host', 'list', '--json'], 15_000).then((r) => parse(r, 'host list').hosts ?? []),
      o.run(['bot', 'list', '--json'], 20_000).then((r) => parse(r, 'bot list')).catch(() => ({}) as Record<string, any>),
    ])
    const out: Array<Promise<PcDef>> = []
    for (const h of hosts as any[]) {
      if (h.kind === 'environment') out.push(envPc(h))
      else if (h.kind === 'ssh') {
        const s = ssh.get(h.id) ?? new PcSessions(o.run, o.directory, (a) => a.hostId === h.id || a.hostId === `ssh:${h.id}` || a.hostId === `ssh:${encodeURIComponent(h.id)}`)
        ssh.set(h.id, s)
        out.push(Promise.resolve({ name: String(h.name), kind: 'ssh', online: h.connected !== false, bots: [], sessions: s, via: h.id }))
      }
    }
    for (const c of Array.isArray(roster.clients) ? roster.clients : []) {
      const bots: PcBot[] = (c.bots ?? []).map((b: any) => ({ id: String(b.id ?? b.name), name: String(b.name ?? b.id), ...(b.purpose ? { purpose: flat(String(b.purpose)) } : {}) }))
      out.push(Promise.resolve({
        name: String(c.name ?? c.onClient), kind: 'client', online: true, bots, via: String(c.onClient),
        note: bots.length ? '봇에게 말하기만 돼요. 세션까지 보려면 그 PC 에서 add-pc.sh 로 등록하세요' : NO_BOTS(String(c.name ?? '')),
        talk: (b) => new MailAdapter({ mailbox: o.mailbox, client: String(c.onClient), bot: b.id, pc: pcName(String(c.name ?? '')), run: o.run }),
      }))
    }
    return Promise.all(out)
  }

  async function envPc(h: any): Promise<PcDef> {
    const id = String(h.id)
    let e = envs.get(id)
    if (!e) {
      const run = envRunner(o.run, id)
      const dir = new OrcaDirectory(run)
      e = { run, dir, sessions: new PcSessions(run, dir, () => true), items: itemsOn(run), bots: [] }
      envs.set(id, e)
    }
    const { run, sessions, items } = e
    const base = { name: String(h.name), kind: 'env' as const, via: id }
    const r = await run(['bot', 'list', '--json'], t)
    let list: any
    try {
      list = parse(r, 'bot list')
    } catch (err) {
      for (const b of e.bots) items(b).drop() // it is off: nothing there can be answered
      // Reachable but refused = the pairing was revoked there; anything else = off.
      const refused = /unauthori|revoked|not paired|forbidden|pairing/i.test(short(err))
      return { ...base, online: false, bots: [], ...(refused ? { note: '페어링이 끊겼어요. 그 PC 에서 다시 등록하세요' } : {}) }
    }
    e.bots = (list.bots ?? []).map((b: any) => String(b.id ?? b.name))
    for (const b of e.bots) void items(b).list() // read beside the rest, so the list does not wait for it
    const bots = await Promise.all((list.bots ?? []).map(async (b: any): Promise<PcBot> => {
      const bot: PcBot = {
        id: String(b.id ?? b.name), name: String(b.name ?? b.id), ...(b.purpose ? { purpose: flat(String(b.purpose)) } : {}),
        ...(typeof b.agent === 'string' && b.agent ? { agent: b.agent } : {}),
      }
      const home = await homeChat(run, bot.id).catch(() => undefined)
      return { ...bot, ...(home?.lastSaid ? { last: flat(String(home.lastSaid)).slice(0, 160) } : {}), ...(home?.lastActivityAt ? { updatedAt: Number(home.lastActivityAt) } : {}) }
    }))
    return { ...base, online: true, bots, sessions, items, talk: (b) => new RemoteBot(run, b, sessions, pcName(base.name), o.watchMs) }
  }
}

/** A bot's Home Chat on its PC (`orca bot chats`), open ones only. */
async function homeChat(run: OrcaRunner, bot: string): Promise<any | undefined> {
  const res = parse(await run(['bot', 'chats', '--bot', bot, '--json'], 15_000), 'bot chats')
  const chats: any[] = (Array.isArray(res.chats) ? res.chats : []).filter((c) => !c.closed)
  return chats.find((c) => c.home === true) ?? chats[0]
}

/** Every agent on one PC (its chats and terminals), workers with their Dispatch so they can be stopped. */
export class PcSessions implements Pick<Adapter, 'sessions' | 'stopSession' | 'direct'> {
  private run: OrcaRunner
  private dir: OrcaDirectory
  private pick: (agent: any) => boolean

  constructor(run: OrcaRunner, dir: OrcaDirectory, pick: (agent: any) => boolean) {
    this.run = run
    this.dir = dir
    this.pick = pick
  }

  private async rows(): Promise<Array<{ s: SessionInfo; agent: any }>> {
    const [agents, workers] = await Promise.all([this.dir.agents(), this.dir.workers()])
    const now = Date.now()
    return agents.filter((a) => a.orcaSessionId && this.pick(a)).map((a) => {
      const w = workers.find((x) => x.agentSession === a.orcaSessionId)
      const asks = a.state === 'blocked' || a.state === 'waiting'
      const state: SessionInfo['state'] = asks ? 'answer' : a.state === 'working' ? 'working' : 'done'
      const text = String(a.lastAssistantMessage ?? '')
      const lines = text.split('\n').map(flat).filter(Boolean)
      const ask = asks ? parseQuestion(text)?.question : undefined
      return {
        agent: a,
        s: {
          id: `orca_session_id:${a.orcaSessionId}`, name: flat(String(a.title || a.workspace || a.agent || '세션')).slice(0, 80), state,
          summary: ask ?? (asks ? '그 PC 에서 허용을 기다려요' : state === 'done' ? lines[0] : lines.at(-1)) ?? (state === 'working' ? '작업 중' : '말이 없어요'),
          text: text.slice(0, 6000), updatedAt: Number(a.updatedAt ?? 0) || undefined, canDirect: true,
          // Whose account it uses (GET /limit, the accounts in use): only for one running on that PC itself.
          ...(a.agent && (!a.hostId || a.hostId === 'local') ? { agent: String(a.agent) } : {}),
          ...(w ? { dispatchId: w.dispatchId, canStop: state !== 'done' && w.liveness !== 'exited' } : {}),
        },
      }
    })
      .filter(({ s }) => s.state !== 'done' || now - (s.updatedAt ?? 0) < 7 * 86_400_000)
      .sort((a, b) => (b.s.updatedAt ?? 0) - (a.s.updatedAt ?? 0))
      .slice(0, 60)
  }

  async sessions(): Promise<SessionInfo[]> {
    return (await this.rows()).map((r) => r.s)
  }

  private async one(id: string) {
    this.dir.invalidate()
    const r = (await this.rows()).find((x) => x.s.id === id || x.s.dispatchId === id)
    if (!r) throw new HttpError(404, `no session ${id}`)
    return r
  }

  async stopSession(id: string): Promise<{ action: 'stopped' | 'released' }> {
    const { s } = await this.one(id)
    if (!s.canStop || !/^ctx_[\w-]+$/.test(s.dispatchId ?? '')) throw new HttpError(409, `${s.name} 은(는) 여기서 끌 수 없어요`)
    await this.call(['orchestration', 'worker-stop', '--dispatch', s.dispatchId!], 'worker-stop')
    this.dir.invalidate()
    return { action: 'stopped' }
  }

  /**
   * The owner's words straight to that session. A terminal that waits at a prompt is refused: typed
   * text and Enter could approve a command there, which only the owner may do, on that PC.
   */
  async direct(id: string, text: string): Promise<{ via: 'chat' | 'terminal' | 'glass' }> {
    const { s, agent } = await this.one(id)
    if (agent.kind === 'chat') {
      await this.call(['agent', 'send', s.id, text], 'agent send')
      return { via: 'chat' }
    }
    if (s.state === 'answer') throw new HttpError(409, `${s.name} 은(는) 터미널에서 허용을 기다리고 있어요. 그 PC 에서 답하세요`)
    const list = await this.call(['terminal', 'list', '--limit', '200'], 'terminal list')
    const term = (Array.isArray(list.terminals) ? list.terminals : []).find((x: any) =>
      agent.paneKey && (x.paneKey === agent.paneKey || `${x.tabId}:${x.leafId}` === agent.paneKey))
    if (!term?.handle) throw new HttpError(409, `${s.name} 의 터미널이 닫혀 있어 보낼 수 없어요`)
    await this.call(['terminal', 'send', '--terminal', String(term.handle), '--text', text, '--enter'], 'terminal send')
    return { via: 'terminal' }
  }

  private async call(args: string[], what: string): Promise<Record<string, any>> {
    try {
      return parse(await this.run([...args, '--json'], 60_000), what)
    } catch (err) {
      throw new HttpError(502, short(err))
    }
  }
}

/** A bot of a paired server: its Home Chat driven like a local chat, with the PC's sessions beside it. */
class RemoteBot implements Adapter {
  readonly name = 'orca-pc'
  private chat?: OrcaAdapter
  private run: OrcaRunner
  private bot: PcBot
  private all: PcSessions
  private pc: string
  private watchMs: number
  private publish?: (text: string) => void

  constructor(run: OrcaRunner, bot: PcBot, all: PcSessions, pc: string, watchMs = 20_000) {
    Object.assign(this, { run, bot, all, pc, watchMs })
    this.run = run
    this.bot = bot
    this.all = all
    this.pc = pc
    this.watchMs = watchMs
  }

  /** The Home Chat can change (the owner starts a new one there): looked up when nothing runs. */
  private async open(): Promise<OrcaAdapter> {
    const home = await homeChat(this.run, this.bot.id)
    const id = String(home?.sessionId ?? home?.id ?? '').replace(/^orca_session_id:/, '')
    if (!id) throw new HttpError(409, `${this.bot.name} 은(는) ${this.pc} 에 열린 대화가 없어요. 그 PC 에서 봇을 한 번 열어 주세요`)
    if (this.chat && this.chat.target === `session:${id}`) return this.chat
    this.chat?.dispose()
    this.chat = new OrcaAdapter({ target: `session:${id}`, run: this.run, watchMs: this.watchMs, rpc: async () => Promise.reject(new HttpError(501, '모델은 그 PC 에서 바꿔요')) })
    if (this.publish) this.chat.watch(this.publish)
    return this.chat
  }

  start(turnId: string, text: string, emit: Emit): TurnHandle {
    return { finished: this.open().then((c) => c.start(turnId, text, emit).finished, (err) => emit({ type: 'done', status: 'failed', text: short(err) })) }
  }

  approve = async (turnId: string, id: string, choice: ApprovalChoice, option?: string) => (this.chat ?? (await this.open())).approve(turnId, id, choice, option)
  stop = async (turnId: string) => void (await this.chat?.stop(turnId))
  steer = async (turnId: string, text: string) => (this.chat ?? (await this.open())).steer(turnId, text)
  sessions = () => this.all.sessions()
  chatId = () => this.chat?.target.replace(/^session:/, 'orca_session_id:')
  stopSession = (id: string) => this.all.stopSession(id)
  direct = (id: string, text: string) => this.all.direct(id, text)

  watch(publish: (text: string) => void): void {
    this.publish = publish
    void this.open().catch(() => {})
  }

  dispose(): void {
    this.publish = undefined
    this.chat?.dispose()
  }
}

// ── Mail: the bots of a computer that only paired itself to this Orca ─────────────────────────

export interface MailboxOptions {
  run: OrcaRunner
  /** A folder this Orca knows (the default bot's home): its worktree holds the bridge's terminals. */
  dir: string
  /** pc-mail.json: terminal handles by remote bot. */
  file?: string
}

/** Takes whatever is typed into its terminal and never hands it to a shell. */
const SWALLOW = WIN
  // Works from PowerShell, cmd.exe and Git Bash. Ctrl+C is read as a key too.
  ? 'powershell -NoProfile -Command "[Console]::TreatControlCAsInput=1;while(1){[void][Console]::ReadKey(1)}" ; exit'
  : 'exec cat >/dev/null'

/**
 * Orca delivers mail only between terminals and chats, and the bridge is neither. So it keeps one
 * terminal per remote bot as its address. The terminal runs `cat`, so nothing typed into it (Orca may
 * announce mail there) is ever executed.
 */
export class Mailbox {
  private o: MailboxOptions
  private handles: Record<string, string>
  private making = new Map<string, Promise<string>>()

  constructor(o: MailboxOptions) {
    this.o = o
    this.handles = read(o.file, {})
  }

  known(key: string): string | undefined {
    return this.handles[key]
  }

  open(key: string): Promise<string> {
    if (this.handles[key]) return Promise.resolve(this.handles[key])
    let p = this.making.get(key)
    if (!p) {
      p = this.make(key).finally(() => this.making.delete(key))
      this.making.set(key, p)
    }
    return p
  }

  private async make(key: string): Promise<string> {
    const r = parse(await this.o.run(['terminal', 'create', '--worktree', `path:${this.o.dir}`, '--title', 'Scinco 우편함', '--command', SWALLOW, '--json'], 60_000), 'terminal create')
    const handle = String(r.terminal?.handle ?? r.handle ?? '')
    if (!handle) throw new Error('terminal create gave no handle')
    this.handles[key] = handle
    write(this.o.file, this.handles)
    return handle
  }

  drop(key: string): void {
    delete this.handles[key]
    write(this.o.file, this.handles)
  }
}

interface Mail { id: string; text: string; at?: string }

export interface MailOptions {
  mailbox: Mailbox
  client: string
  bot: string
  pc: string
  run: OrcaRunner
  pollMs?: number
  idleMs?: number
  /** Stop waiting for the first answer after this long (a later one still arrives as a notice). */
  waitMs?: number
}

/** One bot of a paired computer, talked to by mail: a question out, its replies in. */
export class MailAdapter implements Adapter {
  readonly name = 'orca-mail'
  private o: Required<MailOptions>
  private key: string
  private turn?: { id: string; stopped: boolean; wake?: () => void; confirm?: { id: string; answer: (o: string | null | undefined) => void } }
  private timer?: NodeJS.Timeout
  private reading = false
  private thread?: string

  constructor(o: MailOptions) {
    this.o = { pollMs: 3000, idleMs: 20_000, waitMs: 30 * 60_000, ...o }
    this.key = `${o.client}/${o.bot}`
  }

  start(turnId: string, text: string, emit: Emit): TurnHandle {
    const turn = (this.turn = { id: turnId, stopped: false } as NonNullable<MailAdapter['turn']>)
    const finished = this.drive(turn, text, emit)
      .catch((err) => emit({ type: 'done', status: 'failed', text: short(err) }))
      .finally(() => {
        if (this.turn === turn) this.turn = undefined
      })
    return { finished }
  }

  private async drive(turn: NonNullable<MailAdapter['turn']>, text: string, emit: Emit): Promise<void> {
    for (let round = 1, message = text; ; round++) {
      await this.send(message)
      emit({ type: 'tool', name: 'orca', detail: `${this.o.pc} 에 보냈어요 (그 PC 에서 허용을 물을 수 있어요)`, phase: 'start' })
      const mail = await this.wait(turn)
      if (turn.stopped) return emit({ type: 'done', status: 'cancelled', text: '기다리기를 멈췄어요. 보낸 말은 그 PC 에 남아 있어요' })
      if (!mail) return emit({ type: 'done', status: 'completed', text: `보냈지만 아직 답이 없어요. ${this.o.pc} 에서 허용을 물었을 수 있어요. 답이 오면 알려 드릴게요` })
      const ask = parseQuestion(mail)
      if (!ask) return emit({ type: 'done', status: 'completed', text: mail })
      const before = parseConfirm(mail)?.preface ?? ask.preface
      if (before) emit({ type: 'delta', text: before + '\n' })
      const id = `${turn.id}-c${round}`
      const answer = new Promise<string | null | undefined>((resolve) => (turn.confirm = { id, answer: resolve }))
      emit({
        type: 'approval_request', id, summary: ask.question, choices: ['once', 'deny'], options: ask.options,
        ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}), ...(ask.command ? { command: ask.command } : {}),
        ...(ask.source !== 'convention' ? { soft: true } : {}),
      })
      const option = await answer
      turn.confirm = undefined
      if (option === null || turn.stopped) return emit({ type: 'done', status: 'cancelled', text: '확인 대기 중 중단됨' })
      if (option === undefined) return emit({ type: 'done', status: 'completed', text: mail })
      message = answerFor(ask, option)
    }
  }

  private async send(text: string, again = true): Promise<void> {
    const from = await this.o.mailbox.open(this.key)
    const subject = flat(text).slice(0, 80) || '안경에서'
    const r = await this.o.run(['orchestration', 'send', '--to', `bot:${this.o.bot}`, '--on-client', this.o.client, '--type', 'question',
      '--subject', subject, '--body', text, '--from', from, ...(this.thread ? ['--thread-id', this.thread] : []), '--json'], 30_000)
    try {
      const sent = parse(r, 'send')
      this.thread ??= sent.message?.id ? String(sent.message.id) : undefined
    } catch (err) {
      // The terminal is gone (Orca restarted): a new address, once.
      if (again && /no_active_sender|terminal|handle|Mail to another computer/i.test(`${short(err)} ${r.stderr}`)) {
        this.o.mailbox.drop(this.key)
        this.thread = undefined
        return this.send(text, false)
      }
      throw new HttpError(502, `${this.o.pc} 에 보내지 못했어요: ${short(err)}`)
    }
  }

  private async read(): Promise<Mail[]> {
    const from = this.o.mailbox.known(this.key)
    if (!from || this.reading) return []
    this.reading = true
    try {
      const r = parse(await this.o.run(['orchestration', 'check', '--terminal', from, '--json'], 30_000), 'check')
      return (Array.isArray(r.messages) ? r.messages : []).map((m: any) => ({ id: String(m.id), text: String(m.body || m.subject || '').trim() })).filter((m: Mail) => m.text)
    } catch {
      return []
    } finally {
      this.reading = false
    }
  }

  private async wait(turn: NonNullable<MailAdapter['turn']>): Promise<string | null> {
    const until = Date.now() + this.o.waitMs
    while (!turn.stopped && Date.now() < until) {
      const mail = await this.read()
      if (mail.length) return mail.map((m) => m.text).join('\n\n')
      await new Promise<void>((r) => {
        const t = setTimeout(r, this.o.pollMs)
        turn.wake = () => (clearTimeout(t), r())
      })
    }
    return null
  }

  /** Answers that come later (a result after "알겠어요") are shown as notices. */
  watch(publish: (text: string) => void): void {
    this.timer = setInterval(() => {
      if (!this.turn) void this.read().then((mail) => mail.forEach((m) => publish(m.text)))
    }, this.o.idleMs)
    this.timer.unref()
  }

  dispose(): void {
    clearInterval(this.timer)
  }

  async steer(_turnId: string, text: string): Promise<void> {
    await this.send(text)
  }

  async approve(_turnId: string, id: string, choice: ApprovalChoice, option?: string): Promise<void> {
    if (this.turn?.confirm?.id !== id) throw new HttpError(409, `no pending confirm ${id}`)
    this.turn.confirm.answer(option ?? (choice === 'deny' ? undefined : '예'))
  }

  async stop(): Promise<void> {
    const t = this.turn
    if (!t) return
    t.stopped = true
    t.confirm?.answer(null)
    t.wake?.()
  }
}

/** PCs of the memory repo (Continuity): `pcs-elsewhere.json`, written by restore / archive. */
export function continuityPcs(stateDir: string, here: () => string): PcDef[] {
  const list = read<Array<{ name: string; lastSeen?: number; bots: PcBot[]; sessions: SessionInfo[] }>>(join(stateDir, 'continuity', 'pcs-elsewhere.json'), [])
  return list.filter((p) => p?.name && pcId(p.name) !== pcId(here())).map((p) => ({
    name: p.name, kind: 'saved' as const, online: false, lastSeen: p.lastSeen, bots: p.bots ?? [],
    note: '기억 저장소에 남은 마지막 상태예요', sessions: { sessions: async () => lastKnown(p.sessions ?? []) },
  }))
}
