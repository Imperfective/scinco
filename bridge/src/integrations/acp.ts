// Generic ACP (Agent Client Protocol, agentclientprotocol.com, protocol v1) client: the bridge acts
// like Zed and drives any ACP agent over JSON-RPC on stdio. One agent process per agent kind, one
// ACP session per bridge session.
//
//   initialize {protocolVersion: 1, clientCapabilities: {fs: false, terminal: false}, clientInfo}
//   session/new {cwd, mcpServers: []} -> {sessionId, configOptions?, modes?}   session/load {sessionId, cwd, mcpServers}
//   session/prompt {sessionId, prompt: [{type: 'text', text}]} -> {stopReason}  (resolves at the end of the turn)
//   session/update {sessionId, update: {sessionUpdate: agent_message_chunk | tool_call | tool_call_update | ...}}
//   session/request_permission {sessionId, toolCall, options: [{optionId, name, kind}]}
//       -> {outcome: {outcome: 'selected', optionId} | {outcome: 'cancelled'}}
//   session/cancel {sessionId} (notification)     session/set_config_option {sessionId, configId, value}
//
// The client offers no fs / terminal capabilities: agents use their own tools in `cwd` and ask
// permission through request_permission. Auth is the agent's own (its CLI login or API key env).

import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { execCommand, findWindowsCommand, WIN } from '../platform.ts'
import { unwrapShell } from '../policy.ts'
import { BaseSession, cleanEnv, JsonlProcess } from './base.ts'
import { prepareOpenCode } from './opencode-rules.ts'
import type { AgentProvider, AgentSession, Answer, ProviderStatus, SessionSettings, StartOptions } from './types.ts'

export interface AcpAgentSpec {
  /** acp:<id> on the wire ("acp:gemini"). */
  id: string
  label: string
  command: string
  args: string[]
  env?: Record<string, string>
  /** What the user installs / signs in with (shown when it is missing). */
  install: string
  /** Extra environment for a session in `cwd`, worked out before the agent starts. */
  prepare?: (bin: string, cwd: string, env: NodeJS.ProcessEnv) => Promise<Record<string, string>>
}

/** Known ACP agents (command names as installed by their npm packages / installers). */
export const ACP_AGENTS: AcpAgentSpec[] = [
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini', args: ['--acp'], install: 'npm i -g @google/gemini-cli, then `gemini` once to sign in (or GEMINI_API_KEY)' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', args: ['acp'], install: 'npm i -g opencode-ai, then `opencode auth login`', prepare: prepareOpenCode },
  { id: 'claude', label: 'Claude Code (ACP)', command: 'claude-agent-acp', args: [], install: 'npm i -g @agentclientprotocol/claude-agent-acp (uses your Claude Code login)' },
  { id: 'codex', label: 'Codex (ACP)', command: 'codex-acp', args: [], install: 'npm i -g @zed-industries/codex-acp (uses your `codex login`)' },
  { id: 'agy', label: 'Antigravity', command: 'agy', args: ['acp'], install: 'Antigravity CLI, then `agy acp --login`' },
  { id: 'copilot', label: 'GitHub Copilot CLI', command: 'copilot', args: ['--acp'], install: 'npm i -g @github/copilot, then `copilot` once to sign in' },
]

/** Finds a command on PATH (plus `extraPath` dirs). */
export function findCommand(cmd: string, extraPath: string[] = []): string | null {
  if (WIN) return findWindowsCommand(cmd, extraPath)
  if (cmd.includes('/')) return existsSync(cmd) ? cmd : null
  for (const dir of [...extraPath, ...(process.env.PATH ?? '').split(delimiter)]) {
    if (dir && existsSync(join(dir, cmd))) return join(dir, cmd)
  }
  return null
}

type Pending = { resolve: (v: any) => void; reject: (e: Error & { code?: number; data?: unknown }) => void }

class AcpConnection {
  private proc: JsonlProcess | null = null
  private ready: Promise<any> | null = null
  private calls = new Map<number, Pending>()
  private nextId = 1
  readonly sessions = new Map<string, AcpSession>()
  /** The agent's initialize result (agentCapabilities, authMethods, agentInfo). */
  info: any = null

  private spec: AcpAgentSpec
  private bin: string
  private cwd: string

