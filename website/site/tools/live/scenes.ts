// The screens of the page's other sections, each a short loop: `ui(ms)` is the app's state at that moment, `still` the
// moment shown without motion. The states are ones the app itself reaches.
import * as app from '../../../../plugin/src/screens.ts'
import { t as tr } from '../../../../plugin/src/i18n.ts'
import type { MergedPc } from '../../../../plugin/src/pcs.ts'
import { arriving, base, BOT, mainSession, others, SETTINGS } from './story.ts'
import { words, type Lang, type Words } from './words.ts'

type Ui = app.Ui
export interface Scene { ms: number; still: number; ui: (at: number) => Ui }

/** The value of the last step that has begun. */
const step = <T>(at: number, steps: Array<[number, T]>): T => steps.filter(([from]) => at >= from).at(-1)![1]

const tested = (w: Words): app.Done => ({ prompt: w.run, status: 'completed', tests: { passed: 66, failed: 0 }, text: w.tests })
const ask = (w: Words): app.Session => ({ id: 'pay', name: w.review[0], state: 'answer', summary: w.comments[0], dispatchId: 'ctx_7f3a91c2d0e4', canStop: true, updatedAt: 1 })
const sessions = (w: Words) => app.sortSessions([mainSession('done', w.tests), ask(w), ...others(w)])
const open = (w: Words): Ui => ({ ...base(), session: mainSession('done', ''), sessions: sessions(w) })
const bots = (w: Words): app.BotCard[] => [
  { id: 'deploy', name: w.deploy[0], purpose: w.deploy[1], state: 'answer', live: 0, last: w.ship[1] },
  { id: 'review', name: w.review[0], purpose: w.review[1], state: 'idle', live: 0, last: w.review[2] },
  { id: 'research', name: w.research[0], purpose: w.research[1], state: 'idle', live: 0, last: w.research[2] },
]
const shipping = (w: Words): Partial<Ui> => ({
  bot: { id: 'deploy', name: w.deploy[0] }, session: { ...mainSession('answer', w.ship[1]), name: w.deploy[0] },
  approval: { id: 'q2', summary: w.ship[1], choices: ['once', 'deny'], options: [w.ship[2], w.ship[3]] },
  reply: w.ship[0], active: true,
})

