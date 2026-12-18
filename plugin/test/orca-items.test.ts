// Orca Items in "Needs you" on the glasses: with the sessions that ask under 확인 필요, numbered
// options and 기타 · 말로 답하기, read to the end, several questions one after another.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askItems, backOf, buttons, fullLines, homeItems, itemAnswer, liveSessions, readerLast, relatedSession, render, sessionsLabel, workerCount, type Ui } from '../src/screens.ts'
import { EN, setLang } from '../src/i18n.ts'
import { orcaItemScreens as s } from '../src/fixtures.ts'

const left = (u: Ui) => render(u).boxes[0].text.split('\n\n').slice(1).join('\n\n')
const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
const keys = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('key')).map((b) => b.text.trim())

test('items count in 확인 필요 and are listed with the sessions that ask, but are no sessions', () => {
  const u = s['oi-1-bot']
  const waiting = askItems(u)
  assert.deepEqual(waiting.filter((x) => x.item).map((x) => x.item!.number), [12, 15, 18])
  assert.equal(buttons(u).find((b) => b.action === 'asks')!.label, `확인 필요 (${waiting.length})`)
  assert.ok(waiting.some((x) => !x.item), 'a session that asks is still there')
  const without = { ...u, sessions: u.sessions.filter((x) => !x.item) }
  for (const f of [(x: Ui) => liveSessions(x).length, workerCount, sessionsLabel, (x: Ui) => homeItems(x).length]) assert.equal(f(u), f(without))
  assert.equal(relatedSession({ ...u, active: false, approval: undefined, done: { prompt: '', status: 'completed', text: '가족 앨범 이름 일을 했어요' } }), undefined)
  const list = s['oi-2-asks']
  // 1.0.6: what it asks, whole, under its name; no "#n" and no how-to line.
  assert.match(left(list), /^● 거실 조명 자동화\n\n해가 진 뒤 조명을 자동으로 켤까요/)
  assert.doesNotMatch(left({ ...list, focus: 2 }), /#\d|열어서/)
  assert.deepEqual(buttons(list).map((b) => b.action).slice(1, 4), [12, 15, 18].map((n) => `item:${waiting.find((x) => x.item?.number === n)!.id}`))
})

test('an item opens on its question with numbered options, then 기타 · 말로 답하기', () => {
  const u = s['oi-3-options']
  assert.equal(head(u), '● 거실 조명 자동화  답변 필요')
  assert.deepEqual(buttons(u).map((b) => [b.n, b.label, b.action]), [
    [undefined, '글보기', 'full'], [1, '켜기', 'sopt:0'], [2, '거실만 켜고 다른 방은 지금처럼 손으로 켜기', 'sopt:1'], [3, '자동화 삭제', 'sopt:2'], [undefined, '기타 · 말로 답하기', 'direct'],
  ])
  assert.deepEqual(keys(u), ['글보기', '▶ 1 켜기 (추천)', keys(u)[2], '3 자동화 삭제', '기타 · 말로'])
  assert.match(left(u), /^해가 진 뒤[^]*\n\n1 켜기 \(추천\)\n해 지고 10분 뒤에/)
  // A label too long for its button is whole on the left, with what it means.
  const long = left(s['oi-3b-long-option']).replace(/\n/g, ' ')
  assert.match(long, /2 거실만 켜고 다른 방은 지금처럼 손으로 켜기 부엌과 복도는 그대로예요/)
  // 글보기 reads all of it.
  const whole = fullLines(s['oi-3d-read']).join(' ')
  for (const w of ['자동화 규칙을 만들어', '해가 진 뒤', '자동화 삭제']) assert.ok(whole.includes(w), w)
  assert.ok(readerLast(s['oi-3d-read']) >= 0)
})

test('a dangerous option needs the second tap, going by everything said about it', () => {
  const b = buttons(s['oi-3-options'])
  assert.deepEqual(b.filter((x) => x.n).map((x) => !!x.arm), [false, false, true])
  assert.match(foot(s['oi-3c-risky-armed']), /한 번 더: 3번 보내기/)
  const u = s['oi-3-options']
  const d = { question: '어느 쪽으로 할까요?', options: [{ label: '2안', detail: '운영 서버에 바로 배포해요' }, { label: '나중에', detail: '배포를 미뤄요' }] }
  const told: Ui = { ...u, session: { ...u.session!, item: { number: 1, body: '', decisions: [d] } } }
  assert.deepEqual(buttons(told).filter((x) => x.n).map((x) => !!x.arm), [true, false])
})

test('an item in plain words is answered by voice', () => {
  const u = s['oi-4-plain']
  assert.deepEqual(buttons(u).map((b) => b.label), ['글보기', '말로 답하기'])
  assert.match(left(u), /앨범 이름을 무엇으로[^]*사진 240장/)
  assert.match(head(s['oi-6-speak']), /답 듣는 중/)
  assert.match(render(s['oi-7-heard']).mirror, /에게 이 답을 보낼까요/)
  assert.deepEqual(itemAnswer(u, u.session!, '여름 바다'), { text: '여름 바다' })
})

test('several questions are asked one after another and sent together; ●● goes back one', () => {
  const one = s['oi-5-two-first']
  const two = s['oi-5b-two-second']
  assert.match(left(one), /^1\/2 며칠 치를/)
  assert.match(left(two), /^2\/2 장보기 목록/)
  assert.deepEqual(buttons(two).filter((b) => b.n).map((b) => b.label), ['네', '아니요'])
  const id = one.session!.id
  assert.deepEqual(itemAnswer(one, one.session!, '7일'), { picks: { id, list: ['7일'] } })
  assert.deepEqual(itemAnswer(two, two.session!, '네'), { text: '며칠 치를 만들까요? → 7일\n장보기 목록도 같이 만들까요? → 네' })
  assert.deepEqual(backOf(two), { to: 'session', patch: { picks: { id, list: [] } } })
  assert.deepEqual(backOf(one), { to: 'asks' })
  assert.deepEqual(itemAnswer({ ...one, picks: { id: 'item:other', list: ['x'] } }, one.session!, '5일'), { picks: { id, list: ['5일'] } }, 'answers to another item do not count')
})

test('where items cannot be read, 확인 필요 says so instead of only "nothing"', () => {
  const u = s['oi-8-note']
  assert.equal(askItems(u).length, 0)
  assert.match(left(u).replace(/\n/g, ' '), /확인할 것이 없어요 +이 PC 의 Orca 항목은 여기서 안 보여요/)
})

test('English: every new line has its words, and fits', () => {
  for (const k of ['(여러 개면 말로)', '답을 말하세요', '{0} 에게 답을 보냈어요', '답 보내기', '앞 질문으로', '▲▼ 이동  ● 선택  ●● 확인 필요  길게: 말로 답하기']) assert.ok(EN[k], k)
  setLang('en')
  try {
    for (const u of Object.values(s)) assert.ok(render(u).boxes.length)
  } finally {
    setLang('ko')
  }
})

test('the voice check before sending says it is an answer; the question is not shown twice', () => {
  assert.deepEqual(buttons(s['oi-7-heard']).map((b) => b.label), ['답 보내기', '다시 말하기', '취소'])
  assert.equal(left(s['oi-4-plain']).match(/앨범 이름을 무엇으로/g)!.length, 1)
})
