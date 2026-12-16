// The reviewer demo (BRIDGE_ADAPTER=demo, deploy/demo/): a bridge with made-up English content and no Orca, no agent,
// no shell behind it. Everything a visitor says is only echoed inside this process's memory.
//
// Unlike a real bridge it may be paired more than once with one fixed code (DEMO_CODE), because a reviewer cannot ask
// for a fresh code every 5 minutes. main.ts uses that code only for this backend. DEMO_UNTIL ends the demo.

import { timingSafeEqual } from 'node:crypto'
import { FakeAdapter } from './adapters/fake.ts'
import { Pairing } from './pair.ts'
import type { PcSource } from './pcs.ts'
import { HttpError, type AgentSettings, type ApprovalChoice, type Emit, type SessionInfo, type TurnHandle } from './types.ts'

/** One fixed code for many reviewers, until `until`. Wrong guesses still lock an IP out (server.ts). */
export class DemoPairing extends Pairing {
  private fixed: Buffer
  private until: number

  constructor(code: string, until: number) {
    super()
    if (!/^\d{6}$/.test(code)) throw new Error('DEMO_CODE must be 6 digits')
    if (!Number.isFinite(until)) throw new Error('DEMO_UNTIL must be a date')
    this.fixed = Buffer.from(code)
    this.until = until
  }

  override issue(): { code: string; expiresIn: number } {
    return { code: this.fixed.toString(), expiresIn: Math.max(0, Math.round((this.until - Date.now()) / 1000)) }
  }

  override claim(given: unknown): boolean {
    if (Date.now() >= this.until || typeof given !== 'string') return false
    const g = Buffer.from(given.replace(/\D/g, ''))
    return g.length === this.fixed.length && timingSafeEqual(g, this.fixed)
  }
}

type Answer = { choice: ApprovalChoice; option?: string }
interface DemoTurn { asks: Map<string, (a: Answer | null) => void>; stopped: boolean; wake?: () => void }

const LONG = `I found the cause. The retry loop in payment.rs treated a declined card like a network error, so one declined payment was sent three times.

What I changed:
1. Network errors are retried, with a growing delay between tries.
2. A declined card fails at once and the customer sees why.
3. Every try carries the same idempotency key, so the bank never books a payment twice.

I also added tests for the three cases: a timeout that recovers on the second try, a timeout that never recovers, and a declined card. All 12 tests pass.

One thing to know: the old log line "payment failed" is gone. Failures now say which kind they are, so a dashboard that counts the old line has to be changed.

This is a long answer on purpose: open Read to scroll through all of it on the glasses.`

const stoppedText = 'stopped by you'

/** Rows of demo sessions with the actions the glasses offer. State lives in memory only. */
function rowsOf(rows: SessionInfo[]) {
  const find = (id: string) => {
    const s = rows.find((x) => x.id === id || x.dispatchId === id)
    if (!s) throw new HttpError(404, `no session ${id}`)
    return s
  }
  return {
    find,
    sessions: async () => rows.map((s) => ({ ...s })),
    async stopSession(id: string) {
      const s = find(id)
      const action = s.state === 'done' ? ('released' as const) : ('stopped' as const)
      Object.assign(s, { state: 'done', canStop: false, summary: stoppedText, updatedAt: Date.now() })
      return { action }
    },
    async direct(id: string, text: string) {
      const s = find(id)
      Object.assign(s, { state: 'working', canStop: true, summary: `Got it: ${text}`.slice(0, 60), text: `You: ${text}`.slice(0, 2000) + '\n\nGot it, working on that now. (Demo: nothing really runs.)', updatedAt: Date.now() })
      return { via: 'chat' as const }
    },
  }
}

export class DemoAdapter extends FakeAdapter {
  private live = new Map<string, DemoTurn>()
  private rows: SessionInfo[]
  private demo: ReturnType<typeof rowsOf>
  private ms: number
  private bot: string

  constructor(o: { stepMs?: number; workers?: boolean; botName?: string } = {}) {
    super({ ...o, workers: false })
    this.ms = o.stepMs ?? 700
    this.bot = o.botName ?? 'Demo bot'
    const t = Date.now()
    this.rows = o.workers === false ? [] : [
      { id: 'demo-1', dispatchId: 'ctx_demo1', canStop: true, agent: 'claude', settings: 'chat', name: 'Login bug', state: 'working', summary: '[3/4] Running tests', text: 'Fixed the token expiry check in auth.ts. Tokens about to expire are renewed too. 2 files, +18 -6.\n[3/4] Running tests', updatedAt: t - 60_000 },
      { id: 'demo-2', dispatchId: 'ctx_demo2', canStop: true, agent: 'claude', settings: 'chat', name: 'README cleanup', state: 'done', summary: 'Rewrote install and usage', text: 'Rewrote the install and usage sections of the README and fixed two dead links.', updatedAt: t - 600_000 },
      { id: 'demo-3', dispatchId: 'ctx_demo3', canStop: false, agent: 'codex', name: 'Old logs', state: 'done', summary: 'Removed 12 old log files', text: 'Removed 12 log files older than 30 days.', updatedAt: t - 8 * 3600_000 },
    ]
    this.demo = rowsOf(this.rows)
  }

  override start(turnId: string, text: string, emit: Emit): TurnHandle {
    const turn: DemoTurn = { asks: new Map(), stopped: false }
    this.live.set(turnId, turn)
    return { finished: this.play(turnId, text.trim(), emit, turn).finally(() => this.live.delete(turnId)) }
  }

