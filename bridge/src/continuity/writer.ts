// Continuity writer: turns the bridge's own state (bots.json, each bot's finished turns, the bot
// homes, paired device names) into the encrypted memory repo, and commits + pushes it.
//
// It only reads files the bridge already writes, so it needs no hooks inside TurnManager: a poll
// of their mtimes notices a finished turn (turns-<bot>.json is saved at `done`) and a debounced
// sync follows. Conversations are append-only chunks per PC, so two PCs never edit the same file.
//
// Never written: tool calls and their output, tokens, keys, .env and other denied paths. Every
// file is redacted, then scanned; a file that still looks secret is held in quarantine (fail closed).

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { encrypt } from './age.ts'
import { type ContinuityConfig, paths, readJson, writeJson } from './config.ts'
import { compileExtra, homeFileAllowed, redact, scan } from './redact.ts'
import type { WorkerInfo } from './snapshot.ts'
import type { GitStore } from './store.ts'

export interface WriterBot {
  id: string
  name: string
  purpose: string
  provider?: string
  folder?: string
  home?: string
  isDefault?: boolean
  createdAt?: number
  off?: boolean
  /** The bot's finished turns (TurnManager stateFile). */
  turnsFile?: string
}

export interface WriterOptions {
  stateDir: string
  config: ContinuityConfig
  store: GitStore
  bots: () => WriterBot[]
  /** Paired devices: names only ever leave this function. */
  devices?: () => { name: string; first?: number; last?: number }[]
  lang?: string
  /** The default bot's agent on this PC (BRIDGE_ADAPTER: orca, hermes, claude-code, codex). */
  defaultAgent?: string
  /** Worker sessions per bot (Orca worker-list, AgentProvider sessions()). */
  workers?: (botId: string) => Promise<WorkerInfo[]>
  /** The other PCs this bridge reaches, with their last known bots and sessions (pcs.ts). */
  paired?: () => Array<{ name: string; bots: unknown[]; sessions: Array<{ summary: string; text?: string }> }>
  now?: () => number
  log?: (line: string) => void
}

/** A bot is held by one PC at a time (plain file: other PCs cannot decrypt, they must read it). */
export interface Lease { pc: string; since: string; heartbeat: string }
/** A lease without a heartbeat for this long is free (the PC is off or gone). */
export const LEASE_STALE_MS = 2 * 60 * 60_000
const LEASE_REFRESH_MS = 30 * 60_000

export interface SyncResult { commit: string | null; files: number; quarantined: string[]; pushed: boolean; conflicts?: string[]; elsewhere?: Record<string, string>; error?: string }

interface SavedTurn { id: string; prompt: string; startedAt: number; events: Array<Record<string, unknown> & { type: string; at?: number }> }

interface BotState { turns: string[]; seq: number; bytes: number; lastAt?: number; count: number }
interface WorkerState { seq: number; bytes: number; last?: string }
interface WriterState { bots: Record<string, BotState>; hashes: Record<string, string>; workers?: Record<string, WorkerState>; takeLease?: string[] }

const MAX_CHUNK = 200 * 1024
const MAX_MESSAGE = 20 * 1024
const MAX_HOME_FILE = 500 * 1024

export const sessionIdFor = (pcId: string) => `${pcId}-main`

export class ContinuityWriter {
  private readonly p: ReturnType<typeof paths>
  private readonly extra
  private state: WriterState
  private timer?: NodeJS.Timeout
  private poll?: NodeJS.Timeout
  private running?: Promise<SyncResult>
  private again = false
  private pairedHash = ''
  private seen = new Map<string, number>()
  private lastSync = 0
  private readonly o: WriterOptions

