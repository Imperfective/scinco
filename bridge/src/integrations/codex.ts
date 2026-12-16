// OpenAI Codex CLI: one `codex app-server` process (JSON-RPC 2.0 over stdio, the protocol the Codex
// IDE extension uses) shared by every session; a session is a Codex thread. Verified against
// codex-cli 0.146.0 (Dec 2026; `codex app-server generate-ts` for the full schema):
//
//   initialize {clientInfo, capabilities}  then notification `initialized`
//   thread/start {cwd, approvalPolicy, sandbox, model?} -> {thread: {id}}    thread/resume {threadId, same}
//   turn/start {threadId, input:[{type:'text',text,text_elements:[]}], model?, effort?} -> {turn: {id}}
//   turn/steer {threadId, input, expectedTurnId}     turn/interrupt {threadId, turnId}
//   model/list -> {data: [{id, displayName, supportedReasoningEfforts, defaultReasoningEffort}]}
//   notifications: item/agentMessage/delta, item/started|completed (commandExecution, fileChange,
//                  agentMessage phase final_answer), turn/completed {turn: {status, error}}, error
//   server requests: item/commandExecution/requestApproval -> {decision: accept|acceptForSession|decline}
//                    item/fileChange/requestApproval (same), item/tool/requestUserInput -> {answers}
//                    legacy execCommandApproval / applyPatchApproval -> {decision: approved|...|denied}
//
// Auth is the user's own `codex login` (ChatGPT account or API key).

import { execCommand } from '../platform.ts'
import { existsSync } from 'node:fs'
import { unwrapShell } from '../policy.ts'
import { BaseSession, chosenOption, cleanEnv, JsonlProcess } from './base.ts'
import { type AgentProvider, type AgentSession, type Answer, type ProviderStatus, type SessionSettings, type StartOptions } from './types.ts'

export interface CodexOptions {
  bin?: string
  /** untrusted (ask for every non-trusted command, default) | on-request | on-failure | never */
  approvalPolicy?: string
  /** read-only | workspace-write (default) | danger-full-access */
  sandbox?: string
  env?: Record<string, string>
  /**
   * Codex features to turn on (`--enable`). Default: `default_mode_request_user_input`, so the agent
   * can ask the owner a question with choices outside plan mode (codex-cli 0.146: "under development").
   */
  features?: string[]
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void }

/** The shared app-server connection. */
class CodexServer {
  private proc: JsonlProcess | null = null
  private ready: Promise<void> | null = null
  private calls = new Map<number, Pending>()
  private nextId = 1
  private opts: CodexOptions
  /** threadId -> session */
  readonly threads = new Map<string, CodexSession>()

  constructor(opts: CodexOptions) {
    this.opts = opts
  }

  start(): Promise<void> {
    if (this.ready && this.proc?.alive) return this.ready
    const features = this.opts.features ?? ['default_mode_request_user_input']
    const proc = new JsonlProcess(this.opts.bin ?? 'codex', ['app-server', ...features.flatMap((f) => ['--enable', f])], process.cwd(), (m) => this.onMessage(m), cleanEnv(this.opts.env))
    this.proc = proc
    void proc.exited.then((code) => {
      if (this.proc !== proc) return
      this.proc = null
      this.ready = null
      const err = new Error(proc.stderr() || `codex app-server exited (${code})`)
      for (const [, c] of this.calls) c.reject(err)
      this.calls.clear()
      for (const s of this.threads.values()) s.serverGone(err.message)
    })
    this.ready = (async () => {
      await this.call('initialize', { clientInfo: { name: 'scinco', title: 'Scinco', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } })
      this.notify('initialized')
    })()
    return this.ready
  }

