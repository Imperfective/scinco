// The demo the visitor drives: one request, from the agent at work to the question, the answer and the result. The screens,
// the buttons, the numbered options and "one level back" are the app's (plugin/src/screens.ts); what a gesture does follows
// plugin/src/main.ts (onGesture, act, goBack). Time passes through tick(); nothing here touches the page.
import * as app from '../../../../plugin/src/screens.ts'
import { t as tr } from '../../../../plugin/src/i18n.ts'
import { words, type Lang, type Words } from './words.ts'

type Ui = app.Ui
type Session = app.Session
export type Gesture = 'up' | 'down' | 'tap' | 'double'
export type Phase = 'start' | 'ask' | 'work' | 'done'
/** What a gesture led to: a new screen, the app's exit, or a button this demo leaves out. */
export type Outcome = 'ok' | 'exit' | 'not'

declare const __VERSION__: string
declare const __DEFAULT_BOT__: string
export const BOT = __DEFAULT_BOT__
const NOW = Date.UTC(2026, 0, 5, 9, 0)

export const SETTINGS: app.AgentSettings = {
  model: 'claude-opus-5-5', effort: 'high', modelLabel: 'Opus 5.5', efforts: ['low', 'medium', 'high'],
  models: [{ id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }],
  // What is left of the AI account, at the right end of the header (1.0.6). Read "now", so it never turns old on the page.
  usage: { get at() { return Date.now() }, windows: [
    { kind: 'session', left: 74, minutes: 300, resetsAt: null, applies: true },
    { kind: 'weekly', left: 62, minutes: 10080, resetsAt: null, applies: true },
  ] },
}
export const base = (): Ui => ({
  screen: 'result', connected: true, version: __VERSION__, settings: SETTINGS, canCreate: true, bots: [], bot: { id: 'scinco', name: BOT, default: true },
  sessions: [], botFocus: 0, listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '',
})
/** The other work in the list: one running, one finished. */
export const others = (w: Words): Session[] => [
  { id: 'dark', name: w.dark[0] as string, state: 'working', summary: `[3/5] ${w.dark[2]}`, text: `${w.dark[1]}\n[3/5] ${w.dark[2]}`, dispatchId: 'ctx_2b8e44f0a913', canStop: true, updatedAt: NOW - 90_000 },
  { id: 'readme', name: w.readme[0], state: 'done', summary: w.readme[1], dispatchId: 'ctx_c41d07b9e2aa', canStop: true, updatedAt: NOW - 1_200_000 },
]
export const mainSession = (state: app.SessionState, summary: string): Session => ({ id: 'main', name: BOT, state, summary, main: true, updatedAt: NOW })

/** The reply so far: its text arriving over `write` ms, then its steps, one after another. */
export function arriving(text: string, at: number, write: number, steps: Array<[number, string]>): string {
  const chars = [...text]
  const part = at >= write ? text : chars.slice(0, Math.max(0, Math.round((at / write) * chars.length))).join('')
  const step = steps.filter(([from]) => at >= from).at(-1)
  return step ? `${part}\n${step[1]}` : part
}

const WRITE = 2000
const ASK_AT = 4600
const DONE_AT = 4200
const TOAST = 1800
const CHANGES = ['notify', 'tryLater', 'cancel'].map((then) => `retry(() => pay(order)).catch(${then})`)

export class Demo {
  ui!: Ui
  phase!: Phase
  pick = 0
  /** Milliseconds in this phase. */
  at = 0
  private toastLeft = 0
  private w: Words

  constructor(lang: Lang) {
    this.w = words(lang)
    this.restart()
  }

  restart(): void {
    this.phase = 'start'
    this.at = 0
    this.pick = 0
    this.toastLeft = 0
    this.ui = { ...base(), screen: 'convo', prompt: this.w.ask, active: true }
    this.ui.session = mainSession('working', '')
    this.refresh()
  }

  /** Back to the open question, for another answer. */
  again(): void {
    this.restart()
    this.tick(ASK_AT)
  }

  /** What the answer changed on the PC: the line before and after. */
  get diff(): [string, string] {
    return ['pay(order)', CHANGES[this.pick]]
  }
  /** The chosen option, in the owner's words. */
  get answer(): string {
    return this.w.options[this.pick]
  }

  /** The page now, as the app draws it. */
  page(): app.Page {
    return app.render(this.ui)
  }