  constructor(o: WriterOptions) {
    this.o = o
    this.p = paths(o.stateDir)
    this.extra = compileExtra(o.config.redact)
    this.state = readJson<WriterState>(this.p.state, { bots: {}, hashes: {} })
    for (const d of [this.p.root, this.p.plain, this.p.quarantine]) mkdirSync(d, { recursive: true, mode: 0o700 })
  }

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }

  /** Polls the bridge's files; a change schedules a sync after the debounce (default 30 s). */
  start(pollMs = 15_000): void {
    this.changed() // prime mtimes
    this.poll = setInterval(() => {
      if (this.changed()) this.notify()
      // At most every 10 minutes even when only the homes changed in ways mtimes missed.
      else if (this.now() - this.lastSync > 10 * 60_000 && this.lastSync) this.notify()
    }, pollMs)
    this.poll.unref?.()
    this.notify(1000)
  }

  stop(): void {
    clearInterval(this.poll)
    clearTimeout(this.timer)
  }

  /** Something happened (turn end, session close): sync after the debounce. */
  notify(delay = this.o.config.debounceMs ?? 30_000): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.sync('change').catch((err) => this.o.log?.(`continuity: ${err}`)), delay)
    this.timer.unref?.()
  }

  private watched(): string[] {
    const files = [join(this.o.stateDir, 'bots.json'), join(this.o.stateDir, 'devices.json')]
    for (const b of this.o.bots()) {
      if (b.turnsFile) files.push(b.turnsFile)
      if (b.home) for (const f of homeFiles(b.home)) files.push(join(b.home, f))
    }
    return files
  }

  private changed(): boolean {
    let changed = false
    for (const f of this.watched()) {
      let m = 0
      try { m = statSync(f).mtimeMs } catch { /* gone */ }
      if (this.seen.get(f) !== m) { this.seen.set(f, m); changed = true }
    }
    return changed
  }

  /** One sync: build files, commit, push. Concurrent calls share one run (plus one follow-up). */
  async sync(reason = 'sync'): Promise<SyncResult> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.doSync(reason).finally(() => {
      this.running = undefined
      this.lastSync = this.now()
      if (this.again) {
        this.again = false
        this.notify(1000)
      }
    })
    return this.running
  }

  private async doSync(reason: string): Promise<SyncResult> {
    const store = this.o.store
    await store.open()
    let pullError: string | undefined
    await store.pull().catch((err) => { pullError = String(err).slice(0, 300) })
    const quarantined: string[] = []
    let files = 0
    const put = (rel: string, text: string) => {
      const r = this.put(rel, text)
      if (r === 'quarantined') quarantined.push(rel)
      else if (r === 'written') files++
    }
    const { config } = this.o
    const bots = this.o.bots()
    const elsewhere: Record<string, string> = {}
    for (const bot of bots) {
      const holder = this.lease(bot)
      if (holder) elsewhere[bot.id] = holder
      this.writeBot(bot, put, !holder)
      await this.writeWorkers(bot, put)
    }
    const pc = `pcs/${config.pcId}`
    put(`${pc}/settings.json`, JSON.stringify({
      lang: this.o.lang ?? 'ko',
      bots: bots.filter((b) => !b.off).map((b) => b.id),
    }, null, 1))
    const paired = this.o.paired?.() ?? []
    // Times alone are not a change worth a commit.
    if (paired.length) {
      const facts = JSON.stringify(paired, (k, v) => (k === 'lastSeen' || k === 'updatedAt' ? undefined : v))
      const h = createHash('sha256').update(facts).digest('hex')
      if (this.pairedHash !== h) {
        this.pairedHash = h
        put(`${pc}/paired.json`, JSON.stringify(paired, (_k, v) => (typeof v === 'string' ? redact(v, this.extra) : v), 1))
      }
    }
    const devices = (this.o.devices?.() ?? []).map((d) => ({ name: d.name, first: d.first, last: d.last }))
    // Devices pair with one bridge: each PC lists its own (names only).
    put(`${pc}/devices.json`, JSON.stringify(devices, null, 1))
    // The PC card and HANDOVER carry a time: only rewritten when something else changed.
    if (files || !this.state.hashes[`${pc}/pc.json`]) {
      put(`${pc}/pc.json`, JSON.stringify({ id: config.pcId, name: config.pcName, lastSync: new Date(this.now()).toISOString() }, null, 1))
      put(`${pc}/HANDOVER.md`, this.handover(bots))
    }
    this.writeReadme()
    writeJson(this.p.state, this.state)
    const commit = await store.commit(`${reason}: ${files} file(s) @${config.pcId}`)
    let pushed = false
    let error = pullError
    if (commit || pullError) {
      try {
        await store.push()
        pushed = true
        error = undefined
      } catch (err) {
        error = String(err instanceof Error ? err.message : err).replace(/x-access-token:[^@]+@/g, '').slice(0, 300)
      }
    }
    const conflicts = store.conflicts.splice(0)
    if (conflicts.length) this.o.log?.(`continuity: another PC changed the same file(s); both kept: ${conflicts.join(', ')}`)
    const result: SyncResult = { commit, files, quarantined, pushed, ...(conflicts.length ? { conflicts } : {}), ...(Object.keys(elsewhere).length ? { elsewhere } : {}), ...(error ? { error } : {}) }
    writeJson(this.p.status, { at: new Date(this.now()).toISOString(), ...result, head: await store.head() })
    if (quarantined.length) this.o.log?.(`continuity: held back ${quarantined.length} file(s) that look like secrets: ${quarantined.join(', ')}`)
    return result
  }

  /**
   * Takes or refreshes this PC's lease on a bot; returns the other PC's id when that PC holds it
   * (then this PC writes only its own session files for the bot, never the shared ones).
   */
  private lease(bot: WriterBot): string | null {
    const file = join(this.o.store.dir, 'bots', safe(bot.id), 'lease.json')
    const cur = readJson<Lease | null>(file, null)
    const me = this.o.config.pcId
    const now = this.now()
    const forced = this.state.takeLease?.includes(bot.id) || this.state.takeLease?.includes('*')
    if (cur && cur.pc !== me && !forced && now - Date.parse(cur.heartbeat) < LEASE_STALE_MS) return cur.pc
    if (!cur || cur.pc !== me || now - Date.parse(cur.heartbeat) > LEASE_REFRESH_MS) {
      mkdirSync(dirname(file), { recursive: true })
      const iso = new Date(now).toISOString()
      writeFileSync(file, JSON.stringify({ pc: me, since: cur?.pc === me ? cur.since : iso, heartbeat: iso }, null, 1) + '\n')
    }
    if (forced) this.state.takeLease = this.state.takeLease!.filter((x) => x !== bot.id)
    return null
  }

  /** "이 PC 로 가져오기": the next sync takes these bots' leases even from a live PC. */
  takeLeases(ids: string[]): void {
    this.state.takeLease = [...new Set([...(this.state.takeLease ?? []), ...ids])]
    writeJson(this.p.state, this.state)
  }

  private writeBot(bot: WriterBot, put: (rel: string, text: string) => void, shared = true): void {
    const base = `bots/${safe(bot.id)}`
    if (!shared) return this.writeTurns(bot, base, put)
    const agent = bot.provider ?? (bot.isDefault ? this.o.defaultAgent : undefined)
    put(`${base}/bot.json`, JSON.stringify({
      id: bot.id, name: bot.name, purpose: bot.purpose, ...(agent ? { agent } : {}),
      ...(bot.isDefault ? { default: true } : {}), ...(bot.off ? { off: true } : {}), createdAt: bot.createdAt,
      ...(bot.home ? { homeName: basename(bot.home) } : {}),
      ...(bot.folder ? { project: projectInfo(bot.folder) } : {}),
    }, null, 1))
    if (bot.home && existsSync(bot.home)) {
      for (const rel of homeFiles(bot.home)) {
        const full = join(bot.home, rel)
        if (statSync(full).size > MAX_HOME_FILE) continue
        put(`${base}/home/${rel}`, redact(readFileSync(full, 'utf8'), this.extra))
      }
    }
    this.writeTurns(bot, base, put)
  }

  private writeTurns(bot: WriterBot, base: string, put: (rel: string, text: string) => void): void {
    if (!bot.turnsFile || !existsSync(bot.turnsFile)) return
    const turns = readJson<SavedTurn[]>(bot.turnsFile, [])
    const st = (this.state.bots[bot.id] ??= { turns: [], seq: 1, bytes: 0, count: 0 })
    const fresh = turns.filter((t) => !st.turns.includes(t.id) && t.events.some((e) => e.type === 'done'))
    const sid = sessionIdFor(this.o.config.pcId)
    const sbase = `${base}/sessions/${sid}`
    const decisions: string[] = []
    for (const t of fresh) {
      let md = renderTurn(t, bot.name, this.extra)
      if (st.bytes && st.bytes + md.length > MAX_CHUNK) { st.seq++; st.bytes = 0 }
      const chunk = join(this.p.plain, safe(bot.id), sid, `${this.o.config.pcId}-${String(st.seq).padStart(4, '0')}.md`)
      mkdirSync(dirname(chunk), { recursive: true, mode: 0o700 })
      if (!existsSync(chunk)) md = `# ${bot.name} · ${this.o.config.pcName}\n\n` + md
      writeFileSync(chunk, md, { flag: 'a', mode: 0o600 })
      st.bytes += md.length
      st.turns.push(t.id)
      st.count++
      st.lastAt = Math.max(st.lastAt ?? 0, ...t.events.map((e) => e.at ?? 0), t.startedAt)
      decisions.push(...turnDecisions(t, this.extra))
    }
    st.turns = st.turns.slice(-500)
    // Every chunk of this PC's session is re-sealed from the local plain copy when it changed.
    const dir = join(this.p.plain, safe(bot.id), sid)
    if (existsSync(dir)) for (const f of readdirSync(dir)) put(`${sbase}/transcript/${f}`, readFileSync(join(dir, f), 'utf8'))
    if (decisions.length) {
      const month = new Date(this.now()).toISOString().slice(0, 7)
      const file = join(this.p.plain, 'decisions', `${this.o.config.pcId}-${month}.md`)
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      writeFileSync(file, decisions.map((d) => `- ${bot.name}: ${d}\n`).join(''), { flag: 'a', mode: 0o600 })
      put(`work/decisions/${basename(file)}`, readFileSync(file, 'utf8'))
    }
    const last = turns.filter((t) => t.events.some((e) => e.type === 'done')).at(-1)
    if (last) {
      put(`${sbase}/meta.json`, JSON.stringify({
        id: sid, bot: bot.id, title: `${bot.name} · ${this.o.config.pcName}`, pc: this.o.config.pcId,
        agent: bot.provider ?? 'orca', turns: st.count, chunks: st.seq,
        updatedAt: new Date(st.lastAt ?? last.startedAt).toISOString(),
      }, null, 1))
      put(`${sbase}/summary.md`, summaryOf(bot.name, turns.slice(-5), this.extra))
    }
  }

  /** Worker sessions: meta + summary, and each new latest message appended to its transcript. */
  private async writeWorkers(bot: WriterBot, put: (rel: string, text: string) => void): Promise<void> {
    const list = (await this.o.workers?.(bot.id).catch(() => [])) ?? []
    const pcId = this.o.config.pcId
    const ws = (this.state.workers ??= {})
    for (const w of list) {
      const sid = `${pcId}-w-${safe(w.id).slice(0, 12)}`
      const sbase = `bots/${safe(bot.id)}/sessions/${sid}`
      const st = (ws[`${bot.id}/${sid}`] ??= { seq: 1, bytes: 0 })
      const text = (w.text ?? w.summary ?? '').trim()
      const hash = createHash('sha256').update(text).digest('hex').slice(0, 16)
      if (text && st.last !== hash) {
        let md = `### ${w.name} · ${stamp(w.updatedAt ?? this.now())}\n\n${redact(clip(text), this.extra)}\n\n`
        if (st.bytes && st.bytes + md.length > MAX_CHUNK) { st.seq++; st.bytes = 0 }
        const chunk = join(this.p.plain, safe(bot.id), sid, `${pcId}-${String(st.seq).padStart(4, '0')}.md`)
        mkdirSync(dirname(chunk), { recursive: true, mode: 0o700 })
        if (!existsSync(chunk)) md = `# ${w.name} · ${this.o.config.pcName}\n\n` + md
        writeFileSync(chunk, md, { flag: 'a', mode: 0o600 })
        st.bytes += md.length
        st.last = hash
      }
      const dir = join(this.p.plain, safe(bot.id), sid)
      if (existsSync(dir)) for (const f of readdirSync(dir)) put(`${sbase}/transcript/${f}`, readFileSync(join(dir, f), 'utf8'))
      put(`${sbase}/meta.json`, JSON.stringify({
        id: sid, bot: bot.id, title: w.name, pc: pcId, worker: true, state: w.state,
        updatedAt: new Date(w.updatedAt ?? this.now()).toISOString(),
      }, null, 1))
      put(`${sbase}/summary.md`, redact(`# ${w.name}\n\n${w.summary}\n`, this.extra))
    }
  }

  /** Writes one content file encrypted; returns what happened. */
  private put(rel: string, text: string): 'written' | 'same' | 'quarantined' {
    const findings = scan(text, this.extra)
    const qfile = join(this.p.quarantine, rel.replaceAll('/', '__'))
    if (findings.length) {
      writeFileSync(qfile, `# held back: ${findings.map((f) => f.rule).join(', ')}\n\n${text}`, { mode: 0o600 })
      return 'quarantined'
    }
    rmSync(qfile, { force: true })
    const hash = createHash('sha256').update(text).digest('hex')
    const target = join(this.o.store.dir, rel + '.age')
    if (this.state.hashes[rel] === hash && existsSync(target)) return 'same'
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, encrypt(text, [{ x25519: this.o.config.recipient }]))
    this.state.hashes[rel] = hash
    return 'written'
  }

  private handover(bots: WriterBot[]): string {
    const lines = [`# HANDOVER (자동 생성)`, '', `마지막 동기화: ${new Date(this.now()).toISOString()} · ${this.o.config.pcName}`, '']
    for (const b of bots) {
      const st = this.state.bots[b.id]
      lines.push(`## ${b.name}${b.isDefault ? ' (기본)' : ''}${b.off ? ' (꺼짐)' : ''}`, '', `- 할 일: ${b.purpose}`, `- 에이전트: ${b.provider ?? 'orca'}`)
      if (st) lines.push(`- 대화: ${st.count}턴, 마지막 ${st.lastAt ? new Date(st.lastAt).toISOString().slice(0, 16) : '-'}`)
      lines.push(`- 요약: bots/${safe(b.id)}/sessions/${sessionIdFor(this.o.config.pcId)}/summary.md`, '')
    }
    return lines.join('\n')
  }

  private writeReadme(): void {
    const f = join(this.o.store.dir, 'README.md')
    if (existsSync(f)) return
    writeFileSync(f, `# Scinco memory

This private repository holds your Scinco bots and sessions so they continue on another computer.
Everything except this file, \`scinco.json\` and \`keys/identity.age\` is encrypted with
[age](https://age-encryption.org) to a key only you hold (your passphrase or recovery code).

- Restore on a new computer: \`scinco restore\` (asks for this repository and your passphrase).
- Read a file by hand: \`age -d -i <recovery-code-file> bots/<bot>/home/MEMORY.md.age\`.
- Scinco's servers never store or read this repository. Delete it any time; your PC keeps working.
`)
  }
}