  call(method: string, params: unknown): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      if (!this.proc?.alive) return reject(new Error('codex app-server is not running'))
      this.calls.set(id, { resolve, reject })
      this.proc.write({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params?: unknown): void {
    this.proc?.write({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })
  }

  respond(id: number | string, result: unknown): void {
    this.proc?.write({ jsonrpc: '2.0', id, result })
  }

  respondError(id: number | string, message: string): void {
    this.proc?.write({ jsonrpc: '2.0', id, error: { code: -32000, message } })
  }

  private onMessage(m: any): void {
    if (m.id !== undefined && m.method === undefined) {
      const c = this.calls.get(m.id)
      if (!c) return
      this.calls.delete(m.id)
      if (m.error) c.reject(new Error(m.error.message ?? JSON.stringify(m.error)))
      else c.resolve(m.result)
      return
    }
    const threadId = m.params?.threadId ?? m.params?.conversationId
    const s = threadId ? this.threads.get(threadId) : undefined
    if (m.id !== undefined) {
      if (!s) return this.respondError(m.id, 'unknown thread')
      void s.onRequest(m.id, m.method, m.params ?? {})
      return
    }
    s?.onNotification(m.method, m.params ?? {})
  }

  async stop(): Promise<void> {
    await this.proc?.kill()
    this.proc = null
    this.ready = null
  }
}

/** `/bin/bash -lc 'npm test'` -> `npm test`, for the screen. The policy gets unwrapShell's exact script. */
const shellCmd = (c: unknown) => {
  const raw = String(c ?? '')
  const script = unwrapShell(raw)
  return script !== raw ? script : raw.replace(/^\/bin\/(ba|z)?sh -lc /, '').replace(/^'(.*)'$/s, '$1')
}

const userInput = (text: string) => [{ type: 'text', text, text_elements: [] }]

export class CodexSession extends BaseSession implements AgentSession {
  readonly provider = 'codex'
  private server: CodexServer
  private model: string | null
  private effort: string | null
  private codexTurn: string | null = null
  private final = ''
  private interrupted = false
  private files = new Map<string, string[]>()
  private errorText = ''
  private opts: CodexOptions

  constructor(server: CodexServer, start: StartOptions, opts: CodexOptions) {
    super(start.cwd, start.title)
    this.server = server
    this.opts = opts
    this.model = start.model ?? null
    this.effort = start.effort ?? null
  }

  /** Sent with every start and resume: a resumed thread otherwise falls back to the CLI's own defaults. */
  private rules() {
    return { cwd: this.cwd, approvalPolicy: this.opts.approvalPolicy ?? 'untrusted', sandbox: this.opts.sandbox ?? 'workspace-write' }
  }

  async open(start: StartOptions): Promise<void> {
    await this.server.start()
    const r = start.resume
      ? await this.server.call('thread/resume', { threadId: start.resume, ...this.rules() })
      : await this.server.call('thread/start', { ...this.rules(), ...(this.model ? { model: this.model } : {}) })
    const id = r.thread.id as string
    this.server.threads.set(id, this)
    this.setId(id)
    this.model = this.model ?? r.model ?? null
    this.effort = this.effort ?? r.reasoningEffort ?? null
  }

  async send(text: string): Promise<{ turn: string; steered: boolean }> {
    if (this.turnId && this.codexTurn) {
      await this.server.call('turn/steer', { threadId: this.id, input: userInput(text), expectedTurnId: this.codexTurn })
      this.note('user', text)
      return { turn: this.turnId, steered: true }
    }
    await this.server.start()
    if (!this.server.threads.has(this.id)) {
      // The app-server restarted: load the thread again.
      await this.server.call('thread/resume', { threadId: this.id, ...this.rules() })
      this.server.threads.set(this.id, this)
    }
    const turn = `cx-${Date.now().toString(36)}`
    this.interrupted = false
    this.final = ''
    this.errorText = ''
    this.beginTurn(turn, text)
    try {
      const r = await this.server.call('turn/start', {
        threadId: this.id, input: userInput(text),
        ...(this.model ? { model: this.model } : {}), ...(this.effort ? { effort: this.effort } : {}),
      })
      this.codexTurn = r?.turn?.id ?? this.codexTurn
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err)
      this.emit({ type: 'error', message: msg })
      this.endTurn('failed', msg)
    }
    return { turn, steered: false }
  }

