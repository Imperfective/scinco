// Orca backend: drive one Orca chat (a bot's Home Chat or any chat agent) through the orca CLI on
// this host. Verified CLI surface (orca agent-context, Dec 2026):
//
//   send     orca agent send <session> <text> [--now] --json   -> result.requestId (receipt)
//   wait     orca agent wait <requestId> --timeout <s> --json   -> exit 0 done / 2 timed_out / 1 other
//   read     orca agent read <session> --limit <n> --json       -> result.entries[] {kind, role, text, name, state}
//   state    orca agent show <session> --json                   -> result.places[].state (working|blocked|waiting|done)
//   bot      orca bot chats --bot <name> --json                 -> the bot's chats (Home Chat id)
//
// Confirmations: no CLI verb answers a chat agent's permission prompt, so the bot asks in its reply
// instead, using the convention in confirm.ts (`확인 필요:` + `- option` lines). The bridge shows
// that as a confirm prompt on the glasses and sends `확인 응답: <option>` back to the same chat as
// a new message, then follows that turn too. A chat that still stops on a permission prompt is
// reported as a tool line (the bot's SOUL should use the convention instead).
// No verb interrupts a chat turn; `--now` steering is the closest thing. `orchestration send --to
// bot:<name>` needs a sender mailbox, which a plain HTTP bridge does not have, so it is not used.

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { answerFor, parseConfirm, parseQuestion } from '../confirm.ts'
import { execCommand, samePath, WIN } from '../platform.ts'
import { familyOf, modelLabel, type CatalogModel } from '../models.ts'
import { claudeSettingsFile, countLines, parseClaudeTerminal, restoreDefaults, SET_EFFORT_RE, SET_MODEL_RE, snapshotDefaults } from '../session-model.ts'
import { HttpError, type Adapter, type AgentSettings, type ApprovalChoice, type Emit, type SessionInfo, type TurnHandle } from '../types.ts'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}
export type OrcaRunner = (args: string[], timeoutMs: number) => Promise<ExecResult>

export function cliRunner(bin = 'orca'): OrcaRunner {
  return (args, timeoutMs) =>
    new Promise((resolve) => {
      execCommand(bin, args, { timeout: timeoutMs, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
        resolve({ code, stdout: String(stdout), stderr: String(stderr) })
      })
    })
}

/** One call to the local Orca runtime (what the orca CLI itself does over its socket). */
export type OrcaRpc = (method: string, params: Record<string, unknown>) => Promise<any>

/** Where a running Orca writes its endpoint and token. */
function runtimeFilePath(): string {
  if (!WIN) return `${homedir()}/.orca/orca-runtime.json`
  return join(process.env.ORCA_USER_DATA_PATH || join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'orca'), 'orca-runtime.json')
}

/**
 * The Orca runtime's own RPC over its unix socket (`~/.orca/orca-runtime.json`: endpoint + token) or,
 * on Windows, its named pipe (%APPDATA%\orca\orca-runtime.json),
 * newline-delimited JSON `{id, authToken, method, params}` like the CLI. Used only for chat options
 * (model / effort), which the CLI has no verb for; Orca's chat model picker uses the same method.
 */
export function socketRpc(runtimeFile = runtimeFilePath()): OrcaRpc {
  return (method, params) =>
    new Promise((resolve, reject) => {
      let rt: any
      try {
        rt = JSON.parse(readFileSync(runtimeFile, 'utf8'))
      } catch (err) {
        return reject(new Error(`cannot read ${runtimeFile}: ${err}`))
      }
      const ep = (rt.transports ?? []).find((t: any) => t.kind === (WIN ? 'named-pipe' : 'unix'))?.endpoint
      if (!ep || !rt.authToken) return reject(new Error('no Orca runtime socket'))
      const sock = connect(ep)
      let buf = ''
      const timer = setTimeout(() => (sock.destroy(), reject(new Error(`orca ${method} timed out`))), 20_000)
      sock.on('data', (d) => {
        buf += d
        const i = buf.indexOf('\n')
        if (i < 0) return
        clearTimeout(timer)
        sock.end()
        try {
          const j = JSON.parse(buf.slice(0, i))
          if (j.ok === false) return reject(new Error(j.error?.message ?? `orca ${method} failed`))
          resolve(j.result)
        } catch (err) {
          reject(err)
        }
      })
      sock.on('error', (err) => (clearTimeout(timer), reject(err)))
      sock.write(JSON.stringify({ id: randomUUID(), authToken: rt.authToken, method, params }) + '\n')
    })
}