export const scenes: Record<string, (w: Words) => Scene> = {
  chat: (w) => ({ ms: 9000, still: 4000, ui: (at) => at < 2600
    ? { ...open(w), screen: 'convo', active: true, prompt: w.run, reply: `[${Math.min(3, 1 + Math.floor(at / 800))}/3] ${w.steps[2]}`, focus: 0 }
    : { ...open(w), done: tested(w), focus: step(at, [[0, 0], [4600, 1], [5300, 2], [6000, 3], [6700, 2], [7400, 1], [8100, 0]]) } }),
  speak: (w) => {
    const said = w.heard.split(' ')
    const loud = (i: number) => 0.25 + 0.7 * Math.abs(Math.sin(i * 1.7)) * (i % 7 === 0 ? 0.3 : 1)
    return { ms: 9000, still: 5400, ui: (at) => {
      const n = Math.floor(at / 150)
      const talking = at < 5600
      if (at >= 6400) return { ...open(w), screen: 'heard', heard: w.heard }
      return { ...open(w), screen: 'speak', heard: said.slice(0, Math.floor(n / 2.6)).join(' '), levels: Array.from({ length: 16 }, (_, i) => (talking ? loud(n + i) : 0.05)) }
    } }
  },
  choice: (w) => ({ ms: 7600, still: 0, ui: (at) => ({
    ...open(w), screen: 'convo', prompt: w.review[4], reply: w.review[2], active: true, focus: step(at, [[0, 0], [1800, 1], [2700, 2], [4200, 1], [5000, 0]]),
    approval: { id: 'q3', summary: w.comments[0], choices: ['once', 'deny'], options: w.comments.slice(1), recommended: 0 },
  }) }),
  sessions: (w) => ({ ms: 8000, still: 0, ui: (at) => ({ ...open(w), screen: 'list', session: undefined, listFocus: step(at, [[0, 1], [1800, 2], [3000, 3], [5000, 2], [6200, 1]]) }) }),
  session: (w) => {
    const steps = w.login[2] as string[]
    return { ms: 9500, still: 5000, ui: (at) => {
      const text = arriving(w.login[1] as string, at, 3200, [[0, `[2/4] ${steps[0]}`], [3600, `[3/4] ${steps[1]}`], [7000, `[4/4] ${steps[2]}`]])
      const s: app.Session = { id: 'login', name: w.login[0] as string, state: 'working', summary: steps[1], text, dispatchId: 'ctx_5d10c3e7b2f8', canStop: true, updatedAt: 1 }
      return { ...open(w), screen: 'session', session: s, sessions: [...sessions(w), s] }
    } }
  },
  bots: (w) => ({ ms: 7600, still: 0, ui: (at) => ({ ...open(w), screen: 'bots', session: undefined, bot: { id: 'review', name: w.review[0] }, bots: bots(w), botFocus: step(at, [[0, 0], [1900, 1], [3400, 2], [5400, 1], [6600, 0]]) }) }),
  model: (w) => ({ ms: 7600, still: 0, ui: (at) => {
    const next = at >= 4200
    const settings = next ? { ...SETTINGS, model: 'claude-sonnet-5-5', modelLabel: 'Sonnet 5.5' } : SETTINGS
    return { ...open(w), screen: 'model', pick: 'model', settings, focus: step(at, [[0, 1], [1800, 2]]) }
  } }),
  // Several PCs: the one that waits, its bots, the question.
  pcs: (w) => {
    const card = (id: string, i: number, kind: MergedPc['kind'], list: app.BotCard[], asks: number, live: number, off = false): MergedPc =>
      ({ id, key: `main:${id}`, link: 'main', up: true, name: w.pcs[i], kind, state: off ? 'off' : 'on', bots: list, live, asks })
    const [deploy, review, research] = bots(w)
    const glass: app.BotCard = { id: 'scinco', name: BOT, purpose: w.purpose, state: 'working', live: 1, last: w.found }
    const pcs = [card('server', 0, 'here', [deploy, review], 1, 1), card('mac', 1, 'direct', [glass], 0, 2), card('home', 2, 'direct', [research], 0, 1), card('ssh', 3, 'ssh', [], 0, 0)]
    const ui = (at: number): Ui => {
      const all = { ...open(w), session: undefined, pcs, pc: 'main:server', bots: [deploy, review], bot: { id: 'review', name: w.review[0] } }
      if (at < 4600) return { ...all, screen: 'pcs', pcFocus: step(at, [[0, 0], [1500, 1], [2300, 2], [3100, 1], [3800, 0]]) }
      if (at < 6800) return { ...all, screen: 'bots', botFocus: 0 }
      return { ...all, ...shipping(w), screen: 'convo', focus: step(at, [[0, 0], [8600, 1], [9600, 0]]) }
    }
    return { ms: 11200, still: 0, ui }
  },
  // A deploy waits for a second tap.
  twice: (w) => ({ ms: 9600, still: 2600, ui: (at) => at < 5200
    ? { ...base(), ...shipping(w), screen: 'convo', focus: 0, armed: at >= 2400 }
    : { ...base(), ...shipping(w), screen: 'convo', approval: undefined, prompt: w.ship[2], focus: 0, toast: at < 7000 ? tr('선택: {0}', w.ship[2]) : undefined,
        session: { ...mainSession('working', ''), name: w.deploy[0] }, reply: arriving(w.ship[4], at - 5200, 1600, [[0, `[1/2] ${w.ship[5]}`]]) } }),
}

export const sceneOf = (name: string, lang: Lang): Scene => scenes[name](words(lang))