  constructor(spec: AcpAgentSpec, bin: string, cwd: string) {
    this.spec = spec
    this.bin = bin
    this.cwd = cwd
  }

  start(): Promise<any> {
    if (this.ready && this.proc?.alive) return this.ready
    const proc = new JsonlProcess(this.bin, this.spec.args, this.cwd, (m) => this.onMessage(m), cleanEnv(this.spec.env))
    this.proc = proc
    void proc.exited.then((code) => {
      if (this.proc !== proc) return
      this.proc = null
      this.ready = null
      const err = new Error(proc.stderr() || `${this.spec.label} exited (${code})`)
      for (const [, c] of this.calls) c.reject(err)
      this.calls.clear()
      for (const s of this.sessions.values()) s.agentGone(err.message)
      this.sessions.clear()
    })
    this.ready = this.call('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'scinco', title: 'Scinco', version: '0.1.0' },
    }).then((r) => (this.info = r))
    return this.ready
  }

  call(method: string, params: unknown, timeoutMs = 0): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      if (!this.proc?.alive) return reject(new Error(`${this.spec.label} is not running`))
      const timer = timeoutMs ? setTimeout(() => (this.calls.delete(id), reject(new Error(`${method} timed out`))), timeoutMs) : null
      this.calls.set(id, {
        resolve: (v) => (timer && clearTimeout(timer), resolve(v)),
        reject: (e) => (timer && clearTimeout(timer), reject(e)),
      })
      this.proc.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params: unknown): void {
    this.proc?.write({ jsonrpc: '2.0', method, params })
  }

  respond(id: number | string, result: unknown): void {
    this.proc?.write({ jsonrpc: '2.0', id, result })
  }

  private onMessage(m: any): void {
    if (m.id !== undefined && m.method === undefined) {
      const c = this.calls.get(m.id)
      if (!c) return
      this.calls.delete(m.id)
      if (m.error) c.reject(Object.assign(new Error(m.error.message ?? 'ACP error'), { code: m.error.code, data: m.error.data }))
      else c.resolve(m.result)
      return
    }
    const s = this.sessions.get(m.params?.sessionId)
    if (m.id !== undefined) {
      if (m.method === 'session/request_permission' && s) return void s.onPermission(m.id, m.params)
      // fs/* and terminal/* were not offered; anything else is unsupported.
      this.proc?.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Scinco does not support ${m.method}` } })
      return
    }
    if (m.method === 'session/update' && s) s.onUpdate(m.params.update ?? {})
  }

  async stop(): Promise<void> {
    await this.proc?.kill()
    this.proc = null
    this.ready = null
  }
}

const textOf = (content: any): string => (content?.type === 'text' ? String(content.text ?? '') : '')

/** ACP permission options as glasses choices when they are the standard four kinds, else labels. */
function permissionChoices(options: Array<{ optionId: string; name: string; kind: string }>) {
  const kinds = options.map((o) => o.kind)
  const standard = new Set(kinds).size === kinds.length && kinds.every((k) => ['allow_once', 'allow_always', 'reject_once', 'reject_always'].includes(k))
  if (!standard) return { options: options.map((o) => o.name) }
  const choices: Array<'once' | 'session' | 'deny'> = []
  if (kinds.includes('allow_once')) choices.push('once')
  if (kinds.includes('allow_always')) choices.push('session')
  if (kinds.some((k) => k.startsWith('reject'))) choices.push('deny')
  return { choices }
}

export function pickPermission(options: Array<{ optionId: string; name: string; kind: string }>, a: Answer): string | null {
  if (a.option) return options.find((o) => o.name === a.option)?.optionId ?? null
  const by = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)?.optionId ?? null
  if (a.choice === 'deny') return by('reject_once', 'reject_always')
  if (a.choice === 'once') return by('allow_once', 'allow_always')
  return by('allow_always', 'allow_once')
}

export class AcpSession extends BaseSession implements AgentSession {
  readonly provider: string
  private conn: AcpConnection
  private config: any[] = []
  private interrupted = false
  private toolNames = new Map<string, string>()

  constructor(conn: AcpConnection, spec: AcpAgentSpec, start: StartOptions) {
    super(start.cwd, start.title)
    this.conn = conn
    this.provider = `acp:${spec.id}`
  }

  async open(start: StartOptions): Promise<void> {
    await this.conn.start()
    const caps = this.conn.info?.agentCapabilities ?? {}
    let r: any
    try {
      if (start.resume && caps.loadSession) {
        this.conn.sessions.set(start.resume, this) // replayed history arrives as updates during load
        r = await this.conn.call('session/load', { sessionId: start.resume, cwd: this.cwd, mcpServers: [] })
        this._id = start.resume
        this.reply = ''
      } else {
        r = await this.conn.call('session/new', { cwd: this.cwd, mcpServers: [] }, 120_000)
      }
    } catch (err: any) {
      if (start.resume) this.conn.sessions.delete(start.resume)
      const methods = (this.conn.info?.authMethods ?? []).map((m: any) => m.name ?? m.id).join(', ')
      if (err?.code === -32000 || /auth/i.test(String(err?.message))) throw new Error(`로그인이 필요해요${methods ? ` (${methods})` : ''}: ${err.message}`)
      throw err
    }
    if (r?.sessionId) {
      this.conn.sessions.set(r.sessionId, this)
      this.setId(r.sessionId)
    }
    this.config = Array.isArray(r?.configOptions) ? r.configOptions : []
    for (const [cat, val] of [['model', start.model], ['thought_level', start.effort]] as const) {
      if (val) await this.setConfig(cat, val).catch(() => {})
    }
  }

  async send(text: string): Promise<{ turn: string; steered: boolean }> {
    if (this.turnId) throw new Error('busy')
    if (!this.conn.sessions.has(this.id)) throw new Error('the agent process ended; start a new session')
    const turn = `acp-${Date.now().toString(36)}`
    this.interrupted = false
    this.beginTurn(turn, text)
    this.conn.call('session/prompt', { sessionId: this.id, prompt: [{ type: 'text', text }] }).then(
      (r) => {
        const why = r?.stopReason
        this.endTurn(this.interrupted || why === 'cancelled' ? 'cancelled' : why === 'refusal' ? 'failed' : 'completed')
      },
      (err) => {
        const detail = err?.data ? ` (${typeof err.data === 'string' ? err.data : JSON.stringify(err.data)})`.slice(0, 400) : ''
        const msg = `${String(err?.message ?? err)}${detail}`
        this.emit({ type: 'error', message: msg })
        this.endTurn(this.interrupted ? 'cancelled' : 'failed', this.reply || msg)
      },
    )
    return { turn, steered: false }
  }

  onUpdate(u: any): void {
    if (!this.turnId) return // history replay (session/load) or stray updates
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const t = textOf(u.content)
        if (t) this.emit({ type: 'delta', text: t })
        return
      }
      case 'tool_call': {
        const name = String(u.kind ?? u.name ?? 'tool')
        this.toolNames.set(u.toolCallId, name)
        this.emit({ type: 'tool', name, detail: String(u.rawInput?.command ?? u.title ?? '').slice(0, 200), phase: 'start' })
        return
      }
      case 'tool_call_update':
        if (u.status === 'completed' || u.status === 'failed') {
          const out = (u.content ?? []).map((c: any) => textOf(c.content ?? c)).join('').slice(-300)
          this.emit({ type: 'tool', name: this.toolNames.get(u.toolCallId) ?? String(u.kind ?? 'tool'), detail: `${u.status}${out ? `\n${out}` : ''}`, phase: 'end' })
        }
        return
      case 'config_option_update':
        if (Array.isArray(u.configOptions)) this.config = u.configOptions
        return
    }
  }

  async onPermission(id: number | string, p: any): Promise<void> {
    const options: Array<{ optionId: string; name: string; kind: string }> = p.options ?? []
    const tc = p.toolCall ?? {}
    const command = typeof tc.rawInput?.command === 'string' ? tc.rawInput.command : Array.isArray(tc.rawInput?.command) ? unwrapShell(tc.rawInput.command.map(String)) : undefined
    const a = await this.ask({ summary: String(tc.title ?? '허용할까요?'), ...permissionChoices(options), ...(command && tc.kind === 'execute' ? { command } : {}) })
    const optionId = pickPermission(options, a)
    this.conn.respond(id, { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } })
  }

  agentGone(why: string): void {
    if (this.turnId) {
      this.emit({ type: 'error', message: why })
      this.endTurn('failed', this.reply || why)
    }
  }

  async interrupt(): Promise<void> {
    if (!this.turnId) return
    this.interrupted = true
    this.denyAll()
    this.conn.notify('session/cancel', { sessionId: this.id })
  }

  async close(): Promise<void> {
    await this.interrupt()
    if (this.turnId) this.endTurn('cancelled')
    if (this.conn.info?.agentCapabilities?.sessionCapabilities?.close) await this.conn.call('session/close', { sessionId: this.id }, 5000).catch(() => {})
    this.conn.sessions.delete(this.id)
  }

  private option(cat: string) {
    return this.config.find((o) => o.category === cat || (cat === 'model' && o.id === 'model') || (cat === 'thought_level' && /effort|reasoning|thought/i.test(o.id)))
  }

  private async setConfig(cat: string, value: string): Promise<void> {
    const o = this.option(cat)
    if (!o) throw new Error(`${this.provider} has no ${cat} option`)
    const r = await this.conn.call('session/set_config_option', { sessionId: this.id, configId: o.id, value }, 15_000)
    if (Array.isArray(r?.configOptions)) this.config = r.configOptions
    else o.currentValue = value
  }

  async settings(): Promise<SessionSettings> {
    const flat = (o: any) => (o?.options ?? []).flatMap((x: any) => (Array.isArray(x.options) ? x.options : [x])) as Array<{ value: string; name: string }>
    const m = this.option('model')
    const e = this.option('thought_level')
    return {
      model: m?.currentValue ?? null, effort: e?.currentValue ?? null,
      models: flat(m).map((x) => ({ id: x.value, label: x.name })), efforts: flat(e).map((x) => x.value),
    }
  }

  async setSettings(change: { model?: string; effort?: string }): Promise<SessionSettings> {
    if (change.model) await this.setConfig('model', change.model)
    if (change.effort) await this.setConfig('thought_level', change.effort)
    return this.settings()
  }
}

export class AcpProvider implements AgentProvider {
  readonly id: string
  readonly label: string
  readonly capabilities = { questions: true, approvals: true, steer: false, settings: true, resume: true }
  /** One agent process per prepared environment (a folder can have its own permission rules). */
  private conns = new Map<string, AcpConnection>()
  private list: AcpSession[] = []

  readonly spec: AcpAgentSpec
  private opts: { extraPath?: string[] }

  constructor(spec: AcpAgentSpec, opts: { extraPath?: string[] } = {}) {
    this.spec = spec
    this.opts = opts
    this.id = `acp:${spec.id}`
    this.label = spec.label
  }

  bin(): string | null {
    return findCommand(this.spec.command, this.opts.extraPath)
  }

  async status(): Promise<ProviderStatus> {
    const bin = this.bin()
    if (!bin) return { installed: false, note: this.spec.install }
    return new Promise((resolve) => {
      execCommand(bin, ['--version'], { timeout: 10_000, env: cleanEnv() }, (err, out) => {
        resolve({ installed: true, version: err ? undefined : String(out).trim().split('\n')[0], signedIn: null })
      })
    })
  }

  async start(opts: StartOptions): Promise<AgentSession> {
    if (!existsSync(opts.cwd)) throw new Error(`no folder ${opts.cwd}`)
    const bin = this.bin()
    if (!bin) throw new Error(`${this.label} is not installed: ${this.spec.install}`)
    const extra = (await this.spec.prepare?.(bin, opts.cwd, cleanEnv(this.spec.env))) ?? {}
    const key = JSON.stringify(extra)
    let conn = this.conns.get(key)
    if (!conn) this.conns.set(key, (conn = new AcpConnection({ ...this.spec, env: { ...this.spec.env, ...extra } }, bin, opts.cwd)))
    const s = new AcpSession(conn, this.spec, opts)
    await s.open(opts)
    this.list.unshift(s)
    if (opts.prompt) await s.send(opts.prompt)
    return s
  }

  sessions(): AgentSession[] {
    return [...this.list]
  }

  get(id: string): AgentSession | undefined {
    return this.list.find((s) => s.id === id)
  }

  async dispose(): Promise<void> {
    await Promise.all(this.list.map((s) => s.close()))
    await Promise.all([...this.conns.values()].map((c) => c.stop()))
    this.conns.clear()
  }
}