// ---------- helpers ----------

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80)

/** Allow-listed files of a bot home, relative paths. */
export function homeFiles(home: string): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number) => {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { return }
    for (const n of names) {
      if (n.startsWith('.') || n === 'node_modules') continue
      const full = join(dir, n)
      let st
      try { st = statSync(full) } catch { continue }
      const rel = relative(home, full).split('\\').join('/')
      if (st.isDirectory()) { if (depth < 4 && (rel === 'memory' || rel.startsWith('memory/'))) walk(full, depth + 1) }
      else if (st.isFile() && homeFileAllowed(rel)) out.push(rel)
    }
  }
  walk(home, 0)
  return out.sort()
}

function projectInfo(folder: string): { name: string; remote?: string } {
  const info: { name: string; remote?: string } = { name: basename(folder) }
  try {
    const cfg = readFileSync(join(folder, '.git', 'config'), 'utf8')
    const m = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(cfg)
    if (m) info.remote = m[1].replace(/\/\/[^/@]+@/, '//') // never a token in a URL
  } catch { /* not a git folder */ }
  return info
}

const clip = (s: string) => (s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) + '\n\n(… 잘림)' : s)
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ')

/** One turn as Markdown: the user's words and the bot's final reply. Tool calls are only counted. */
export function renderTurn(t: SavedTurn, bot: string, extra = compileExtra()): string {
  const done = t.events.find((e) => e.type === 'done') as { text?: string; status?: string; at?: number } | undefined
  const tools = t.events.filter((e) => e.type === 'tool').length
  const reply = (done?.text ?? '').trim() || (done?.status && done.status !== 'completed' ? `(${done.status})` : '')
  return `### 사용자 · ${stamp(t.startedAt)}\n\n${redact(clip(t.prompt.trim()), extra)}\n\n`
    + `### ${bot} · ${stamp(done?.at ?? t.startedAt)}${tools ? ` · 도구 ${tools}개` : ''}\n\n${redact(clip(reply), extra)}\n\n`
}