  tick(ms: number): void {
    this.at += ms
    if (this.toastLeft > 0 && (this.toastLeft -= ms) <= 0) this.ui.toast = undefined
    if (this.phase === 'start' && this.at >= ASK_AT) this.enter('ask')
    if (this.phase === 'work' && this.at >= DONE_AT) this.enter('done')
    this.refresh()
  }

  private get onMain(): boolean {
    return this.ui.bot.id === 'scinco'
  }

  private enter(phase: Phase): void {
    const { ui } = this
    this.phase = phase
    this.at = 0
    const here = this.onMain
    if (phase === 'ask' && here && (ui.screen === 'convo' || (ui.screen === 'full' && ui.session?.main))) Object.assign(ui, { screen: 'convo', focus: 0 })
    if (phase === 'done' && here && ui.screen === 'convo') Object.assign(ui, { screen: 'result', focus: 0 })
  }

  /** Everything that follows from the phase and the time; the rest of `ui` is where the visitor is. */
  private refresh(): void {
    const { ui, w, phase, at, pick } = this
    const asking = phase === 'ask'
    const busy = phase === 'start' || phase === 'work'
    const reply = phase === 'work'
      ? arriving(w.doing[pick], at, 1800, [[0, `[2/3] ${w.steps[1]}`], [2400, `[3/3] ${w.steps[2]}`]])
      : arriving(w.found, phase === 'start' ? at : ASK_AT, WRITE, [[0, `[1/3] ${w.steps[0]}`], [2700, `[2/3] ${w.steps[1]}`]])
    const me = mainSession(asking ? 'answer' : busy ? 'working' : 'done', asking ? w.question : busy ? w.steps[phase === 'work' ? 2 : 0] : w.done[pick])
    const rest = others(w)
    const count = (s: app.SessionState) => rest.filter((x) => x.state === s).length
    ui.bots = [
      { id: 'scinco', name: BOT, purpose: w.purpose, default: true, state: asking ? 'answer' : 'working', live: count('working'), last: asking ? w.question : phase === 'done' ? w.done[pick] : w.found },
      { id: 'review', name: w.review[0], purpose: w.review[1], state: 'idle', live: 0, last: w.review[2] },
    ]
    if (this.onMain) {
      Object.assign(ui, {
        sessions: app.sortSessions([me, ...rest]), reply, active: phase !== 'done',
        approval: asking ? { id: 'q1', summary: w.question, choices: ['once', 'deny'], options: w.options, recommended: 0 } : undefined,
        done: phase === 'done' ? { prompt: w.ask, text: w.done[pick], status: 'completed', changedFiles: ['src/pay.ts'], tests: { passed: 66, failed: 0 } } : undefined,
      })
      ui.status = {
        lines: [
          asking ? `● ${BOT}: ${w.question}` : `${busy ? '○' : '■'} ${BOT}: ${busy ? tr('작업 중') : tr('완료')}`,
          `○ ${w.dark[0]}: ${w.dark[2]}`, `■ ${w.readme[0]}: ${w.readme[1]}`,
        ],
        counts: { answer: asking ? 1 : 0, working: count('working') + (busy ? 1 : 0), done: count('done') + (phase === 'done' ? 1 : 0) }, at: NOW,
      }
      if (ui.session) ui.session = ui.sessions.find((s) => s.id === ui.session!.id)
    } else {
      const last = mainSession('done', w.review[2])
      Object.assign(ui, {
        sessions: [{ ...last, name: w.review[0] }], reply: '', active: false, approval: undefined,
        done: { prompt: w.review[4], text: w.review[3], status: 'completed' },
        status: { lines: [`■ ${w.review[0]}: ${tr('쉬는 중')}`], counts: { answer: 0, working: 0, done: 1 }, at: NOW },
      })
      if (ui.session) ui.session = ui.sessions[0]
    }
    this.clamp()
  }

  /** A list that got shorter keeps the cursor on it. */
  private clamp(): void {
    const { ui } = this
    const to = (n: number, len: number) => Math.max(0, Math.min(len - 1, n))
    if (ui.screen === 'bots') ui.botFocus = to(ui.botFocus, app.botItems(ui).length)
    else if (ui.screen === 'list') ui.listFocus = to(ui.listFocus, app.homeItems(ui).length)
    else if (ui.screen === 'full') ui.page = to(ui.page, app.readerLast(ui) + 1)
    else ui.focus = to(ui.focus, app.buttons(ui).length)
  }

