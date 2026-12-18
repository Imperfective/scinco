// "작업 현황" as a pinned notice: open / folded / closed per bot and kept across app starts, the bridge's order,
// a failed refresh that keeps the last lines, and which lines open a session.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_MODE, FRESH_MS, Notices, parseLine, sessionFor, summaryOf, type NoticeStore } from '../src/notice.ts'

/** The app's storage as a map (main.ts load/save). */
function memory(): NoticeStore & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, load: async (k) => map.get(k) ?? '', save: async (k, v) => void map.set(k, v) }
}

const status = (lines: string[], counts = { answer: 0, working: 0, done: 0 }) => ({ lines, counts, at: 1000 })

test('each bot has its own mode: folded at first, then open, folded or closed as the owner leaves it', async () => {
  const n = new Notices(memory())
  assert.equal(n.mode('pc|a'), undefined, 'not shown until its mode is read')
  assert.equal(await n.read('pc|a'), DEFAULT_MODE)
  assert.equal(DEFAULT_MODE, 'folded')
  assert.equal(n.toggle('pc|a'), 'open')
  assert.equal(n.toggle('pc|a'), 'folded')
  n.set('pc|a', 'closed')
  assert.equal(await n.read('pc|b'), 'folded', 'another bot is not affected')
  assert.equal(n.mode('pc|a'), 'closed')
  // Brought back (the … menu, the sheet, 작업 현황 정리): open.
  n.set('pc|a', 'open')
  assert.equal(n.mode('pc|a'), 'open')
})

test('the mode survives a new start of the app (the same storage, a new page)', async () => {
  const store = memory()
  const first = new Notices(store)
  await first.read('pc|a')
  first.set('pc|a', 'closed')
  await first.read('pc|b')
  first.toggle('pc|b')
  await Promise.resolve()
  const again = new Notices(store)
  assert.equal(await again.read('pc|a'), 'closed')
  assert.equal(await again.read('pc|b'), 'open')
  assert.equal(await again.read('pc|c'), 'folded')
  // A value that is not a mode (an old or broken entry) reads as the default.
  store.map.set('notice_pc|d', 'sideways')
  assert.equal(await again.read('pc|d'), 'folded')
})

test('a mode the owner sets while storage is still being read wins', async () => {
  let release = (_: string) => {}
  const slow: NoticeStore = { load: () => new Promise<string>((r) => (release = r)), save: async () => {} }
  const n = new Notices(slow)
  const reading = n.read('pc|a')
  n.set('pc|a', 'closed')
  release('open')
  assert.equal(await reading, 'closed')
})

test('the lines keep the bridge\'s order (waiting on the owner first) and their state', () => {
  const n = new Notices(memory())
  n.begin('b', 0)
  n.done('b', status(['● Scinco: 답변 기다림 — 배포할까요?', '● 결제 모듈: 재시도는 몇 번으로 할까요?', '○ 작업 중 2: 입력 검증, 로그', '■ 완료 3 (최근: README)'], { answer: 2, working: 2, done: 3 }))
  const d = n.get('b')
  assert.deepEqual(d.lines!.map((l) => l.state), ['answer', 'answer', 'working', 'done'])
  assert.equal(d.lines![1].text, '결제 모듈: 재시도는 몇 번으로 할까요?')
  assert.equal(d.loading, false)
  assert.equal(summaryOf(d.lines!, d.counts), '답변 필요 2 · 작업 중 2')
  // Nothing waits or works: the first line is the summary.
  assert.equal(summaryOf([parseLine('■ Scinco: 쉬는 중'), parseLine('세션 없음')], { answer: 0, working: 0, done: 0 }), 'Scinco: 쉬는 중')
  assert.deepEqual(parseLine('세션 없음 · 시킬 일을 말하면 세션을 띄워요'), { state: '', text: '세션 없음 · 시킬 일을 말하면 세션을 띄워요' })
})

test('a failed refresh keeps the last lines and says it failed; the next one clears that', () => {
  const n = new Notices(memory())
  n.begin('b', 0)
  n.done('b', status(['○ 작업 중 1: 입력 검증'], { answer: 0, working: 1, done: 0 }))
  n.begin('b', 5000)
  assert.equal(n.get('b').loading, true)
  assert.equal(n.get('b').lines!.length, 1, 'the old lines stay while it reads')
  n.fail('b', 'offline')
  assert.deepEqual([n.get('b').loading, n.get('b').failed, n.get('b').lines![0].text], [false, 'offline', '작업 중 1: 입력 검증'])
  n.begin('b', 9000)
  n.done('b', status(['■ 완료 1']))
  assert.deepEqual([n.get('b').failed, n.get('b').lines![0].text], [undefined, '완료 1'])
  // A first read that fails has nothing to keep.
  n.begin('c', 0)
  n.fail('c', 'offline')
  assert.equal(n.get('c').lines, null)
})

test('reads are not repeated within a moment, nor while one is on its way, unless the owner asks', () => {
  const n = new Notices(memory())
  assert.equal(n.due('b', 0), true)
  n.begin('b', 0)
  assert.equal(n.due('b', 10, true), false, 'one at a time')
  n.done('b', status(['■ 완료 1']))
  assert.equal(n.due('b', FRESH_MS - 1), false)
  assert.equal(n.due('b', FRESH_MS - 1, true), true)
  assert.equal(n.due('b', FRESH_MS), true)
})

test('a line opens a session only when it names exactly one', () => {
  const sessions = [
    { id: 'main', name: 'Scinco', state: 'answer', main: true },
    { id: 'w1', name: '결제 모듈', state: 'answer' },
    { id: 'w2', name: '입력 검증', state: 'working' },
    { id: 'w3', name: '아주 긴 이름의 리팩터링 세션', state: 'answer' },
    { id: 'w4', name: 'README', state: 'done' },
  ]
  const at = (raw: string, list = sessions) => sessionFor(parseLine(raw), 'Scinco', list)
  assert.equal(at('● 결제 모듈: 재시도는 몇 번?'), 'w1')
  assert.equal(at('● 아주 긴 이름의 리팩…: 어느 쪽?'), 'w3', 'the bridge cuts long names; the cut name still matches')
  assert.equal(at('● Scinco: 답변 기다림 — 배포할까요?'), 'main')
  assert.equal(at('○ Scinco: 작업 중 — 테스트'), 'main')
  assert.equal(at('○ 작업 중 1: 입력 검증'), 'w2')
  assert.equal(at('○ 작업 중 2: 입력 검증, 로그'), null, 'two names: no guess')
  assert.equal(at('■ 완료 1 (최근: README)'), null)
  assert.equal(at('● 답변 기다림 2개 더'), null)
  assert.equal(at('세션 없음'), null)
  // Two waiting sessions with the same name: no guess.
  assert.equal(at('● 결제 모듈: ?', [...sessions, { id: 'w5', name: '결제 모듈', state: 'answer' }]), null)
  // The session it named is gone or no longer waits: nothing.
  assert.equal(at('● 결제 모듈: ?', sessions.filter((s) => s.id !== 'w1')), null)
})