  onNotification(method: string, p: any): void {
    switch (method) {
      case 'turn/started':
        this.codexTurn = p.turn?.id ?? this.codexTurn
        return
      case 'item/agentMessage/delta':
        if (typeof p.delta === 'string') this.emit({ type: 'delta', text: p.delta })
        return
      case 'item/started': {
        const it = p.item ?? {}
        if (it.type === 'commandExecution') this.emit({ type: 'tool', name: 'shell', detail: shellCmd(it.command), phase: 'start' })
        if (it.type === 'fileChange') {
          const paths = (it.changes ?? []).map((c: any) => String(c.path))
          this.files.set(it.id, paths)
          this.emit({ type: 'tool', name: 'edit', detail: paths.join(', '), phase: 'start' })
        }
        if (it.type === 'agentMessage' && this.reply && !this.reply.endsWith('\n')) this.emit({ type: 'delta', text: '\n\n' })
        return
      }
      case 'item/completed': {
        const it = p.item ?? {}
        if (it.type === 'agentMessage' && typeof it.text === 'string') {
          if (it.phase === 'final_answer' || !this.final) this.final = it.text
        }
        if (it.type === 'commandExecution') {
          const out = String(it.aggregatedOutput ?? '').slice(-300)
          this.emit({ type: 'tool', name: 'shell', detail: `${it.status ?? ''}${it.exitCode !== undefined && it.exitCode !== null ? ` (exit ${it.exitCode})` : ''}${out ? `\n${out}` : ''}`, phase: 'end' })
        }
        if (it.type === 'fileChange') this.emit({ type: 'tool', name: 'edit', detail: (this.files.get(it.id) ?? []).join(', ') + ` ${it.status ?? ''}`, phase: 'end' })
        return
      }
      case 'error':
        if (!p.willRetry) this.errorText = String(p.error?.message ?? 'error')
        return
      case 'turn/completed': {
        const status = p.turn?.status
        this.codexTurn = null
        let errMsg = p.turn?.error?.message ?? this.errorText
        try {
          errMsg = JSON.parse(errMsg).error?.message ?? errMsg
        } catch {}
        if (status === 'failed' && errMsg) this.emit({ type: 'error', message: errMsg })
        this.endTurn(status === 'completed' ? 'completed' : status === 'interrupted' || this.interrupted ? 'cancelled' : 'failed', this.final || (status === 'failed' ? errMsg : undefined))
        return
      }
    }
  }

