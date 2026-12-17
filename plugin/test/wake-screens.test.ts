// "헤이 신코" on the glasses: reachable under 설정 everywhere, within the page limits, one level back.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARMED_ACTIONS, MAX_BOXES, backOf, buttons, render, type Ui } from '../src/screens.ts'
import { itemScreens, v074Screens } from '../src/fixtures.ts'

const wake = (o: object = {}) => ({ on: false, takes: 0, phrase: '헤이 신코', ...o })
const bot: Ui = { ...itemScreens['v0810-6-set'], wake: wake() }
const group: Ui = { ...v074Screens['v4-2-group-blocked'], screen: 'botset', focus: 0, wake: wake() }
const elsewhere: Ui = { ...bot, bot: { ...bot.bot, pc: 'other' } as Ui['bot'] }

test('설정 of a bot, a group and a bot on another PC has it', () => {
  for (const [name, u] of Object.entries({ bot, group, elsewhere })) assert.ok(buttons(u).some((b) => b.action === 'wake' && b.label === '헤이 신코'), name)
})

test('every state fits the glasses, and ●● is one level back', () => {
  const recs = (['ready', 'listen', 'got', 'missed', 'nomic'] as const).flatMap((phase) => [1, 2, 3].map((n) => ({ phase, n })))
  for (const base of [bot, group, elsewhere]) {
    for (const on of [false, true]) for (const takes of [0, 1, 3]) for (const armed of [false, true]) {
      const u: Ui = { ...base, screen: 'wake', armed, wake: wake({ on, takes }) }
      for (let focus = 0; focus < buttons(u).length; focus++) {
        const page = render({ ...u, focus })
        assert.ok(page.boxes.length <= MAX_BOXES)
        assert.equal(page.boxes.filter((b) => b.capture).length, 1)
      }
      assert.equal(buttons(u).some((b) => b.action === 'wake:clear'), takes > 0)
      assert.deepEqual(backOf(u), { to: 'botset' })
    }
    for (const rec of recs) {
      const u: Ui = { ...base, screen: 'wakerec', focus: 0, wake: wake({ rec }) }
      assert.ok(render(u).boxes.length <= MAX_BOXES)
      assert.equal(buttons(u).some((b) => b.action === 'wake:again'), ['missed', 'nomic'].includes(rec.phase))
      assert.deepEqual(backOf(u), { to: 'wake' })
    }
  }
})

test('deleting the recordings needs a second tap', () => {
  assert.ok(ARMED_ACTIONS.has('wake:clear'))
})