/** Orca's canonical JSON (sorted keys) for operation fingerprints. */
function canon(e: unknown): string {
  if (e === null || typeof e !== 'object') return JSON.stringify(e ?? null)
  if (Array.isArray(e)) return `[${e.map(canon).join(',')}]`
  return `{${Object.entries(e).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${JSON.stringify(k)}:${canon(v)}`).join(',')}}`
}

/** One `worker-list` row, from the concise or the `--full` record. */
export interface WorkerRow {
  dispatchId: string
  taskId?: string
  runId?: string
  state?: string
  outcome?: string
  liveness?: string
  terminal?: string
  terminalState?: string
  workspace?: string
  coordinatedFrom?: string | null
  /** The agent session it runs in (`resource.endpointIncarnation` "structured:<orcaSessionId>"). */
  agentSession?: string
  /** 0.8.5: the agent CLI it was launched with (`projection.provider.id`) and the model then. */
  agent?: string
  launchModel?: string
}

/** Concise and `--full` worker-list rows name the same things differently. */
export function normalizeWorker(w: any): WorkerRow {
  const p = w.projection ?? {}
  return {
    dispatchId: String(w.dispatchId ?? p.dispatchId ?? ''),
    taskId: w.taskId ?? p.taskId,
    runId: w.runId ?? p.runId,
    state: w.state ?? w.workerState ?? p.stage?.worker,
    outcome: w.outcome ?? p.outcome,
    liveness: typeof w.liveness === 'string' ? w.liveness : (p.liveness?.verdict ?? w.liveness?.verdict),
    terminal: w.terminal ?? w.agentTerminalHandle ?? w.resource?.terminalHandle,
    agent: typeof w.agent === 'string' ? w.agent : typeof p.provider?.id === 'string' ? p.provider.id : undefined,
    launchModel: typeof w.model === 'string' ? w.model : typeof p.provider?.model === 'string' ? p.provider.model : undefined,
    terminalState: w.terminalState,
    workspace: w.workspace ?? w.resource?.worktreeId ?? p.workspace?.id,
    coordinatedFrom: w.coordinatedFrom ?? null,
    agentSession: /^structured:([0-9a-f-]{36})$/i.exec(String(w.resource?.endpointIncarnation ?? ''))?.[1],
  }
}

/** One orchestration task (`task-list --full`), for naming and showing workers no bot started. */
export interface TaskRow {
  id: string
  title: string
  spec?: string
  status?: string
  /** The worker's report (worker_done), once it finished. */
  subject?: string
  body?: string
  createdAt?: number
  completedAt?: number
}

/** The tag a bot puts in its Run's objective ("[bot:research] Research"), so its workers are its own. */
export const RUN_TAG = /\[bot:([\w-]+)\]/

/**
 * What every bot's adapter reads from the same Orca: agents, workers (with their Run), Runs and the
 * model catalog. Shared by all bots so several of them do not multiply the CLI calls; each list is
 * cached briefly and concurrent readers share one call.
 */
export class OrcaDirectory {
  private run: OrcaRunner
  private cache = new Map<string, { at: number; value: Promise<any> }>()

  constructor(run: OrcaRunner = cliRunner()) {
    this.run = run
  }

  private async orca(args: string[], what: string, timeoutMs = 30_000): Promise<Record<string, any>> {
    return parse(await this.run([...args, '--json'], timeoutMs), what)
  }

  private cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < ttlMs) return hit.value
    const value = load()
    this.cache.set(key, { at: Date.now(), value })
    value.catch(() => this.cache.get(key)?.value === value && this.cache.delete(key))
    return value
  }

  /** Forget cached lists (after a stop / release, the next read is fresh). */
  invalidate(): void {
    this.cache.clear()
  }

  agents(): Promise<any[]> {
    return this.cached('agents', 4000, async () => {
      const res = await this.orca(['agent', 'list'], 'agent list')
      return Array.isArray(res.agents) ? res.agents : []
    })
  }

  /** Supervised workers, newest first, with the Run each belongs to (`--full` carries runId). */
  workers(): Promise<WorkerRow[]> {
    return this.cached('workers', 4000, async () => {
      const wl = await this.orca(['orchestration', 'worker-list', '--limit', '100', '--full'], 'worker-list').catch(() => null)
      return (Array.isArray(wl?.workers) ? wl!.workers : []).map(normalizeWorker).filter((w: WorkerRow) => w.dispatchId)
    })
  }

  /** Run id -> the bot its objective is tagged for (`[bot:<id>]`). Untagged Runs are not listed. */
  runTags(): Promise<Map<string, string>> {
    return this.cached('runs', 20_000, async () => {
      const res = await this.orca(['orchestration', 'run-list'], 'run-list').catch(() => null)
      const tags = new Map<string, string>()
      for (const r of Array.isArray(res?.runs) ? res!.runs : []) {
        const m = RUN_TAG.exec(String(r.objective ?? ''))
        if (r.id && m) tags.set(String(r.id), m[1])
      }
      return tags
    })
  }

  /**
   * The tasks of one Run by id (0.7.2, for sessions no bot started): title, and once reported, the
   * worker's own report (subject + body). `task-list --run <id> --full`.
   */
  tasks(runId: string): Promise<Map<string, TaskRow>> {
    return this.cached(`tasks:${runId}`, 20_000, async () => {
      const res = await this.orca(['orchestration', 'task-list', '--run', runId, '--full'], 'task-list').catch(() => null)
      const out = new Map<string, TaskRow>()
      for (const t of Array.isArray(res?.tasks) ? res!.tasks : []) {
        if (!t?.id) continue
        let report: any = null
        try {
          report = typeof t.result === 'string' ? JSON.parse(t.result) : t.result
        } catch {
          report = null
        }
        const time = (v: unknown) => (v ? Date.parse(String(v).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(String(v)) ? '' : 'Z')) || undefined : undefined)
        out.set(String(t.id), {
          id: String(t.id),
          title: String(t.task_title ?? t.title ?? t.display_name ?? ''),
          spec: typeof t.spec === 'string' ? t.spec : undefined,
          status: t.status ? String(t.status) : undefined,
          subject: report?.subject ? String(report.subject) : undefined,
          body: report?.body ? String(report.body) : undefined,
          createdAt: time(t.created_at),
          completedAt: time(t.completed_at),
        })
      }
      return out
    })
  }

  /** Full model ids and labels Orca resolves Claude's aliases to (`orca agent models`). */
  catalog(agent = 'claude'): Promise<CatalogModel[]> {
    return this.cached(`models:${agent}`, 3600_000, async () => {
      const res = await this.orca(['agent', 'models', '--agent', agent], 'agent models').catch(() => null)
      return (Array.isArray(res?.models) ? res!.models : []).map((m: any) => ({
        id: String(m.resolvedModel ?? m.id),
        label: m.label ? String(m.label) : undefined,
        efforts: Array.isArray(m.efforts) ? m.efforts.map((e: any) => String(e?.value ?? e)) : undefined,
      }))
    })
  }
}

/** Effort levels the glasses offer when the runtime does not list them. */
const DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** What the bridge needs to message one worker directly. */
interface WorkerIo {
  agentSession?: string
  agentKind?: string
  /** The agent CLI (`claude`, `codex`). */
  agent?: string
  /** The agent's state in Orca (working, blocked, waiting, done, …). */
  agentState?: string
  terminal?: string
  terminalState?: string
  liveness?: string
}

export interface OrcaOptions {
  /**
   * `session:<orca_session_id>`, `bot:<name>` (the bot's Home Chat), or `home:<dir>`: a long-lived
   * Claude chat session in that folder (the Glass coordinator), launched by the bridge if none is
   * open and relaunched if it dies. `<dir>` must be registered in Orca (`orca repo add --kind folder`).
   */
  target: string
  /** Where `home:` remembers its session id across bridge restarts. */
  sessionFile?: string
  /** Agent id for `home:` launches (default claude). */
  agent?: string
  run?: OrcaRunner
  pollMs?: number
  waitTimeoutS?: number
  stopText?: string
  /** Idle polling interval for messages outside bridge turns (0 = off). */
  watchMs?: number
  /** Runtime RPC for chat options (model / effort). Default: the local runtime socket. */
  rpc?: OrcaRpc
  /** 0.8.5: Claude Code's user settings, put back after `/model` in a session's terminal. */
  claudeSettingsFile?: string
  /** 0.8.5: how often / how long to read a terminal for the `/model` confirmation. */
  terminalPollMs?: number
  terminalWaitMs?: number
  /** Agents / workers / Runs shared with the other bots' adapters (default: its own). */
  directory?: OrcaDirectory
  /**
   * Several bots (0.7.0): which workers are this bot's. A worker belongs to the bot its Run is
   * tagged for (`[bot:<id>]` in the objective); the default bot (Glass) also keeps untagged Runs
   * and those of bots that no longer exist. Unset: every local worker (one bot).
   */
  owner?: { bot: string; isDefault: boolean; known: () => ReadonlySet<string> }
  /**
   * 0.7.2, a group of sessions no bot started: exactly the workers this picks (instead of `owner`),
   * every one of them (no two-day / twelve-row cut), named from their task. Such an adapter has no
   * chat of its own: only sessions / stopSession / direct are used.
   */
  select?: (w: WorkerRow, tags: ReadonlyMap<string, string>) => boolean
}

interface Entry {
  kind?: string
  role?: string
  text?: string
  name?: string
  state?: string
}

interface OrcaTurn {
  stopped: boolean
  promptNoted: boolean
  /** Pending bot confirm question: resolves with the chosen option text, or null on stop. */
  confirm: { id: string; answer: (option: string | null | undefined) => void } | null
}

const SESSION_RE = /^(?:orca_session_id:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parse(r: ExecResult, what: string): Record<string, any> {
  try {
    const j = JSON.parse(r.stdout)
    if (j.ok === false) throw new Error(j.error?.message ?? 'not ok')
    return j.result ?? j
  } catch (err) {
    throw new Error(`orca ${what} failed (exit ${r.code}): ${err instanceof Error ? err.message : err} ${r.stderr}`.trim())
  }
}

/** Depth-first search for the first value under a key matching `re`. */
function findKey(obj: unknown, re: RegExp): unknown {
  if (!obj || typeof obj !== 'object') return undefined
  for (const [k, v] of Object.entries(obj)) if (re.test(k) && (typeof v === 'string' || typeof v === 'number')) return v
  for (const v of Object.values(obj)) {
    const hit = findKey(v, re)
    if (hit !== undefined) return hit
  }
  return undefined
}

export class OrcaAdapter implements Adapter {
  readonly name = 'orca'
  private opts: Required<Omit<OrcaOptions, 'run' | 'sessionFile' | 'rpc' | 'directory' | 'owner' | 'select' | 'claudeSettingsFile'>> & {
    claudeSettingsFile?: string
    run: OrcaRunner; sessionFile?: string; rpc: OrcaRpc; directory: OrcaDirectory; owner?: OrcaOptions['owner']; select?: OrcaOptions['select']
  }
  private watcher: NodeJS.Timeout | undefined
  private session: string | null = null
  /** Text of the newest assistant message already shown to the owner (turn reply or notice). */
  private lastSeen: string | null = null
  private turns = new Map<string, OrcaTurn>()

  constructor(opts: OrcaOptions) {
    const run = opts.run ?? cliRunner()
    this.opts = {
      run,
      directory: opts.directory ?? new OrcaDirectory(run),
      owner: opts.owner,
      select: opts.select,
      pollMs: opts.pollMs ?? 1500,
      waitTimeoutS: opts.waitTimeoutS ?? 30,
      stopText: opts.stopText ?? 'STOP: 지금 하던 작업을 멈추고, 바꾼 것과 남은 것만 짧게 보고해 주세요.',
      target: opts.target,
      sessionFile: opts.sessionFile,
      agent: opts.agent ?? 'claude',
      watchMs: opts.watchMs ?? 0,
      rpc: opts.rpc ?? socketRpc(),
      claudeSettingsFile: opts.claudeSettingsFile,
      terminalPollMs: opts.terminalPollMs ?? 300,
      terminalWaitMs: opts.terminalWaitMs ?? 8000,
    }
  }

  get target(): string {
    return this.opts.target
  }

  private async orca(args: string[], what: string, timeoutMs = 30_000): Promise<Record<string, any>> {
    return parse(await this.opts.run([...args, '--json'], timeoutMs), what)
  }

  /** Resolves the target to an `orca_session_id:` chat id (cached until `forgetSession`). */
  async resolveSession(): Promise<string> {
    if (this.session) return this.session
    const [kind, ...rest] = this.opts.target.split(':')
    const value = rest.join(':')
    const norm = (id: unknown) => (String(id).startsWith('orca_session_id:') ? String(id) : `orca_session_id:${id}`)
    if (kind === 'session' || SESSION_RE.test(this.opts.target)) {
      return (this.session = norm(kind === 'session' ? value : this.opts.target))
    }
    if (kind === 'home' && value) return (this.session = await this.homeSession(value))
    if (kind !== 'bot' || !value) throw new Error(`ORCA_TARGET must be session:<id>, bot:<name> or home:<dir>, got ${this.opts.target}`)
    const res = await this.orca(['bot', 'chats', '--bot', value], 'bot chats')
    const chats: any[] = Array.isArray(res.chats) ? res.chats : Array.isArray(res) ? res : []
    const home = chats.find((c) => c.home === true && !c.closed) ?? chats.find((c) => /home/i.test(String(c.title ?? c.kind ?? ''))) ?? chats[0]
    const id = findKey(home, /orcaSessionId|sessionId/i) ?? findKey(home, /^id$/)
    if (!id) throw new Error(`could not find a chat session for bot ${value}`)
    return (this.session = norm(id))
  }

  /**
   * While no bridge turn runs, poll the chat and publish assistant messages that appeared since the
   * last one the owner saw (a worker finished, a scheduled check, ...).
   */
  watch(publish: (text: string) => void): void {
    if (!this.opts.watchMs) return
    let busy = false
    const tick = async () => {
      if (busy || this.turns.size > 0) return
      busy = true
      try {
        // home: brings Glass up here too, so a restarted bridge still hears worker reports.
        const session = this.session ?? (await this.resolveSession())
        const entries = await this.read(session)
        const replies = entries.filter((e) => e.role === 'assistant' && e.text).map((e) => e.text!)
        if (this.lastSeen === null) {
          this.lastSeen = replies.at(-1) ?? ''
          // A bridge restart must not lose Glass's open question: if the chat ends with an
          // unanswered "확인 필요:" block, show it again (nothing older is replayed).
          const last = entries.filter((e) => e.kind !== 'tool').at(-1)
          if (last?.role === 'assistant' && last.text && parseConfirm(last.text) && this.turns.size === 0) publish(last.text)
          return
        }
        const from = replies.lastIndexOf(this.lastSeen)
        const fresh = from >= 0 ? replies.slice(from + 1) : replies.slice(-1).filter((t) => t !== this.lastSeen)
        if (this.turns.size > 0) return // a turn started while we were reading; it owns these
        for (const text of fresh) publish(text)
        if (fresh.length) this.lastSeen = fresh.at(-1)!
      } catch {
        // transient CLI failure: try again next tick
      } finally {
        busy = false
      }
    }
    this.watcher = setInterval(() => void tick(), this.opts.watchMs)
    this.watcher.unref()
  }

  /** The bot was removed: stop polling its chat. */
  dispose(): void {
    clearInterval(this.watcher)
    this.watcher = undefined
  }

  /**
   * "봇 끄기" (0.7.0): ends this bot's chat in Orca (agentSession.close, what closing the chat tab
   * does). Its folder, notes and workers are left alone. Nothing to close: no warning.
   */
  async closeBot(): Promise<{ warning?: string }> {
    this.dispose()
    const session = this.session ?? (this.opts.sessionFile && existsSync(this.opts.sessionFile) ? readFileSync(this.opts.sessionFile, 'utf8').trim() : '')
    if (!session) return {}
    try {
      await this.opts.rpc('agentSession.close', { sessionId: session.replace(/^orca_session_id:/, '') })
    } catch (err) {
      return { warning: String(err instanceof Error ? err.message : err).slice(0, 200) }
    }
    this.session = null
    if (this.opts.sessionFile) writeFileSync(this.opts.sessionFile, '')
    return {}
  }

  /** Drops the cached session so the next turn re-resolves (and for `home:`, relaunches). */
  private forgetSession(): void {
    this.session = null
    if (this.opts.sessionFile) writeFileSync(this.opts.sessionFile, '')
  }

  private async alive(session: string): Promise<boolean> {
    const res = await this.orca(['agent', 'show', session], 'agent show').catch(() => null)
    return Array.isArray(res?.places) && res.places.length > 0
  }

  /** Saved session if still open, else an open chat of `agent` in `dir`, else a new launch. */
  private async homeSession(dir: string): Promise<string> {
    const file = this.opts.sessionFile
    const saved = file && existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
    const remember = (id: string) => {
      const full = id.startsWith('orca_session_id:') ? id : `orca_session_id:${id}`
      if (file) writeFileSync(file, full + '\n')
      return full
    }
    if (saved && (await this.alive(saved))) return saved
    const listed = await this.orca(['agent', 'list'], 'agent list')
    const open = (listed.agents ?? []).find((a: any) =>
      a.kind === 'chat' && a.agent === this.opts.agent && (WIN ? samePath(String(a.worktreeId ?? '').replace(/^.*?::/, ''), dir) : String(a.worktreeId ?? '').endsWith(`::${dir}`)))
    if (open?.orcaSessionId) return remember(open.orcaSessionId)
    const launched = await this.orca(
      ['agent', 'launch', '--agent', this.opts.agent, '--worktree', `path:${dir}`, '--surface', 'chat'], 'agent launch', 120_000)
    const id = findKey(launched, /orcaSessionId|sessionId/i)
    if (!id) throw new Error(`agent launch gave no chat session id: ${JSON.stringify(launched).slice(0, 300)}`)
    return remember(String(id))
  }

  private async read(session: string): Promise<Entry[]> {
    const res = await this.orca(['agent', 'read', session, '--limit', '100'], 'agent read')
    return Array.isArray(res.entries) ? res.entries : []
  }

  private async state(session: string): Promise<string | undefined> {
    const res = await this.orca(['agent', 'show', session], 'agent show').catch(() => null)
    const places: any[] = res?.places ?? []
    return places.map((p) => p.state).find(Boolean)
  }

  start(turnId: string, text: string, emit: Emit): TurnHandle {
    const turn: OrcaTurn = { stopped: false, promptNoted: false, confirm: null }
    this.turns.set(turnId, turn)
    const finished = this.drive(turnId, text, emit, turn)
      .catch((err: unknown) => emit({ type: 'done', status: 'failed', text: String(err instanceof Error ? err.message : err) }))
      .finally(() => this.turns.delete(turnId))
    return { finished }
  }

  /**
   * One glasses turn = one or more chat exchanges: send, follow until the chat turn ends, and if
   * the reply ends with a confirm block, ask the owner and send the answer as the next message.
   */
  private async drive(turnId: string, text: string, emit: Emit, turn: OrcaTurn): Promise<void> {
    let session = await this.resolveSession()
    let message = text
    for (let round = 1; ; round++) {
      let reply
      try {
        reply = await this.exchange(session, message, emit, turn)
      } catch (err) {
        // A dead or closed chat refuses the send: re-resolve once (home: relaunches) and retry.
        if (!/agent send/.test(String(err)) || (await this.alive(session))) throw err
        emit({ type: 'tool', name: 'orca', detail: '세션이 닫혀 다시 엽니다' })
        this.forgetSession()
        session = await this.resolveSession()
        reply = await this.exchange(session, message, emit, turn)
      }
      if (reply.outcome !== 'completed' || turn.stopped) {
        return emit({ type: 'done', status: turn.stopped ? 'cancelled' : reply.outcome, text: reply.text })
      }
      const ask = reply.text ? parseQuestion(reply.text) : null
      if (!ask) return emit({ type: 'done', status: 'completed', text: reply.text })
      const id = `${turnId}-c${round}`
      const answer = new Promise<string | null | undefined>((resolve) => (turn.confirm = { id, answer: resolve }))
      emit({
        type: 'approval_request', id, summary: ask.question, choices: ['once', 'deny'],
        options: ask.options, ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}),
        ...(ask.command ? { command: ask.command } : {}), ...(ask.source !== 'convention' ? { soft: true } : {}),
      })
      const option = await answer
      turn.confirm = null
      if (option === null || turn.stopped) return emit({ type: 'done', status: 'cancelled', text: '확인 대기 중 중단됨' })
      // No answer to an inferred question: end the turn quietly, Glass is not blocked on it.
      if (option === undefined) return emit({ type: 'done', status: 'completed', text: reply.text })
      message = answerFor(ask, option)
    }
  }

  /** Sends one message and follows the chat turn it starts until `agent wait` reports it ended. */
  private async exchange(
    session: string, text: string, emit: Emit, turn: OrcaTurn,
  ): Promise<{ outcome: 'completed' | 'failed' | 'cancelled'; text?: string }> {
    const sent = await this.orca(['agent', 'send', session, text], 'agent send')
    // The receipt shape is not in the CLI schema; `parse` already stripped the RPC envelope, so a
    // bare `id` inside `result` is the receipt's own.
    const requestId = String(findKey(sent, /^requestId$|request_id|^request$/i) ?? findKey(sent, /^id$/) ?? '')
    if (!requestId) throw new Error(`orca agent send returned no request id: ${JSON.stringify(sent)}`)
    emit({ type: 'tool', name: 'orca', detail: `sent to ${this.opts.target}`, phase: 'start' })

    let emitted = 0
    const pump = async () => {
      const entries = await this.read(session)
      // This exchange's entries are everything after the last user message carrying our text.
      let start = -1
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].role === 'user' && (entries[i].text ?? '').includes(text.slice(0, 200))) {
          start = i + 1
          break
        }
      }
      if (start < 0) return entries.slice(entries.length)
      const mine = entries.slice(start)
      for (const e of mine.slice(emitted)) {
        if (e.kind === 'tool') emit({ type: 'tool', name: e.name ?? 'tool', detail: e.state, phase: 'end' })
        // The confirm block itself becomes the prompt; stream only the text before it.
        else if (e.role === 'assistant' && e.text) {
          const ask = parseConfirm(e.text)
          const shown = ask ? ask.preface : e.text
          if (shown) emit({ type: 'delta', text: shown + '\n' })
        }
      }
      emitted = mine.length
      return mine
    }
    const watchState = async () => {
      const st = await this.state(session)
      if ((st === 'blocked' || st === 'waiting') && !turn.promptNoted) {
        turn.promptNoted = true
        emit({ type: 'tool', name: 'orca', detail: '권한 프롬프트 대기 중 (봇은 "확인 필요:" 규칙으로 물어야 함)' })
      }
    }

    let outcome: 'completed' | 'failed' | 'cancelled' | null = null
    const waiter = (async () => {
      for (;;) {
        const r = await this.opts.run(
          ['agent', 'wait', requestId, '--timeout', String(this.opts.waitTimeoutS), '--json'],
          (this.opts.waitTimeoutS + 15) * 1000,
        )
        if (r.code === 2) continue // timed_out: still running
        outcome = r.code === 0 ? (turn.stopped ? 'cancelled' : 'completed') : 'failed'
        return
      }
    })()
    while (outcome === null) {
      await Promise.race([waiter, new Promise((r) => setTimeout(r, this.opts.pollMs))])
      await pump().catch(() => [])
      if (outcome === null) await watchState()
    }
    const mine = await pump()
    const last = [...mine].reverse().find((e) => e.role === 'assistant' && e.text)
    if (last?.text) this.lastSeen = last.text
    return { outcome, text: last?.text }
  }

  private sessionCache: { at: number; list: SessionInfo[] } | null = null
  /** How to reach each listed worker directly (chat session / terminal), by session row id. */
  private io = new Map<string, WorkerIo & { launchModel?: string }>()
  /** 0.8.5: what the bridge last set on a terminal session (when its screen no longer shows it). */
  private termSet = new Map<string, { model?: string; effort?: string }>()

  /**
   * Glass's other sessions, for the glasses home screen:
   *  - the supervised workers Glass started (`orchestration worker-list`, rows with no
   *    `coordinatedFrom`: a local coordinator, i.e. Glass, not the MacBook), each matched to its agent
   *    (`agent list`, same worktree) for title, state and last message. These carry `dispatchId` and
   *    `canStop`.
   * Only those (0.6.0): chats and terminals Glass did not start are never listed, so nothing here
   * can stop, close or message them. Running ones always; finished ones from the last two days.
   */
  async sessions(): Promise<SessionInfo[]> {
    if (this.sessionCache && Date.now() - this.sessionCache.at < 5000) return this.sessionCache.list
    const select = this.opts.select
    // A group (select) has no chat of its own: never resolve (home: would launch one).
    const main = select ? '' : (await this.resolveSession().catch(() => '')).replace(/^orca_session_id:/, '')
    const dir = this.opts.directory
    const owner = this.opts.owner
    const [all, rows, tags] = await Promise.all([dir.agents(), dir.workers(), owner || select ? dir.runTags() : Promise.resolve(new Map<string, string>())])
    const agents: any[] = all.filter((a: any) => a.orcaSessionId && a.orcaSessionId !== main)
    const mine = (w: WorkerRow) => {
      if (!owner) return true
      const tag = w.runId ? tags.get(w.runId) : undefined
      return tag === owner.bot || (owner.isDefault && (!tag || !owner.known().has(tag)))
    }
    const workers = select ? rows.filter((w) => select(w, tags)) : rows.filter((w) => !w.coordinatedFrom && mine(w))
    // Groups: each worker's task (its title, and its report once done) names and fills the row.
    const tasks = new Map<string, TaskRow>()
    if (select) {
      const runs = [...new Set(workers.map((w) => w.runId).filter((r): r is string => !!r))]
      for (const m of await Promise.all(runs.map((r) => dir.tasks(r).catch(() => new Map<string, TaskRow>())))) for (const [k, v] of m) tasks.set(k, v)
    }
    const flat = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
    const now = Date.now()
    const used = new Set<string>()
    const row = (a: any | undefined, w: WorkerRow | undefined): SessionInfo => {
      const task = w?.taskId ? tasks.get(w.taskId) : undefined
      const report = task?.subject ? [task.subject, task.body].filter(Boolean).join('\n\n') : ''
      const text = String(a?.lastAssistantMessage || report || (task?.spec ? `할 일: ${task.spec}` : ''))
      const running = !!w && w.liveness !== 'exited' && (w.outcome === 'in_progress' || /^(starting|ready|working|blocked|waiting)$/.test(String(w.state ?? '')))
      const asks = a?.state === 'blocked' || a?.state === 'waiting'
      const state: SessionInfo['state'] = w
        ? running ? (asks ? 'answer' : 'working') : 'done'
        : a?.state === 'working' ? 'working' : asks ? 'answer' : 'done'
      const ask = state === 'answer' ? parseQuestion(text)?.question : undefined
      const lines = text.split('\n').map((l) => flat(l).replace(/^[-•·]\s+/, '')).filter(Boolean)
      const fallback = w ? (running ? '작업 중' : `끝남 · ${w.outcome ?? w.state ?? ''}`.trim()) : ''
      // Stop a running worker; close the terminal of a finished one Orca still holds (not one the
      // owner kept open: worker-release never closes that).
      const canStop = !!w && (running || w.terminalState === 'active' || w.terminalState === 'reclaimable')
      const id = a ? `orca_session_id:${a.orcaSessionId}` : `dispatch:${w!.dispatchId}`
      this.io.set(id, {
        agentSession: a?.orcaSessionId, agentKind: a?.kind, agent: a?.agent, agentState: a?.state,
        terminal: w?.terminal, terminalState: w?.terminalState, liveness: w?.liveness, launchModel: w?.launchModel,
      })
      const termOpen = !!w?.terminal && /^(active|retained|reclaimable)$/.test(w.terminalState ?? '') && w.liveness !== 'exited'
      // 0.8.5: chats take Orca's chat options; only Claude Code's terminal takes /model with an argument.
      const settings = a?.kind === 'chat' && a.orcaSessionId ? 'chat' as const
        : a?.kind !== 'chat' && termOpen && String(a?.agent ?? w?.agent ?? '') === 'claude' ? 'terminal' as const : undefined
      return {
        id,
        name: flat(String(a?.title || task?.title.replace(/\.{3}$/, '…') || a?.workspace || w?.taskId || a?.agent || '세션')).slice(0, 80),
        state,
        summary: ask ?? (state === 'done' ? (task?.subject ? flat(task.subject) : lines[0]) : lines.at(-1)) ?? fallback,
        text: (text || fallback).slice(0, 6000),
        updatedAt: Number(a?.updatedAt ?? 0) || task?.completedAt || task?.createdAt || undefined,
        ...(w ? { dispatchId: String(w.dispatchId), canStop } : {}),
        ...(state === 'done' && w?.outcome === 'failed' ? { failed: true } : {}),
        ...(a?.agent ? { agent: String(a.agent) } : {}),
        ...(settings ? { settings } : {}),
      }
    }
    // Each worker's own agent session first (exact), then the newest unused agent in its folder.
    const exact = new Map<WorkerRow, any>()
    for (const w of workers) {
      const a = w.agentSession && !used.has(w.agentSession) ? agents.find((x) => x.orcaSessionId === w.agentSession) : undefined
      if (a) (used.add(a.orcaSessionId), exact.set(w, a))
    }
    const list: SessionInfo[] = []
    for (const w of workers) {
      const ws = String(w.workspace ?? '')
      let a = exact.get(w)
      if (!a && !w.agentSession) {
        a = agents
          .filter((x) => x.worktreeId === ws && !used.has(x.orcaSessionId))
          .sort((x, y) => Number(y.updatedAt ?? 0) - Number(x.updatedAt ?? 0))[0]
        if (a) used.add(a.orcaSessionId)
      }
      list.push(row(a, w))
    }
    const shown = select
      ? list.sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0))
      : list
        .filter((s) => s.state !== 'done' || now - (s.updatedAt ?? 0) < 48 * 3600_000)
        .sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0))
        .slice(0, 12)
    this.sessionCache = { at: Date.now(), list: shown }
    return shown
  }

  /**
   * Stops one worker Glass started, by its Dispatch: `worker-stop` while it runs (fences the
   * Dispatch, closes its agent terminal and helpers, never the worktree), `worker-release` once it
   * has settled (closes the terminal Orca still holds). Nothing else is touched.
   */
  async stopSession(id: string): Promise<{ action: 'stopped' | 'released' }> {
    this.sessionCache = null
    this.opts.directory.invalidate()
    const s = (await this.sessions()).find((x) => x.id === id || x.dispatchId === id)
    if (!s?.dispatchId || !/^ctx_[\w-]+$/.test(s.dispatchId)) throw new HttpError(404, `no worker session ${id}`)
    if (!s.canStop) throw new HttpError(409, `${s.name} 은(는) 이미 꺼져 있어요`)
    const action = s.state === 'done' ? 'released' : 'stopped'
    const verb = action === 'stopped' ? 'worker-stop' : 'worker-release'
    await this.orca(['orchestration', verb, '--dispatch', s.dispatchId], verb, 60_000).catch((err) => {
      throw new HttpError(502, String(err instanceof Error ? err.message : err).slice(0, 300))
    })
    this.sessionCache = null
    this.opts.directory.invalidate()
    return { action }
  }

  /**
   * "직접 지시": the owner's words straight to one worker Glass started. A chat worker gets them as a
   * chat message (`agent send`); a terminal worker whose terminal is still open gets them typed into
   * its prompt (`terminal send --enter`, as if the owner typed in that terminal). The bridge has no
   * mailbox of its own, so `orchestration send` cannot be used. No live input left (terminal
   * released): `glass`, and the bridge asks Glass to carry it.
   */
  async direct(id: string, text: string): Promise<{ via: 'chat' | 'terminal' | 'glass' }> {
    const s = (await this.sessions()).find((x) => x.id === id || x.dispatchId === id)
    if (!s?.dispatchId) throw new HttpError(404, `no worker session ${id}`)
    const io = this.io.get(s.id) ?? {}
    const fail = (err: unknown) => {
      throw new HttpError(502, String(err instanceof Error ? err.message : err).slice(0, 300))
    }
    if (io.agentKind === 'chat' && io.agentSession) {
      await this.orca(['agent', 'send', `orca_session_id:${io.agentSession}`, text], 'agent send').catch(fail)
      return { via: 'chat' }
    }
    const open = io.terminal && /^(active|retained|reclaimable)$/.test(io.terminalState ?? '') && io.liveness !== 'exited'
    if (open) {
      await this.orca(['terminal', 'send', '--terminal', io.terminal!, '--text', text, '--enter'], 'terminal send').catch(fail)
      return { via: 'terminal' }
    }
    return { via: 'glass' }
  }

  /** The Glass chat's model and effort, from Orca's own chat options. */
  async agentSettings(): Promise<AgentSettings> {
    const sessionId = (await this.resolveSession()).replace(/^orca_session_id:/, '')
    return this.chatSettings(sessionId, this.opts.agent)
  }

  /**
   * Changes the Glass chat's model / effort the way Orca's chat picker does (agentSession.setOption:
   * persisted on the chat, used from its next turn), then reads them back to confirm.
   */
  async setAgentSettings(change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const sessionId = (await this.resolveSession()).replace(/^orca_session_id:/, '')
    return this.setChatSettings(sessionId, this.opts.agent, change)
  }

  /** Model and effort of any Orca chat (the bot's, or a session's), from Orca's own chat options. */
  private async chatSettings(sessionId: string, agent: string): Promise<AgentSettings> {
    const r = await this.opts.rpc('agentSession.options', { sessionId })
    const models: any[] = Array.isArray(r?.models) ? r.models : []
    const cur = r?.current ?? {}
    const of = models.find((m) => m.id === cur.model)
    // The model's own levels; none for a model that has none (Haiku); the usual five when unknown
    // (a full model id the catalog has not described).
    const efforts: string[] = of?.efforts?.length ? of.efforts.map((e: any) => String(e.value))
      : of && of.effortsKnown !== false ? [] : DEFAULT_EFFORTS
    // "Opus 5.5": the chat lists aliases; the version comes from the full id Orca resolves each to.
    const catalog = await this.opts.directory.catalog(agent).catch(() => [])
    const label = (id: string, given?: string) => modelLabel(id, catalog, given)
    return {
      model: cur.model ?? null,
      effort: cur.effort ?? null,
      models: models.map((m) => ({ id: String(m.id), label: label(String(m.id), m.label ? String(m.label) : undefined) })),
      modelLabel: cur.model ? label(String(cur.model), of?.label) : null,
      efforts,
      agent,
      how: 'Orca 채팅 설정 (agentSession.setOption)',
    }
  }

  private async setChatSettings(sessionId: string, agent: string, change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const before = await this.chatSettings(sessionId, agent)
    if (change.model && !before.models.some((m) => m.id === change.model)) throw new HttpError(400, `unknown model ${change.model}`)
    const set = async (key: 'model' | 'effort', value: string) => {
      const fields = { key, value }
      const envelope = {
        sessionId,
        clientOperationId: `${Date.now()}-${randomUUID().replaceAll('-', '')}`,
        expectedRuntimeFence: null,
        payloadFingerprint: createHash('sha256').update(canon({ method: 'agentSession.setOption', sessionId, fields })).digest('hex'),
      }
      await this.opts.rpc('agentSession.setOption', { envelope, key, value })
    }
    try {
      if (change.model && change.model !== before.model) await set('model', change.model)
      if (change.effort) {
        const mid = change.model ? await this.chatSettings(sessionId, agent) : before
        if (!mid.efforts.includes(change.effort)) throw new HttpError(400, `${mid.model ?? '이 모델'} 은(는) ${change.effort} 를 지원하지 않아요`)
        if (change.effort !== mid.effort) await set('effort', change.effort)
      }
    } catch (err) {
      if (err instanceof HttpError) throw err
      throw new HttpError(502, String(err instanceof Error ? err.message : err).slice(0, 300))
    }
    const after = await this.chatSettings(sessionId, agent)
    if ((change.model && after.model !== change.model) || (change.effort && after.effort !== change.effort)) {
      throw new HttpError(502, `바뀌지 않았어요 (지금 ${after.model} · ${after.effort})`)
    }
    return after
  }

  /** One listed session with a model setting, and how to reach it (404 / 409 otherwise). */
  private async settingsTarget(id: string): Promise<{ s: SessionInfo; io: WorkerIo & { launchModel?: string } }> {
    const s = (await this.sessions()).find((x) => x.id === id || x.dispatchId === id)
    if (!s) throw new HttpError(404, `no session ${id}`)
    if (!s.settings) throw new HttpError(409, `${s.name} 은(는) 여기서 모델을 바꿀 수 없어요`)
    return { s, io: this.io.get(s.id) ?? {} }
  }

  /**
   * 0.8.5: a session's model and effort. A chat: Orca's chat options. A Claude Code terminal: read
   * off its screen (banner, "Set model to …", the effort badge), else what the bridge set last,
   * else the model it was launched with; choices from `orca agent models`.
   */
  async sessionSettings(id: string): Promise<AgentSettings> {
    const { s, io } = await this.settingsTarget(id)
    const agent = io.agent ?? s.agent ?? 'claude'
    if (s.settings === 'chat') return this.chatSettings(io.agentSession!, agent)
    return this.terminalSettings(s, io)
  }

  async setSessionSettings(id: string, change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const { s, io } = await this.settingsTarget(id)
    const agent = io.agent ?? s.agent ?? 'claude'
    if (s.settings === 'chat') return this.setChatSettings(io.agentSession!, agent, change)
    return this.setTerminalSettings(s, io, change)
  }

  /** A terminal's visible lines and what sits typed but unsent in its prompt (`draft`). */
  private async screenState(terminal: string): Promise<{ lines: string[]; draft: string }> {
    const r = await this.orca(['terminal', 'read', '--terminal', terminal], 'terminal read', 15_000)
    const t = r.terminal ?? r
    return {
      lines: [...(Array.isArray(t.lines) ? t.lines : []), ...(Array.isArray(t.tail) ? t.tail : [])].map(String),
      draft: typeof t.draft === 'string' ? t.draft : '',
    }
  }

  /** Busy = typing now would land in a running turn or answer a prompt (permission, question). */
  private terminalBusy(s: SessionInfo, io: WorkerIo): string | undefined {
    // Orca's agent state tracks the CLI itself (a worker may still be "working" in its Dispatch while
    // Claude Code sits at an empty prompt); without one, go by the row.
    if (io.agentState ? /^(working|blocked|waiting)$/.test(io.agentState) : s.state !== 'done') {
      return '일하는 중이거나 답을 기다리는 중이라 지금은 바꿀 수 없어요. 멈춘 뒤에 바꿔요'
    }
    return undefined
  }

  private async terminalSettings(s: SessionInfo, io: WorkerIo & { launchModel?: string }): Promise<AgentSettings> {
    // One per family, the newest (Orca lists the current line-up first), like the bot's list.
    const all = (await this.opts.directory.catalog('claude').catch(() => [])).filter((m) => m.id)
    const catalog = all.filter((m, i) => all.findIndex((x) => familyOf(x.id) === familyOf(m.id)) === i)
    const seen = parseClaudeTerminal((await this.screenState(io.terminal!).catch(() => ({ lines: [] }))).lines)
    const set = this.termSet.get(s.id) ?? {}
    // The screen's label ("Opus 5.5") back to a catalog id; else what was set; else the launch model.
    const shown = seen.label?.replace(/ \(1M\)$/, '')
    const byLabel = shown ? catalog.find((m) => modelLabel(m.id, catalog, m.label) === shown) : undefined
    const model = byLabel?.id ?? set.model ?? io.launchModel ?? null
    const of = all.find((m) => m.id === model)
    // A session on an older model still shows it (marked as the current one).
    if (of && !catalog.includes(of)) catalog.push(of)
    const efforts = of ? (of.efforts ?? DEFAULT_EFFORTS) : DEFAULT_EFFORTS
    return {
      model,
      effort: seen.effort ?? set.effort ?? null,
      models: catalog.map((m) => ({ id: m.id, label: modelLabel(m.id, catalog, m.label) })),
      modelLabel: seen.label ?? (model ? modelLabel(model, catalog) : null),
      efforts,
      agent: 'claude',
      how: 'Claude Code 터미널에 /model · /effort (이 세션만)',
      ...(this.terminalBusy(s, io) ? { busy: this.terminalBusy(s, io) } : {}),
    }
  }

  /**
   * Types `/model <id>` (and `/effort <level>`) into the session's Claude Code prompt, waits for its
   * "Set model to …" line, then puts the user's default-model keys back (see session-model.ts).
   */
  private async setTerminalSettings(s: SessionInfo, io: WorkerIo & { launchModel?: string }, change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const busy = this.terminalBusy(s, io)
    if (busy) throw new HttpError(409, busy)
    const before = await this.terminalSettings(s, io)
    if (change.model && !before.models.some((m) => m.id === change.model)) throw new HttpError(400, `unknown model ${change.model}`)
    const term = io.terminal!
    const file = this.opts.claudeSettingsFile ?? claudeSettingsFile()
    const snap = snapshotDefaults(file)
    // Typed as keys, then Enter on its own: Claude Code's slash-command menu can swallow an Enter that
    // comes with the text (seen on 2.1.348), so Enter is sent again while the text still sits there.
    const send = (text: string) => this.orca(['terminal', 'send', '--terminal', term, '--text', text], 'terminal send')
    const typed = async (text: string, confirm: RegExp) => {
      const n = countLines((await this.screenState(term)).lines, confirm)
      await send(text)
      await new Promise((r) => setTimeout(r, this.opts.terminalPollMs))
      await send('\r')
      let enters = 1
      for (let waited = 0; waited < this.opts.terminalWaitMs; waited += this.opts.terminalPollMs) {
        await new Promise((r) => setTimeout(r, this.opts.terminalPollMs))
        const now = await this.screenState(term).catch(() => ({ lines: [] as string[], draft: '' }))
        if (countLines(now.lines, confirm) > n) return
        if (now.draft.trim() === text && enters < 3) (await send('\r'), enters++)
      }
      throw new HttpError(504, `${text} 를 보냈지만 확인 줄이 안 보여요 (터미널을 확인해 주세요)`)
    }
    // Never type over something the owner left in that prompt.
    const draft = (await this.screenState(term).catch(() => ({ draft: '' }))).draft.trim()
    if (draft) throw new HttpError(409, '그 터미널 입력줄에 쓰다 만 글이 있어 바꾸지 않았어요')
    const set = { ...this.termSet.get(s.id) }
    try {
      if (change.model && change.model !== before.model) {
        await typed(`/model ${change.model}`, SET_MODEL_RE)
        set.model = change.model
      }
      if (change.effort) {
        const of = before.models.length ? (await this.opts.directory.catalog('claude').catch(() => [])).find((m) => m.id === (set.model ?? before.model)) : undefined
        const efforts = of?.efforts ?? before.efforts
        if (!efforts.includes(change.effort)) throw new HttpError(400, `이 모델은 ${change.effort} 를 지원하지 않아요`)
        if (change.effort !== before.effort || change.model) {
          await typed(`/effort ${change.effort}`, SET_EFFORT_RE)
          set.effort = change.effort
        }
      }
    } catch (err) {
      if (err instanceof HttpError) throw err
      throw new HttpError(502, String(err instanceof Error ? err.message : err).slice(0, 300))
    } finally {
      this.termSet.set(s.id, set)
      // Claude Code writes its defaults right after printing the confirmation.
      await new Promise((r) => setTimeout(r, Math.min(500, this.opts.terminalPollMs * 2)))
      restoreDefaults(file, snap)
    }
    return this.terminalSettings(s, io)
  }

  /** The owner's instruction during a running turn: delivered at once with `--now`. */
  async steer(_turnId: string, text: string): Promise<void> {
    const session = await this.resolveSession()
    await this.orca(['agent', 'send', session, text, '--now'], 'agent send --now')
  }

  async approve(_turnId: string, approvalId: string, choice: ApprovalChoice, option?: string): Promise<void> {
    const turn = this.turns.get(_turnId)
    if (!turn?.confirm || turn.confirm.id !== approvalId) throw new HttpError(409, `no pending confirm ${approvalId}`)
    // The turn manager always resolves a label for option questions, except a timed-out inferred
    // question (deny, no option): that ends the turn without sending anything.
    turn.confirm.answer(option ?? (choice === 'deny' ? undefined : '예'))
  }

  async stop(turnId: string): Promise<void> {
    const turn = this.turns.get(turnId)
    if (!turn || turn.stopped) return
    turn.stopped = true
    if (turn.confirm) return turn.confirm.answer(null) // waiting on the owner: nothing runs in the chat
    // No interrupt verb for chats: steer the running turn with --now.
    const session = await this.resolveSession()
    await this.orca(['agent', 'send', session, this.opts.stopText, '--now'], 'agent send --now')
  }
}
