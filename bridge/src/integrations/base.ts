// Shared plumbing for provider sessions: listeners, state, transcript, the open questions and a
// JSON-lines child process with a clean environment.

import type { ChildProcess } from 'node:child_process'
import { basename } from 'node:path'
import { killTree, spawnCommand, WIN } from '../platform.ts'
import type { ApprovalChoice } from '../types.ts'
import type { AgentSession, Answer, ProviderId, SessionEvent, SessionState, TranscriptEntry } from './types.ts'

const flat = (t: string) => t.replace(/\s+/g, ' ').trim()

/** An approval / question the session is waiting on. */
export interface AskRequest {
  summary: string
  choices?: ApprovalChoice[]
  options?: string[]
  recommended?: number
  command?: string
}

let localCounter = 0

export abstract class BaseSession implements Partial<AgentSession> {
  abstract readonly provider: ProviderId
  protected _id: string
  readonly cwd: string
  title: string
  protected _state: SessionState = 'idle'
  protected log: TranscriptEntry[] = []
  /** Text of the running turn so far. */
  protected reply = ''
  protected last = ''
  protected activity = ''
  protected turnId: string | null = null
  private listeners = new Set<(ev: SessionEvent) => void>()
  private pending = new Map<string, { resolve: (a: Answer) => void; summary: string }>()
  private askCounter = 0

  constructor(cwd: string, title?: string) {
    this.cwd = cwd
    this._id = `local-${Date.now().toString(36)}-${(localCounter++).toString(36)}`
    this.title = title ?? (basename(cwd) || cwd)
  }

  get id(): string {
    return this._id
  }

  get state(): SessionState {
    return this._state
  }

  lastReply(): string {
    return this.last
  }

  summary(): string {
    const open = [...this.pending.values()].at(-1)
    if (open) return flat(open.summary).slice(0, 160)
    if (this._state === 'working') return flat(this.activity || this.reply.slice(-160) || '작업 중')
    return flat(this.last).slice(0, 160)
  }

  transcript(): TranscriptEntry[] {
    return [...this.log]
  }

  on(listener: (ev: SessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  protected note(role: TranscriptEntry['role'], text: string): void {
    if (text.trim()) this.log.push({ role, text, at: Date.now() })
    if (this.log.length > 500) this.log.splice(0, this.log.length - 500)
  }

  protected setId(id: string): void {
    if (id && id !== this._id) {
      this._id = id
      this.emit({ type: 'session_id', id })
    }
  }

  protected setState(state: SessionState): void {
    if (state === this._state) return
    this._state = state
    this.emit({ type: 'state', state })
  }

  protected emit(ev: SessionEvent): void {
    if (ev.type === 'delta') this.reply += ev.text
    if (ev.type === 'tool') this.activity = ev.detail ? `${ev.name}: ${ev.detail}` : ev.name
    for (const l of this.listeners) {
      try {
        l(ev)
      } catch (err) {
        console.warn(`session listener failed: ${err}`)
      }
    }
  }

  protected beginTurn(turn: string, text: string): void {
    this.turnId = turn
    this.reply = ''
    this.activity = ''
    this.note('user', text)
    this.setState('working')
    this.emit({ type: 'turn_start', turn, text })
  }

  protected endTurn(status: 'completed' | 'failed' | 'cancelled', text?: string): void {
    if (!this.turnId) return
    this.denyAll()
    const final = (text ?? this.reply).trim() || this.reply.trim()
    if (final) {
      this.last = final
      this.note('assistant', final)
    }
    this.turnId = null
    this.emit({ type: 'done', status, ...(final ? { text: final } : {}) })
    this.setState('done')
  }

  /** Shows a question / approval on the glasses and waits for the owner. */
  protected ask(req: AskRequest): Promise<Answer> {
    const id = `${this._id.slice(0, 8)}-a${(this.askCounter++).toString(36)}`
    return new Promise<Answer>((resolve) => {
      this.pending.set(id, { resolve, summary: req.summary })
      this.setState('answer')
      this.emit({
        type: 'approval_request', id, summary: req.summary,
        choices: req.choices ?? (req.options ? ['once', 'deny'] : ['once', 'session', 'deny']),
        ...(req.options ? { options: req.options } : {}),
        ...(req.recommended !== undefined ? { recommended: req.recommended } : {}),
        ...(req.command ? { command: req.command } : {}),
      })
    })
  }

  async answer(requestId: string, answer: Answer): Promise<void> {
    const p = this.pending.get(requestId)
    if (!p) throw new Error(`no open question ${requestId}`)
    this.pending.delete(requestId)
    if (!this.pending.size && this.turnId) this.setState('working')
    p.resolve(answer)
  }

  hasPending(): boolean {
    return this.pending.size > 0
  }

  /** Interrupt / close: every open question is answered "deny". */
  protected denyAll(): void {
    for (const [, p] of this.pending) p.resolve({ choice: 'deny' })
    this.pending.clear()
  }
}

/** Which option label an answer means (`option` wins; else first / last option for once / deny). */
export function chosenOption(answer: Answer, options: string[]): string | null {
  if (answer.option && options.includes(answer.option)) return answer.option
  if (answer.option) return answer.option // free text ("Other")
  if (answer.choice === 'deny') return null
  return options[0] ?? null
}

/** The bridge's environment minus Orca's pane variables (so the user's Orca hooks stay quiet). */
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (/^ORCA_/.test(k) || k === 'CLAUDECODE' || k === 'CLAUDE_CODE_ENTRYPOINT') continue
    env[k] = v
  }
  return { ...env, ...extra }
}

/** A child process speaking newline-delimited JSON on stdin / stdout. */
export class JsonlProcess {
  readonly child: ChildProcess
  private buf = ''
  private errTail = ''
  exited: Promise<number | null>

  constructor(bin: string, args: string[], cwd: string, onMessage: (m: any) => void, env?: NodeJS.ProcessEnv) {
    this.child = spawnCommand(bin, args, { cwd, env: env ?? cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    this.child.stdout!.setEncoding('utf8')
    this.child.stdout!.on('data', (d: string) => {
      this.buf += d
      let i: number
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim()
        this.buf = this.buf.slice(i + 1)
        if (!line) continue
        let msg: any
        try {
          msg = JSON.parse(line)
        } catch {
          continue // banners / log lines
        }
        onMessage(msg)
      }
    })
    this.child.stderr!.setEncoding('utf8')
    this.child.stderr!.on('data', (d: string) => {
      this.errTail = (this.errTail + d).slice(-2000)
    })
    this.child.stdin!.on('error', () => {})
    this.exited = new Promise((resolve) => {
      this.child.on('exit', (code) => resolve(code))
      this.child.on('error', (err) => {
        this.errTail += `\n${err.message}`
        resolve(-1)
      })
    })
  }

  get alive(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null && !this.child.killed
  }

  stderr(): string {
    // Codex logs ANSI-colored tracing lines; keep the last meaningful one.
    return this.errTail.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-3).join('\n')
  }

  write(obj: unknown): void {
    if (this.alive) this.child.stdin!.write(JSON.stringify(obj) + '\n')
  }

  async kill(): Promise<void> {
    if (!this.alive) return
    this.child.stdin!.end()
    if (WIN) {
      // There is no SIGTERM: a closed stdin ends these programs; after that, the whole tree.
      const late = setTimeout(() => killTree(this.child.pid), 1500)
      await this.exited
      return clearTimeout(late)
    }
    this.child.kill('SIGTERM')
    const t = setTimeout(() => this.child.kill('SIGKILL'), 3000)
    await this.exited
    clearTimeout(t)
  }
}
