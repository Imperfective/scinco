// Claude Code: one long-lived `claude -p` process per session, speaking stream-json both ways
// with the SDK control protocol on stdio (verified against Claude Code 2.1.318, Dec 2026):
//
//   claude -p --input-format stream-json --output-format stream-json --verbose
//          --permission-prompt-tool stdio [--permission-mode M] [--model X] [--effort E] [--resume ID]
//
//   stdin   {"type":"user","message":{"role":"user","content":"..."}}            a turn
//           {"type":"control_request","request_id":R,"request":{"subtype":"initialize"|"interrupt"}}
//           {"type":"control_response","response":{"subtype":"success","request_id":R,"response":{...}}}
//   stdout  system/init (session_id, model), assistant (text / tool_use blocks), user (tool_result),
//           result (end of turn), control_request can_use_tool {tool_name, input, permission_suggestions}
//
// can_use_tool is the permission prompt: AskUserQuestion becomes option buttons (the answers go back
// in updatedInput.answers), everything else an approval (Bash carries its command so the bridge
// allowlist applies). Auth is whatever the user's own `claude` is signed in with.
// Model / effort changes restart the process with --resume at the next turn.

import { BaseSession, chosenOption, cleanEnv, JsonlProcess } from './base.ts'
import { existsSync } from 'node:fs'
import { modelLabel } from '../models.ts'
import { execCommand } from '../platform.ts'
import { BusyError, type AgentProvider, type AgentSession, type ProviderStatus, type SessionSettings, type StartOptions } from './types.ts'

export interface ClaudeCodeOptions {
  /** The `claude` binary (default: claude on PATH). Tests point this at a fake. */
  bin?: string
  /** default | acceptEdits | plan | auto | ... (default acceptEdits: edits run, commands ask). */
  permissionMode?: string
  /** Extra CLI args (e.g. ['--setting-sources', 'project']). */
  extraArgs?: string[]
  env?: Record<string, string>
}

const MODELS = ['opus', 'sonnet', 'haiku', 'fable']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

function toolDetail(name: string, input: any): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const v = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? input.description
  return typeof v === 'string' ? v.slice(0, 200) : undefined
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('')
  return ''
}

export class ClaudeCodeSession extends BaseSession implements AgentSession {
  readonly provider = 'claude-code'
  private proc: JsonlProcess | null = null
  private opts: ClaudeCodeOptions
  private model: string | null
  private effort: string | null
  private restart = false
  private sessionKnown = false
  private interrupted = false
  private reqCounter = 0
  private tools = new Map<string, string>()

  constructor(opts: ClaudeCodeOptions, start: StartOptions) {
    super(start.cwd, start.title)
    this.opts = opts
    this.model = start.model ?? null
    this.effort = start.effort ?? null
    if (start.resume) {
      this._id = start.resume
      this.sessionKnown = true
    }
  }

  private args(): string[] {
    return [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--replay-user-messages',
      '--permission-prompt-tool', 'stdio',
      '--permission-mode', this.opts.permissionMode ?? 'acceptEdits',
      ...(this.model ? ['--model', this.model] : []),
      ...(this.effort ? ['--effort', this.effort] : []),
      ...(this.sessionKnown ? ['--resume', this._id] : []),
      ...(this.opts.extraArgs ?? []),
    ]
  }

  private ensure(): JsonlProcess {
    if (this.proc?.alive && !this.restart) return this.proc
    if (this.proc) void this.proc.kill()
    this.restart = false
    const proc = new JsonlProcess(this.opts.bin ?? 'claude', this.args(), this.cwd, (m) => this.onMessage(m), cleanEnv(this.opts.env))
    this.proc = proc
    proc.write({ type: 'control_request', request_id: this.nextReq(), request: { subtype: 'initialize' } })
    void proc.exited.then((code) => {
      if (this.proc !== proc) return
      this.proc = null
      if (this.turnId) {
        const why = proc.stderr() || `claude exited (${code})`
        this.emit({ type: 'error', message: why })
        this.endTurn(this.interrupted ? 'cancelled' : 'failed', this.reply || why)
      }
    })
    return proc
  }