  private async play(turnId: string, text: string, emit: Emit, turn: DemoTurn): Promise<void> {
    const sleep = () => new Promise<void>((r) => {
      const t = setTimeout(r, this.ms)
      turn.wake = () => (clearTimeout(t), r())
    })
    const done = (t: string) => emit(turn.stopped ? { type: 'done', status: 'cancelled', text: 'Stopped.' } : { type: 'done', status: 'completed', text: t })
    const ask = (id: string, summary: string, options: string[]) => new Promise<Answer | null>((resolve) => {
      turn.asks.set(id, resolve)
      emit({ type: 'approval_request', id, summary, choices: ['once', 'deny'], options })
    })
    await sleep()
    const fresh = /^Start a new session:\s*([\s\S]+)$/.exec(text)
    if (fresh) {
      const name = fresh[1].replace(/\s+/g, ' ').slice(0, 24)
      const n = this.rows.length + 1
      this.rows.unshift({ id: `demo-${n}`, dispatchId: `ctx_demo${n}`, canStop: true, agent: 'claude', name, state: 'working', summary: '[1/3] Reading the code', text: `${fresh[1].slice(0, 2000)}\n\n[1/3] Reading the code`, updatedAt: Date.now() })
      this.rows.splice(30) // a public demo: the list cannot grow forever
      return void done(`Started a new session: "${name}". I will tell you when it is done.`)
    }
    if (/^Session (instruction|question) \(/.test(text)) return void done('Passed on to that session. I will tell you what comes back.')
    if (/^New bot /.test(text)) return void done(`Hi, I am ${this.bot}. Hold the touchpad and tell me what to do. (Demo: nothing really runs.)`)
    if (/\blong\b/i.test(text)) return void done(LONG)
    emit({ type: 'tool', name: 'read_file', detail: 'src/payment.rs', phase: 'end' })
    emit({ type: 'delta', text: `You said: "${text.slice(0, 200)}". This demo always plays the same story: fixing payment retries.\n` })
    await sleep()
    if (turn.stopped) return void done('')
    const retry = await ask(`${turnId}-q1`, 'How many times should a failed payment be retried?', ['3 times', '5 times', 'No retries'])
    if (!retry || turn.stopped) return void done('')
    const steps = ['Adding the retry rule', 'Sorting the errors', 'Writing tests', 'All 12 tests pass']
    for (const [i, s] of steps.entries()) {
      await sleep()
      if (turn.stopped) return void done('')
      emit({ type: 'tool', name: 'edit', detail: 'src/payment.rs', phase: 'end' })
      emit({ type: 'delta', text: `[${i + 1}/${steps.length}] ${s}\n` })
    }
    const push = await ask(`${turnId}-q2`, 'Push to main? 2 files, 64 lines changed.', ['push', 'Later'])
    if (!push || turn.stopped) return void done('')
    await sleep()
    done(`Payment retries are in (${retry.option ?? '3 times'}). Network errors are retried, declined cards fail at once. 12 tests pass. ${push.option === 'push' ? 'Pushed to main.' : 'Not pushed yet.'} (Demo: nothing really ran.)`)
  }

  override async approve(turnId: string, id: string, choice: ApprovalChoice, option?: string): Promise<void> {
    this.live.get(turnId)?.asks.get(id)?.({ choice, option })
  }

  override async stop(turnId: string): Promise<void> {
    const turn = this.live.get(turnId)
    if (!turn) return
    turn.stopped = true
    turn.wake?.()
    for (const r of turn.asks.values()) r(null)
  }

  override sessions = () => this.demo.sessions()
  override stopSession = (id: string) => this.demo.stopSession(id)
  override direct = (id: string, text: string) => this.demo.direct(id, text)

  override async agentSettings(): Promise<AgentSettings> {
    return { ...(await super.agentSettings()), how: 'demo' }
  }

  private models = new Map<string, { model: string; effort: string }>()
  override async sessionSettings(id: string): Promise<AgentSettings> {
    const s = this.demo.find(id)
    if (!s.settings) throw new HttpError(404, `no settings for ${id}`)
    const base = await super.agentSettings()
    const cur = this.models.get(s.id) ?? { model: 'opus', effort: 'medium' }
    return { ...base, ...cur, modelLabel: base.models.find((m) => m.id === cur.model)?.label ?? cur.model, how: 'demo' }
  }
  override async setSessionSettings(id: string, change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const cur = await this.sessionSettings(id)
    this.models.set(this.demo.find(id).id, { model: change.model ?? cur.model ?? 'opus', effort: change.effort ?? cur.effort ?? 'medium' })
    return this.sessionSettings(id)
  }
}

/** Two more made-up PCs, so the reviewer sees the PC list: one that is on, one that is off. */
export function demoPcs(stepMs?: number): PcSource {
  const t = Date.now()
  const sessions = rowsOf([
    { id: 'home-1', name: 'Game server mod', state: 'answer', summary: 'Reset the world?', text: 'All mods are installed.\n\nDecision needed: Delete the world files and start new?\n- Keep them (recommended)\n- Delete and start new', dispatchId: 'ctx_home1', canStop: true, canDirect: true, updatedAt: t - 40_000 },
    { id: 'home-2', name: 'Photo sorting', state: 'working', summary: '[2/4] Looking for duplicates', text: '[2/4] Looking for duplicates', canDirect: true, updatedAt: t - 90_000 },
  ])
  const talk = (b: { name: string }) => new DemoAdapter({ stepMs, workers: false, botName: b.name })
  return async () => [
    { name: 'Home PC', kind: 'env', online: true, via: 'home', sessions, talk, bots: [{ id: 'homebot', name: 'Homebot', purpose: 'Looks after the home PC', last: 'All 3 backups are fine.', updatedAt: t - 3600_000 }] },
    { name: 'Old laptop', kind: 'env', online: false, lastSeen: t - 2 * 86_400_000, bots: [{ id: 'old', name: 'Tidy', last: 'Downloads folder sorted' }] },
  ]
}
