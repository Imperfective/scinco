// The phone's conversation: order, earlier messages, streaming, failed sends, questions.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BridgeEvent } from '../src/bridge-client.ts'
import { ChatLog, PAGE, SessionLog, choicesOf, itemsOf } from '../src/chat.ts'

const ev = (turnId: string, o: object) => ({ turnId, seq: 1, at: 1, ...o }) as unknown as BridgeEvent
const idle = { active: false }
const show = (c: ChatLog, now: Parameters<typeof itemsOf>[2] = idle) => itemsOf(c.turns.slice(-c.shown), c.pending, now).map((i) => `${i.k}:${'text' in i ? i.text : 'ask' in i ? `${i.ask.summary}${i.open ? ' (open)' : ''}${i.answer ? ` = ${i.answer}` : ''}` : ''}`)
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ turnId: `t${i}`, prompt: `q${i}`, status: 'completed', startedAt: i }))
const text = (id: string, t: string) => ({ turnId: id, status: 'completed', text: t, lines: [], changedFiles: [], tests: null }) as never

test('the newest turns show first, earlier ones on request, always oldest first on the page', () => {
  const c = new ChatLog()
  c.list(rows(PAGE + 5))
  assert.equal(c.more, 5)
  const miss = c.missing()
  assert.equal(miss.length, PAGE)
  assert.equal(miss[0], `t${PAGE + 4}`, 'the newest is read first')
  for (const id of miss) c.summary(text(id, `a ${id}`))
  assert.deepEqual(show(c).slice(0, 2), ['me:q5', 'bot:a t5'])
  c.shown += PAGE
  assert.equal(c.more, 0)
  assert.deepEqual(c.missing(), ['t4', 't3', 't2', 't1', 't0'])
})

test('a running turn grows in place and ends as one answer', () => {
  const c = new ChatLog()
  c.begin('a', 'fix it')
  c.event(ev('a', { type: 'delta', text: 'Look' }))
  c.event(ev('a', { type: 'delta', text: 'ing' }))
  c.event(ev('a', { type: 'tool', name: 'Bash', detail: 'npm test' }))
  assert.deepEqual(show(c, { active: true }), ['me:fix it', 'bot:Looking', 'work:작업 중 · 1단계'])
  const work = itemsOf(c.turns, [], { active: true }).at(-1) as { list?: string[] }
  assert.deepEqual(work.list, ['Bash npm test'], 'what it ran is there, one tap away')
  c.event(ev('a', { type: 'done', status: 'completed', text: 'Fixed.' }))
  assert.deepEqual(show(c).filter((x) => !x.startsWith('steps')), ['me:fix it', 'bot:Fixed.'])
})

test('a turn that ended while the connection was lost is read again', () => {
  const c = new ChatLog()
  c.begin('a', 'fix it')
  c.event(ev('a', { type: 'delta', text: 'Look' }))
  c.list([{ turnId: 'a', prompt: 'fix it', status: 'completed' }])
  assert.deepEqual(c.missing(), ['a'])
  c.summary(text('a', 'Fixed.'))
  // The answer, then the quiet line of what it did ("Look" did not make it into the answer).
  assert.deepEqual(show(c).slice(-2), ['bot:Fixed.', 'steps:'])
})

test('a failed send keeps its text and says why; a sent one goes', () => {
  for (const c of [new ChatLog(), new SessionLog()]) {
    const bad = c.send('first'), good = c.send('second')
    c.settle(bad, 'offline')
    c.settle(good)
    assert.deepEqual(c.pending.map((p) => [p.text, p.state, p.error]), [['first', 'failed', 'offline']])
  }
})

test('a question is open until it is answered, then shows the answer', () => {
  const c = new ChatLog()
  c.begin('a', 'push it')
  c.event(ev('a', { type: 'approval_request', id: 'q1', summary: 'Push?', command: 'git push', choices: ['once', 'deny'] }))
  const ask = { id: 'q1', summary: 'Push?', command: 'git push', choices: ['once', 'deny'] } as never
  assert.deepEqual(show(c, { active: true, approval: ask }), ['me:push it', 'ask:Push? (open)'])
  c.event(ev('a', { type: 'approval_resolved', id: 'q1', choice: 'deny', by: 'user' }))
  assert.equal(show(c, { active: true })[1], 'ask:Push? = 거부')
})

test('allowing a command takes a second tap, denying one does not; so do risky options', () => {
  assert.deepEqual(choicesOf({ id: 'a', summary: 'Run?', command: 'ls', choices: ['once', 'deny'] } as never).map((c) => [c.choice, c.arm]), [['once', true], ['deny', false]])
  assert.deepEqual(choicesOf({ id: 'a', summary: 'git push 할까요?', choices: ['once'], options: ['진행', '취소/보류'] } as never).map((c) => c.arm), [true, false])
})
