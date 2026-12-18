// 0.8.2: the bot screen lists the bot's work items as "#1 …" lines (● needs answer / ○ working /
// ■ done; needs-answer first, newest first), scrollable, tap opens the session; "확인 필요 (n)"
// lists only what waits on the owner, numbered the same way, hidden at 0.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askItems, buttons, fullLines, pageStarts, readerLast, readerTop, render, sessionOptions, workItems, type Session, gridScreen, type Ui } from '../src/screens.ts'
import { orchScreens, itemScreens } from '../src/fixtures.ts'

const box = (u: Ui, name: string) => (render(u).boxes.find((b) => b.name === name)?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (name === 'left' && gridScreen(u) ? '' : m))
const foot = (u: Ui) => render(u).boxes[1].text
const right = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('key')).map((b) => b.text)

test('bot screen: numbered items on the left, needs-answer first, the bot buttons on the right', () => {
  const u = orchScreens['lv1-bot']
  const items = workItems(u)
  assert.deepEqual(items.map((s) => s.state), ['answer', 'working', 'done', 'done', 'done'])
  // 1.0.6: one line a work, its mark and name (the numbers on the screen are the buttons').
  const left = box(u, 'left').split('\n')
  assert.ok(left.includes('● 결제 모듈'))
  assert.ok(left.includes('○ 입력 검증'))
  assert.ok(!left.some((l) => /#\d/.test(l)))
  assert.equal(render(u).boxes.find((b) => b.name === 'key0')!.text, '▶ 1 글보기', '0.8.7: numbered, 글보기 in its own box')
  // ▼ past the buttons lands on #1 (▶ on the left), the right column keeps its window.
  const i = buttons(u).findIndex((b) => b.action === 'item:w1')
  const on = { ...u, focus: i }
  assert.match(box(on, 'left'), /▶ ● 결제 모듈/)
  assert.ok(right(on).every((t) => !t.startsWith('▶')))
  assert.match(foot(on), /^● 열기  ●● 봇 목록/)
  // 0.8.5: fixed, no scrolling: what does not fit is counted ("외 N건", 전체 세션 보기), not a focus stop.
  const many = { ...u, sessions: [...u.sessions, ...[1, 2, 3, 4].map((k) => ({ id: `x${k}`, name: `정리 ${k}`, state: 'done' as const, summary: '', updatedAt: k }))] }
  assert.match(box(many, 'left'), /\n외 \d건$/)
  assert.ok(!buttons(many).some((b) => b.action === `item:${workItems(many).at(-1)!.id}`))
})

test('확인 필요 (n): only the items waiting on the owner, same numbers; hidden at 0', () => {
  const u = orchScreens['lv1-bot']
  assert.equal(buttons(u).filter((b) => b.action === 'asks')[0].label, '확인 필요 (1)')
  const none: Ui = { ...u, sessions: u.sessions.map((s) => ({ ...s, state: s.state === 'answer' ? 'working' : s.state })) }
  // 0.8.7 (owner): it keeps its place (2) at 0, dimmer, so the order never shifts.
  const zero = buttons(none).find((b) => b.action === 'asks')!
  assert.equal(zero.label, '확인 필요 (0)')
  assert.equal(zero.dim, true)
  assert.equal(buttons(none).findIndex((b) => b.action === 'asks'), 1)
  assert.equal(render(none).boxes.find((b) => b.name === 'key1')!.color, 1, 'drawn dimmer')
  const a = itemScreens['items-2-asks']
  assert.equal(askItems(a).length, 2)
  assert.match(render(a).boxes[0].text.split('\n')[0], /^● Glass  확인 필요 2/)
  assert.deepEqual(buttons(a).map((b) => b.label), ['Glass', '결제 모듈', '돌아가기'])
  assert.match(box(a, 'left'), /^● Glass\n\n어느 브랜치에 머지할까요/)
})

test('a worker question with numbered options gets numbered choice buttons (risky ones need a second tap)', () => {
  const s = itemScreens['items-3-session-options'].session!
  assert.deepEqual(sessionOptions(s), ['3번', '5번', '없음'])
  const b = buttons(itemScreens['items-3-session-options'])
  assert.deepEqual(b.slice(0, 5).map((x) => [x.n, x.label]), [[undefined, '글보기'], [1, '3번'], [2, '5번'], [3, '없음'], [undefined, '직접 지시']])
  assert.deepEqual(right(itemScreens['items-3-session-options']).slice(0, 2).map((t) => t.trim()), ['글보기', '▶ 1 3번 (추천)'], '글보기 first, option 1 focused')
  const plain: Session = { ...s, text: '그냥 질문이에요?' }
  assert.deepEqual(sessionOptions(plain), [])
  assert.deepEqual(sessionOptions({ ...s, state: 'working' }), [])
  const risky: Session = { ...s, summary: 'main 에 머지할까요?', text: 'main 에 머지할까요?\n1. 머지\n2. 보류' }
  const u = { ...itemScreens['items-3-session-options'], session: risky, sessions: [risky] }
  assert.deepEqual(buttons(u).slice(1, 3).map((x) => !!x.arm), [true, false])
})

test('0.8.5: fixed bot screen (글보기 first, only ▶ moves), the reader scrolls a long Korean reply to the end, ● / ●● go back', () => {
  const u = itemScreens['items-5-long-bot']
  const acts = buttons(u).filter((b) => !b.left).map((b) => b.label)
  assert.deepEqual(acts, ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  assert.deepEqual(buttons(u).filter((b) => !b.left).map((b) => b.n), [1, 2, 3, 4, 5, 6], '0.8.7: numbered 1-6')
  assert.ok(!buttons(u).some((b) => b.action.startsWith('page:')), 'no page entries')
  // Every focus gives the same frame: same containers at the same places; only ▶ moves.
  const frame = (x: Ui) => render(x).boxes.map((b) => `${b.name}@${b.x},${b.y},${b.w},${b.h}`).join(' ')
  const f0 = frame(u)
  for (let i = 0; i < buttons(u).length; i++) assert.equal(frame({ ...u, focus: i }), f0, `focus ${i} keeps the layout`)
  assert.equal(box(u, 'key0'), '▶ 1 글보기')
  assert.equal(box({ ...u, focus: 4 }, 'key4'), '▶ 5 전체 세션 보기')
  assert.match(box(u, 'left'), /^CLAUDE\.md 를 다시 읽고/)
  assert.match(box(itemScreens['items-5e-long-bot-item'], 'left'), /▶ ● 결제 모듈/)
  // The reader: the whole reply from the top to the end, a page per ▲▼ (1.0.6), where-am-I at the footer's right end.
  const top = itemScreens['items-5b-long-read-top']
  const end = itemScreens['items-5c-long-read-end']
  assert.equal(render(top).boxes[0].text, 'Glass  글보기')
  assert.match(foot(top), /▼ 1\/\d+쪽$/)
  assert.match(foot(end), /끝 (\d+)\/\1쪽$/)
  assert.match(box(top, 'full'), /CLAUDE\.md 를 다시 읽고/)
  assert.match(box(end, 'full'), /끝\.$/)
  assert.equal(frame(top), frame(end), 'the reader frame never moves')
  const seen = new Set<string>()
  for (let k = 0; k <= readerLast(top); k++) for (const l of box({ ...top, page: k }, 'full').split('\n')) seen.add(l)
  for (const l of fullLines(top)) assert.ok(seen.has(l), `line shown: ${l}`)
  // 0.8.10 (owner): no menu on ●●; ● and ●● both go back to the bot screen.
  assert.match(foot(top), /●● 돌아가기/)
  // 1.0.6: ▲▼ turns a page; a page ends after a paragraph or a sentence, the next starts on words.
  const lines = fullLines(top)
  assert.equal(readerTop({ ...top, page: 1 }), pageStarts(lines)[1])
  for (const at of pageStarts(lines)) assert.ok(lines[at].trim(), 'a page starts on words')
  for (const at of pageStarts(lines).slice(1)) assert.ok(at - pageStarts(lines)[pageStarts(lines).indexOf(at) - 1] <= 8 + 1)
})

test('세션 끄기 lives in 설정 and needs a second tap; a long option list scrolls in the six boxes', () => {
  const sess = itemScreens['items-3-session-options']
  const set = { ...sess, screen: 'botset' as const, focus: 0 }
  const kill = buttons(set).find((b) => b.action === 'kill')!
  assert.equal(kill.arm, true)
  const armed = { ...set, focus: buttons(set).indexOf(kill), armed: true }
  assert.equal(buttons(armed).find((b) => b.action === 'kill')!.label, '한 번 더 누름')
  assert.match(foot(armed), /한 번 더/)
  // 0.8.10: every action stays on the session screen; the window of six moves with ▶.
  const many: Session = { ...sess.session!, text: '어느 쪽?\n1. 가\n2. 나\n3. 다\n4. 라', summary: '어느 쪽?' }
  const u = { ...sess, session: many, sessions: [many], focus: 1 }
  assert.deepEqual(buttons(u).map((b) => b.label), ['글보기', '가', '나', '다', '라', '직접 지시', 'Glass에게 묻기', '설정'])
  assert.deepEqual(right(u).map((t) => t.trim()), ['글보기', '▶ 1 가', '2 나', '3 다', '4 라', '직접 지시'])
  assert.deepEqual(right({ ...u, focus: 7 }).map((t) => t.trim()), ['2 나', '3 다', '4 라', '직접 지시', '봇에게 묻기', '▶ 설정'])
})