  private toBot(): void {
    const { ui } = this
    Object.assign(ui, { session: ui.sessions.find((s) => s.main), screen: ui.approval || ui.active ? 'convo' : 'result', focus: 0 })
  }
  private toList(id?: string): void {
    Object.assign(this.ui, { screen: 'list', session: undefined })
    const i = id ? app.homeItems(this.ui).findIndex((s) => s.id === id) : -1
    if (i >= 0) this.ui.listFocus = i
  }
  private open(s: Session): void {
    Object.assign(this.ui, { session: s, focus: app.sessionOptions(s).length ? 1 : 0, page: 0, screen: 'session' })
    this.ui.listFocus = Math.max(0, app.homeItems(this.ui).findIndex((x) => x.id === s.id))
  }
  private toOrigin(): void {
    if (this.ui.session && !this.ui.session.main) Object.assign(this.ui, { screen: 'session', focus: 0 })
    else this.toBot()
  }

  gesture(g: Gesture): Outcome {
    const out = g === 'double' ? this.back() : this.move(g)
    this.refresh()
    return out
  }

  private back(): Outcome {
    const { ui } = this
    const b = app.backOf(ui)
    if (b.to === 'exit') return 'exit'
    if (b.to === 'bots') Object.assign(ui, { screen: 'bots', botFocus: Math.max(0, ui.bots.findIndex((x) => x.id === ui.bot.id)) })
    else if (b.to === 'list') this.toList(ui.session?.id)
    else if (b.to === 'session') this.toOrigin()
    else this.toBot()
    return 'ok'
  }

  private move(g: 'up' | 'down' | 'tap'): Outcome {
    const { ui } = this
    const d = g === 'up' ? -1 : 1
    if (ui.screen === 'bots') {
      if (g !== 'tap') { ui.botFocus += d; this.clamp(); return 'ok' }
      const row = app.botItems(ui)[ui.botFocus]
      if (row.kind) return 'not'
      ui.bot = { id: row.id, name: row.name, default: row.default }
      ui.session = undefined
      this.refresh()
      this.toBot()
      return 'ok'
    }
    if (ui.screen === 'list') {
      if (g !== 'tap') { ui.listFocus += d; this.clamp(); return 'ok' }
      const row = app.homeItems(ui)[ui.listFocus]
      if (row.kind) return 'not'
      this.open(row)
      return 'ok'
    }
    if (ui.screen === 'full') {
      if (g !== 'tap') { ui.page += d; this.clamp() } else this.toOrigin()
      return 'ok'
    }
    if (g !== 'tap') { ui.focus += d; this.clamp(); return 'ok' }
    return this.act(app.buttons(ui)[ui.focus]?.action ?? '')
  }

  private act(action: string): Outcome {
    const { ui } = this
    if (action.startsWith('opt:')) {
      this.pick = Number(action.slice(4))
      ui.prompt = this.w.options[this.pick]
      ui.toast = tr('선택: {0}', ui.prompt)
      this.toastLeft = TOAST
      ui.focus = 0
      this.enter('work')
      return 'ok'
    }
    if (action.startsWith('item:')) {
      const s = ui.sessions.find((x) => x.id === action.slice(5))!
      if (s.main) this.toBot()
      else this.open(s)
      return 'ok'
    }
    switch (action) {
      case 'full': Object.assign(ui, { screen: 'full', page: 0 }); return 'ok'
      case 'asks': case 'status': case 'botset': Object.assign(ui, { screen: action, focus: 0 }); return 'ok'
      case 'sessions': this.toList(); return 'ok'
      case 'back': this.toBot(); return 'ok'
      case 'setback': this.toOrigin(); return 'ok'
      default: return 'not'
    }
  }

  /** While the question is open: the gesture that leads to it, or null on the question itself. */
  hint(): Gesture | null {
    const { ui } = this
    if (this.phase !== 'ask' || (this.onMain && ui.screen === 'convo')) return null
    if (ui.screen === 'bots') return ui.botFocus ? 'up' : 'tap'
    return 'double'
  }
  /** The question is on the screen. */
  get asking(): boolean {
    return this.phase === 'ask' && this.onMain && this.ui.screen === 'convo'
  }
}
