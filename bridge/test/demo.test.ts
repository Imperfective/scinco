// The reviewer demo (src/demo.ts): the fixed code, its end, and a whole turn without any backend.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DemoAdapter, DemoPairing, demoPcs } from '../src/demo.ts'
import type { AdapterEvent } from '../src/types.ts'

test('demo code: reusable until the end, never after it', () => {
  const p = new DemoPairing('123456', Date.now() + 60_000)
  assert.equal(p.claim('000000'), false)
  assert.equal(p.claim('123 456'), true)
  assert.equal(p.claim('123456'), true)
  assert.equal(p.claim(undefined), false)
  assert.equal(new DemoPairing('123456', Date.now() - 1).claim('123456'), false)
  assert.throws(() => new DemoPairing('12', Date.now()))
  assert.throws(() => new DemoPairing('123456', NaN))
})

test('demo turn: two questions, then done; sessions and PCs are English', async () => {
  const a = new DemoAdapter({ stepMs: 0 })
  const events: AdapterEvent[] = []
  await a.start('t1', 'fix payments', (ev) => {
    events.push(ev)
    if (ev.type === 'approval_request') setTimeout(() => void a.approve('t1', ev.id, 'once', ev.options![0]), 1)
  }).finished
  assert.equal(events.filter((e) => e.type === 'approval_request').length, 2)
  const last = events.at(-1) as { type: string; text?: string }
  assert.equal(last.type, 'done')
  assert.match(last.text!, /Pushed to main/)
  const n = (await a.sessions()).length
  await a.start('t2', 'Start a new session: check the docs', () => {}).finished
  assert.equal((await a.sessions()).length, n + 1)
  const all = JSON.stringify([await a.sessions(), await a.agentSettings(), await a.sessionSettings('demo-1'), await demoPcs()()])
  assert.doesNotMatch(all, /[가-힣]/)
})

test('demo turn: stop while it waits for an answer', async () => {
  const a = new DemoAdapter({ stepMs: 0 })
  let end = ''
  await a.start('t1', 'x', (ev) => {
    if (ev.type === 'approval_request') setTimeout(() => void a.stop('t1'), 1)
    if (ev.type === 'done') end = ev.status
  }).finished
  assert.equal(end, 'cancelled')
})