  private nextReq(): string {
    return `scinco-${(this.reqCounter++).toString(36)}`
  }

  /**
   * Steering (verified on Claude Code 2.1.318): a user message written while a turn runs is taken in
   * at the next tool boundary and answered in the same turn (one `result`). `--replay-user-messages`
   * echoes it back when it was taken in. A steer still queued when the `result` comes gets its own
   * round: the bridge turn then waits for the next `result`, unless the CLI reports idle first.
   */
  private steers: string[] = []
  private lastResult: string | undefined
  private waitSteer = false

  async send(text: string): Promise<{ turn: string; steered: boolean }> {
    if (this.turnId) {
      if (!this.proc?.alive) throw new BusyError('Claude Code is still working on the previous message')
      this.steers.push(text)
      this.note('user', text)
      this.proc.write({ type: 'user', message: { role: 'user', content: text } })
      return { turn: this.turnId, steered: true }
    }
    this.steers = []
    this.waitSteer = false
    this.lastResult = undefined
    const turn = `cc-${Date.now().toString(36)}`
    this.interrupted = false
    this.beginTurn(turn, text)
    this.ensure().write({ type: 'user', message: { role: 'user', content: text } })
    return { turn, steered: false }
  }

  private onMessage(m: any): void {
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init') {
          if (m.session_id) {
            this.sessionKnown = true
            this.setId(m.session_id)
          }
          if (m.model) this.model = this.model ?? m.model
        }
        if (m.subtype === 'session_state_changed' && m.state === 'idle' && this.waitSteer) {
          // The queued steer did not start a round after all: close the turn with what we have.
          this.waitSteer = false
          this.steers = []
          this.endTurn(this.interrupted ? 'cancelled' : 'completed', this.lastResult)
        }
        return
      case 'assistant': {
        for (const block of m.message?.content ?? []) {
          if (block.type === 'text' && block.text) this.emit({ type: 'delta', text: (this.reply && !this.reply.endsWith('\n') ? '\n\n' : '') + block.text })
          else if (block.type === 'tool_use') {
            this.tools.set(block.id, block.name)
            if (block.name !== 'AskUserQuestion') this.emit({ type: 'tool', name: block.name, detail: toolDetail(block.name, block.input), phase: 'start' })
          }
        }
        return
      }
      case 'user': {
        if (m.isReplay) {
          const said = typeof m.message?.content === 'string' ? m.message.content : resultText(m.message?.content)
          const i = this.steers.indexOf(said)
          if (i >= 0) this.steers.splice(i, 1)
          return
        }
        for (const block of Array.isArray(m.message?.content) ? m.message.content : []) {
          if (block.type !== 'tool_result') continue
          const name = this.tools.get(block.tool_use_id) ?? 'tool'
          this.tools.delete(block.tool_use_id)
          if (name === 'AskUserQuestion') continue
          this.emit({ type: 'tool', name, detail: resultText(block.content).slice(0, 300), phase: 'end' })
        }
        return
      }
      case 'result': {
        const ok = m.subtype === 'success' && !m.is_error
        const text = typeof m.result === 'string' ? m.result : undefined
        if (this.steers.length && !this.interrupted && ok) {
          // A steer is still queued: Claude answers it next, in this same bridge turn.
          this.lastResult = text
          this.waitSteer = true
          return
        }
        this.waitSteer = false
        const both = this.lastResult && text ? `${this.lastResult}\n\n${text}` : (text ?? this.lastResult)
        this.lastResult = undefined
        this.endTurn(this.interrupted ? 'cancelled' : ok ? 'completed' : 'failed', both)
        return
      }
      case 'control_request':
        void this.onControl(m)
        return
    }
  }

  private async onControl(m: any): Promise<void> {
    const req = m.request ?? {}
    const reply = (response: object) =>
      this.proc?.write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } })
    if (req.subtype !== 'can_use_tool') {
      this.proc?.write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `unsupported ${req.subtype}` } })
      return
    }
    const input = req.input ?? {}
    if (req.tool_name === 'AskUserQuestion' && Array.isArray(input.questions)) {
      const answers: Record<string, string> = {}
      for (const q of input.questions) {
        const options: string[] = (q.options ?? []).map((o: any) => String(o.label))
        const a = await this.ask({ summary: String(q.question ?? q.header ?? '질문'), options })
        const pick = chosenOption(a, options)
        if (pick === null) return reply({ behavior: 'deny', message: 'The owner dismissed the question from the glasses.' })
        answers[String(q.question)] = pick
      }
      return reply({ behavior: 'allow', updatedInput: { ...input, answers } })
    }
    if (req.tool_name === 'ExitPlanMode') {
      if (typeof input.plan === 'string') this.emit({ type: 'delta', text: `\n\n${input.plan}` })
      const a = await this.ask({ summary: '이 계획대로 진행할까요?', choices: ['once', 'deny'] })
      return reply(a.choice === 'deny' ? { behavior: 'deny', message: 'The owner wants changes to the plan.' } : { behavior: 'allow', updatedInput: input })
    }
    const detail = toolDetail(req.tool_name, input)
    const a = await this.ask({
      summary: `${req.display_name ?? req.tool_name}${detail ? `: ${detail}` : ''}`,
      ...(req.tool_name === 'Bash' && typeof input.command === 'string' ? { command: input.command } : {}),
    })
    if (a.choice === 'deny') return reply({ behavior: 'deny', message: 'The owner denied this from the glasses.' })
    const keep = a.choice === 'session' || a.choice === 'always'
    return reply({
      behavior: 'allow', updatedInput: input,
      ...(keep && Array.isArray(req.permission_suggestions) ? { updatedPermissions: req.permission_suggestions } : {}),
    })
  }

  async interrupt(): Promise<void> {
    if (!this.turnId || !this.proc?.alive) return
    this.interrupted = true
    this.proc.write({ type: 'control_request', request_id: this.nextReq(), request: { subtype: 'interrupt' } })
  }

  async close(): Promise<void> {
    await this.interrupt()
    if (this.turnId) this.endTurn('cancelled')
    await this.proc?.kill()
    this.proc = null
  }

  async settings(): Promise<SessionSettings> {
    return {
      model: this.model, effort: this.effort,
      models: MODELS.map((id) => ({ id, label: modelLabel(id) })),
      efforts: EFFORTS,
    }
  }

  async setSettings(change: { model?: string; effort?: string }): Promise<SessionSettings> {
    if (change.model && change.model !== this.model) (this.model = change.model), (this.restart = true)
    if (change.effort && change.effort !== this.effort) (this.effort = change.effort), (this.restart = true)
    // Applied at the next turn (restart with --resume); a running turn is not cut short.
    if (this.restart && !this.turnId && this.proc) {
      await this.proc.kill()
      this.proc = null
    }
    return this.settings()
  }
}

export class ClaudeCodeProvider implements AgentProvider {
  readonly id = 'claude-code'
  readonly label = 'Claude Code'
  readonly capabilities = { questions: true, approvals: true, steer: true, settings: true, resume: true }
  private list: ClaudeCodeSession[] = []
  private opts: ClaudeCodeOptions

  constructor(opts: ClaudeCodeOptions = {}) {
    this.opts = opts
  }

  status(): Promise<ProviderStatus> {
    return new Promise((resolve) => {
      execCommand(this.opts.bin ?? 'claude', ['--version'], { timeout: 10_000, env: cleanEnv() }, (err, out) => {
        if (err) return resolve({ installed: false, note: 'claude not found: npm i -g @anthropic-ai/claude-code, then run `claude` once to sign in' })
        resolve({ installed: true, version: String(out).trim(), signedIn: null })
      })
    })
  }

  async start(opts: StartOptions): Promise<AgentSession> {
    if (!existsSync(opts.cwd)) throw new Error(`no folder ${opts.cwd}`)
    const s = new ClaudeCodeSession(this.opts, opts)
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
  }
}