  async onRequest(id: number | string, method: string, p: any): Promise<void> {
    const accept = (a: Answer) => (a.choice === 'deny' ? 'decline' : a.choice === 'once' ? 'accept' : 'acceptForSession')
    const legacy = (a: Answer) => (a.choice === 'deny' ? { denied: { rejection: 'The owner denied this from the glasses.' } } : a.choice === 'once' ? 'approved' : 'approved_for_session')
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const cmd = shellCmd(p.command)
        // Network access is the owner's call whatever the command is, so the policy gets no command.
        const command = p.networkApprovalContext || !p.command ? undefined : unwrapShell(String(p.command))
        const a = await this.ask({ summary: p.reason ? `${p.reason}: ${cmd}` : `명령 실행: ${cmd}`, ...(command ? { command } : {}) })
        return this.server.respond(id, { decision: accept(a) })
      }
      case 'item/fileChange/requestApproval': {
        const files = this.files.get(p.itemId) ?? []
        const a = await this.ask({ summary: `파일 변경${files.length ? `: ${files.join(', ')}` : ''}${p.reason ? ` (${p.reason})` : ''}` })
        return this.server.respond(id, { decision: accept(a) })
      }
      case 'execCommandApproval': {
        const cmd = unwrapShell(Array.isArray(p.command) ? p.command.map(String) : String(p.command ?? ''))
        const a = await this.ask({ summary: `명령 실행: ${cmd}`, command: cmd })
        return this.server.respond(id, { decision: legacy(a) })
      }
      case 'applyPatchApproval': {
        const a = await this.ask({ summary: `파일 변경: ${Object.keys(p.fileChanges ?? {}).join(', ')}` })
        return this.server.respond(id, { decision: legacy(a) })
      }
      case 'item/tool/requestUserInput': {
        const answers: Record<string, { answers: string[] }> = {}
        for (const q of p.questions ?? []) {
          const options: string[] = (q.options ?? []).map((o: any) => String(o.label))
          const a = await this.ask({ summary: String(q.question ?? q.header ?? '질문'), ...(options.length ? { options } : { choices: ['once', 'deny'] }) })
          const pick = options.length ? chosenOption(a, options) : (a.option ?? (a.choice === 'deny' ? null : 'yes'))
          answers[q.id] = { answers: pick === null ? [] : [pick] }
        }
        return this.server.respond(id, { answers })
      }
      case 'mcpServer/elicitation/request':
        return this.server.respond(id, { action: 'decline', content: null, _meta: null })
      default:
        // item/permissions/requestApproval (sandbox widening) and anything newer: refused.
        return this.server.respondError(id, `Scinco cannot answer ${method} yet`)
    }
  }

  serverGone(why: string): void {
    this.server.threads.delete(this.id)
    if (this.turnId) {
      this.emit({ type: 'error', message: why })
      this.endTurn('failed', this.reply || why)
    }
  }

  async interrupt(): Promise<void> {
    if (!this.turnId || !this.codexTurn) return
    this.interrupted = true
    await this.server.call('turn/interrupt', { threadId: this.id, turnId: this.codexTurn }).catch(() => {})
  }

  async close(): Promise<void> {
    await this.interrupt()
    if (this.turnId) this.endTurn('cancelled')
    await this.server.call('thread/unsubscribe', { threadId: this.id }).catch(() => {})
    this.server.threads.delete(this.id)
  }

  async settings(): Promise<SessionSettings> {
    let models: Array<{ id: string; label: string }> = []
    let efforts = ['low', 'medium', 'high', 'xhigh']
    try {
      await this.server.start()
      const r = await this.server.call('model/list', {})
      models = (r.data ?? []).map((m: any) => ({ id: String(m.model ?? m.id), label: String(m.displayName ?? m.id) }))
      const cur = (r.data ?? []).find((m: any) => m.model === this.model || m.id === this.model) ?? (r.data ?? []).find((m: any) => m.isDefault)
      if (cur?.supportedReasoningEfforts?.length) efforts = cur.supportedReasoningEfforts.map((e: any) => String(e.reasoningEffort))
    } catch {}
    return { model: this.model, effort: this.effort, models, efforts }
  }

  async setSettings(change: { model?: string; effort?: string }): Promise<SessionSettings> {
    // turn/start carries them, so they apply from the next turn on.
    if (change.model) this.model = change.model
    if (change.effort) this.effort = change.effort
    return this.settings()
  }
}

export class CodexProvider implements AgentProvider {
  readonly id = 'codex'
  readonly label = 'Codex'
  readonly capabilities = { questions: true, approvals: true, steer: true, settings: true, resume: true }
  private server: CodexServer
  private list: CodexSession[] = []
  private opts: CodexOptions

  constructor(opts: CodexOptions = {}) {
    this.opts = opts
    this.server = new CodexServer(opts)
  }

  status(): Promise<ProviderStatus> {
    return new Promise((resolve) => {
      execCommand(this.opts.bin ?? 'codex', ['--version'], { timeout: 10_000, env: cleanEnv() }, (err, out) => {
        if (err) return resolve({ installed: false, note: 'codex not found: npm i -g @openai/codex, then `codex login`' })
        execCommand(this.opts.bin ?? 'codex', ['login', 'status'], { timeout: 10_000, env: cleanEnv() }, (e2, o2, se2) => {
          const text = `${o2}${se2}`.trim()
          resolve({ installed: true, version: String(out).trim(), signedIn: !e2 && /logged in/i.test(text), note: text.split('\n')[0] })
        })
      })
    })
  }

  async start(opts: StartOptions): Promise<AgentSession> {
    if (!existsSync(opts.cwd)) throw new Error(`no folder ${opts.cwd}`)
    const s = new CodexSession(this.server, opts, this.opts)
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
    await this.server.stop()
  }
}
