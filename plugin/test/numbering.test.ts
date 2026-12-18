// Owner, after 0.9.2: "글보기가 없는 경우엔 2. 확인 필요부터 나오는데 이경우 1. 확인 필요로 보일 수 있게".
// The bot screen keeps its fixed order; the numbers count the buttons that are shown, from 1 with no gap.
// A number is a label: a tap runs buttons(ui)[ui.focus].action, so the focused "▶ n …" is what runs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buttons, render, type Ui } from '../src/screens.ts'
import { extraScreens, groupScreens } from '../src/fixtures.ts'
import { promoScreens } from '../src/promo-fixtures.ts'

const keys = (u: Ui) => render(u).boxes.filter((b) => /^key\d$/.test(b.name)).map((b) => b.text.trim())
const numbered = (u: Ui) => buttons(u).filter((b) => b.n).map((b) => [b.n, b.label, b.action] as const)
const groupBot: Ui = { ...groupScreens['grp-2-sessions'], screen: 'result', focus: 0 }
const bot = extraScreens['v0810-1-bot']

test('bot with 글보기: 1 글보기 … 6 설정, as before', () => {
  assert.deepEqual(numbered(bot).map(([n, , a]) => `${n} ${a}`), ['1 full', '2 asks', '3 speak', '4 status', '5 sessions', '6 botset'])
  assert.deepEqual(keys(bot), ['▶ 1 글보기', '2 확인 필요 (1)', '3 직접 말하기', '4 작업 현황', '5 전체 세션 보기', '6 설정'])
})

test('no 글보기 (a group): 1 확인 필요 … 5 설정, same order, no 2 first', () => {
  assert.ok(!buttons(groupBot).some((b) => b.action === 'full'))
  assert.deepEqual(numbered(groupBot).map(([n, , a]) => `${n} ${a}`), ['1 asks', '2 speak', '3 status', '4 sessions', '5 botset'])
  assert.deepEqual(keys(groupBot), ['▶ 1 확인 필요 (1)', '2 직접 말하기', '3 작업 현황', '4 전체 세션 보기', '5 설정'])
  // 확인 필요 at 0 stays in its place, dim, still number 1.
  const none = { ...groupBot, sessions: groupBot.sessions.filter((s) => s.state !== 'answer') }
  assert.equal(keys(none)[0], '▶ 1 확인 필요 (0)')
})

test('the optional last button (작업 멈추기 / 다시 시도) follows on with the next number', () => {
  const working = extraScreens['v0810-4b-working-last']
  assert.deepEqual(numbered(working).map(([n, , a]) => `${n} ${a}`).slice(-2), ['6 botset', '7 stopask'])
  const failed: Ui = { ...bot, active: false, done: { ...(bot.done ?? { text: '' }), status: 'failed' } as Ui['done'] }
  assert.deepEqual(numbered(failed).at(-1), [7, '다시 시도', 'rerun'])
  // A group never has them: it ends at 5 설정.
  assert.deepEqual(numbered({ ...groupBot, active: true }).at(-1)?.slice(0, 1), [5])
})

test('selecting the shown number runs that button: the focused "▶ n" is buttons()[focus]', () => {
  for (const u of [bot, groupBot, extraScreens['v0810-4b-working-last']]) {
    for (const [n, , action] of numbered(u)) {
      const focus = buttons(u).findIndex((b) => b.n === n)
      const shown = keys({ ...u, focus }).find((t) => t.startsWith('▶ '))
      assert.match(shown!, new RegExp(`^▶ ${n} `), `${u.bot?.name}: ${n}`)
      assert.equal(buttons({ ...u, focus })[focus].action, action)
    }
  }
  // The tap handler goes by focus and action, never by a button's number.
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  assert.match(main, /if \(g === 'tap' && list\[ui\.focus\]\) return act\(list\[ui\.focus\]\.action\)/)
  assert.doesNotMatch(main, /\.n\s*[-=!<>]/, 'main.ts never reads a button number')
})

test('every numbered list on every lens screen counts 1, 2, 3 … with no gap', () => {
  const all: Record<string, Ui> = { ...extraScreens, ...promoScreens(), 'group bot': groupBot }
  let lists = 0
  for (const [name, u] of Object.entries(all)) {
    const ns = buttons(u).filter((b) => b.n).map((b) => b.n)
    if (!ns.length) continue
    lists++
    assert.deepEqual(ns, ns.map((_, i) => i + 1), name)
    // A question's options: the number is also its input ("2번", a tap on the phone): option i is i + 1.
    for (const b of buttons(u)) {
      const opt = /^s?opt:(\d+)$/.exec(b.action)
      if (opt) assert.equal(b.n, Number(opt[1]) + 1, `${name}: ${b.label}`)
    }
  }
  assert.ok(lists > 20, `${lists} numbered lists checked`)
})