function turnDecisions(t: SavedTurn, extra: ReturnType<typeof compileExtra>): string[] {
  const asked = new Map<string, string>()
  for (const e of t.events) if (e.type === 'approval_request') asked.set(String(e.id), String(e.summary ?? e.title ?? e.command ?? '').slice(0, 200))
  const out: string[] = []
  for (const e of t.events) {
    if (e.type !== 'approval_resolved' || e.by !== 'user') continue
    const q = asked.get(String(e.id)) ?? ''
    out.push(redact(`${stamp(e.at ?? t.startedAt)} ${q.replace(/\s+/g, ' ')} → ${e.option ?? e.choice}`, extra))
  }
  return out
}

function summaryOf(bot: string, recent: SavedTurn[], extra: ReturnType<typeof compileExtra>): string {
  const lines = [`# ${bot}: 최근 상태`, '']
  for (const t of recent) {
    const done = t.events.find((e) => e.type === 'done') as { text?: string } | undefined
    const head = (done?.text ?? '').trim().split('\n').find((l) => l.trim()) ?? ''
    lines.push(`- ${stamp(t.startedAt)} ${t.prompt.replace(/\s+/g, ' ').slice(0, 120)}`, `  → ${head.slice(0, 200)}`)
  }
  return redact(lines.join('\n') + '\n', extra)
}

/** The bots the bridge knows, from its own state files (used by the CLI and by main.ts). */
export function botsFromState(stateDir: string, defaults: WriterBot): WriterBot[] {
  const saved = readJson<{ bots?: WriterBot[] }>(join(stateDir, 'bots.json'), {})
  const others = (saved.bots ?? []).filter((b) => b.id !== defaults.id).map((b) => ({ ...b, turnsFile: join(stateDir, `turns-${b.id}.json`) }))
  return [{ ...defaults, isDefault: true }, ...others]
}

export function deviceNames(stateDir: string): { name: string; first?: number; last?: number }[] {
  const raw = readJson<unknown>(join(stateDir, 'devices.json'), [])
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { devices?: unknown[] })?.devices) ? (raw as { devices: unknown[] }).devices : []
  return list
    .filter((d): d is { name: string; first?: number; last?: number; legacy?: boolean } => !!d && typeof (d as { name?: unknown }).name === 'string')
    .filter((d) => !d.legacy)
    .map((d) => ({ name: d.name, first: d.first, last: d.last }))
}
