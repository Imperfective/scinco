// A provider session as a bridge Adapter: one bot = one agent session in one project folder.
// The TurnManager, HTTP API and glasses plugin stay as they are; each bridge turn is one message to
// the session, and the session's events are passed through (minus its own bookkeeping events).
//
// The session id is kept in `sessionFile` so the bot continues the same Claude Code session /
// Codex thread after a bridge restart.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { modelLabel } from '../models.ts'
import { HttpError, type Adapter, type AgentSettings, type ApprovalChoice, type Emit, type TurnHandle } from '../types.ts'
import { BusyError, type AgentProvider, type AgentSession } from './types.ts'

export interface SessionAdapterOptions {
  provider: AgentProvider
  /** The project folder the bot's session works in. */
  cwd: string
  /** Remembers the provider's session id (resume after restart). */
  sessionFile?: string
  model?: string
  effort?: string
  title?: string
}

export class SessionAdapter implements Adapter {
  readonly name: string
  private opts: SessionAdapterOptions
  private session: AgentSession | null = null
  private opening: Promise<AgentSession> | null = null

  constructor(opts: SessionAdapterOptions) {
    this.opts = opts
    this.name = opts.provider.id
  }

  private savedId(): string | undefined {
    const f = this.opts.sessionFile
    if (!f || !existsSync(f)) return undefined
    return readFileSync(f, 'utf8').trim() || undefined
  }

  private remember(id: string): void {
    if (this.opts.sessionFile && !id.startsWith('local-')) writeFileSync(this.opts.sessionFile, id + '\n', { mode: 0o600 })
  }

  /** The bot's session, opened (or resumed) on first use. */
  open(): Promise<AgentSession> {
    if (this.session) return Promise.resolve(this.session)
    this.opening ??= (async () => {
      const { provider, cwd, model, effort, title } = this.opts
      const resume = this.savedId()
      let s: AgentSession
      try {
        s = await provider.start({ cwd, model, effort, title, ...(resume ? { resume } : {}) })
      } catch (err) {
        if (!resume) throw err
        s = await provider.start({ cwd, model, effort, title }) // the saved session is gone
      }
      s.on((ev) => {
        if (ev.type === 'session_id') this.remember(ev.id)
      })
      this.remember(s.id)
      this.session = s
      return s
    })().finally(() => (this.opening = null))
    return this.opening
  }

  start(_turnId: string, text: string, emit: Emit): TurnHandle {
    const finished = (async () => {
      const s = await this.open()
      await new Promise<void>((resolve, reject) => {
        const off = s.on((ev) => {
          if (ev.type === 'turn_start' || ev.type === 'state' || ev.type === 'session_id') return
          emit(ev)
          if (ev.type === 'done') {
            off()
            resolve()
          }
        })
        s.send(text).catch((err) => {
          off()
          reject(err instanceof BusyError ? new HttpError(409, err.message) : err)
        })
      })
    })()
    return { finished }
  }

  async approve(_turnId: string, approvalId: string, choice: ApprovalChoice, option?: string): Promise<void> {
    const s = await this.open()
    await s.answer(approvalId, { choice, ...(option ? { option } : {}) })
  }

  async stop(_turnId: string): Promise<void> {
    await this.session?.interrupt()
  }

  async steer(_turnId: string, text: string): Promise<void> {
    if (!this.opts.provider.capabilities.steer) throw new HttpError(409, `${this.opts.provider.label} 는 일하는 중에 지시를 더할 수 없어요. 끝난 뒤에 보내세요`)
    const s = await this.open()
    try {
      await s.send(text)
    } catch (err) {
      throw err instanceof BusyError ? new HttpError(409, err.message) : err
    }
  }

  /** The bot's session (for tools that want the transcript); the main list row comes from the turns. */
  current(): AgentSession | null {
    return this.session
  }

  async agentSettings(): Promise<AgentSettings> {
    const s = await this.open()
    if (!s.settings) throw new HttpError(501, `${this.opts.provider.label} has no model settings`)
    return this.toAgent(await s.settings())
  }

  async setAgentSettings(change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const s = await this.open()
    if (!s.setSettings) throw new HttpError(501, `${this.opts.provider.label} has no model settings`)
    return this.toAgent(await s.setSettings(change))
  }

  private toAgent(x: { model: string | null; effort: string | null; models: Array<{ id: string; label: string }>; efforts: string[] }): AgentSettings {
    const label = x.model ? (x.models.find((m) => m.id === x.model)?.label ?? modelLabel(x.model)) : null
    return { ...x, modelLabel: label, agent: this.opts.provider.id, how: `${this.opts.provider.label}: 다음 메시지부터 적용` }
  }

  async closeBot(): Promise<{ warning?: string }> {
    await this.session?.close()
    this.session = null
    return {}
  }

  dispose(): void {
    void this.session?.close()
    this.session = null
  }
}
