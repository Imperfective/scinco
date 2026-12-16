// 0.8.2: the bot screen lists the bot's work items as "#1 …" lines (● needs answer / ○ working /
// ■ done; needs-answer first, newest first), scrollable, tap opens the session; "확인 필요 (n)"
// lists only what waits on the owner, numbered the same way, hidden at 0.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askItems, buttons, fullLines, readerLast, render, sessionOptions, workItems, type Session, type Ui } from '../src/screens.ts'
import { orchScreens, itemScreens } from '../src/fixtures.ts'

const box = (u: Ui, name: string) => render(u).boxes.find((b) => b.name === name)?.text ?? ''
const foot = (u: Ui) => render(u).boxes[1].text
const right = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('btn')).map((b) => b.text)

test('bot screen: numbered items on the left, needs-answer first, the bot buttons on the right', () => {
  const u = orchScreens['lv1-bot']
  const items = workItems(u)
  assert.deepEqual(items.map((s) => s.state), ['answer', 'working', 'done', 'done', 'done'])
  const left = box(u, 'left').split('\n')
  assert.match(left.find((l) => l.includes('#1'))!, /^● #1 결제 모듈 — /)
  assert.match(left.find((l) => l.includes('#2'))!, /^○ #2 입력 검증/)
  assert.match(render(u).boxes.find((b) => b.name === 'menu')!.text, /^▶ 글보기\n/)
  // ▼ past the buttons lands on #1 (▶ on the left), the right column keeps its window.
  const i = buttons(u).findIndex((b) => b.action === 'item:w1')
  const on = { ...u, focus: i }
  assert.match(box(on, 'left'), /▶ ● #1 결제 모듈/)
  assert.ok(right(on).every((t) => !t.startsWith('▶')))
  assert.match(foot(on), /#1\/5 .*● 열기/)
  // 0.8.5: fixed, no scrolling: what does not fit is "+N개 더" (전체 세션 보기), not a focus stop.
  assert.match(box(u, 'left'), /\+2개 더 · 전체 세션 보기$/)
  assert.ok(!buttons(u).some((b) => b.action === `item:${items.at(-1)!.id}`))
})

test('확인 필요 (n): only the items waiting on the owner, same numbers; hidden at 0', () => {
  const u = orchScreens['lv1-bot']
  assert.equal(buttons(u).filter((b) => b.action === 'asks')[0].label, '확인 필요 (1)')
  const none: Ui = { ...u, sessions: u.sessions.map((s) => ({ ...s, state: s.state === 'answer' ? 'working' : s.state })) }
  assert.ok(!buttons(none).some((b) => b.action === 'asks'), 'hidden when nothing waits')
  const a = itemScreens['items-2-asks']
  assert.equal(askItems(a).length, 2)
  assert.match(render(a).boxes[0].text, /^● Glass  확인 필요 2/)
  assert.deepEqual(buttons(a).map((b) => b.label), ['#1 Glass', '#2 결제 모듈', '돌아가기'])
  assert.match(box(a, 'left'), /^● #1 Glass\n어느 브랜치에 머지할까요/)
})

test('a worker question with numbered options gets numbered choice buttons (risky ones need a second tap)', () => {
  const s = itemScreens['items-3-session-options'].session!
  assert.deepEqual(sessionOptions(s), ['3번', '5번', '없음'])
  const b = buttons(itemScreens['items-3-session-options'])
  assert.deepEqual(b.slice(0, 5).map((x) => [x.n, x.label]), [[undefined, '글보기'], [1, '3번'], [2, '5번'], [3, '없음'], [undefined, '직접 지시']])
  assert.match(box(itemScreens['items-3-session-options'], 'menu'), /^   글보기\n▶ 1 3번 \(추천\)/, '글보기 first, option 1 focused')
  const plain: Session = { ...s, text: '그냥 질문이에요?' }
  assert.deepEqual(sessionOptions(plain), [])
  assert.deepEqual(sessionOptions({ ...s, state: 'working' }), [])
  const risky: Session = { ...s, summary: 'main 에 머지할까요?', text: 'main 에 머지할까요?\n1. 머지\n2. 보류' }
  const u = { ...itemScreens['items-3-session-options'], session: risky, sessions: [risky] }
  assert.deepEqual(buttons(u).slice(1, 3).map((x) => !!x.arm), [true, false])
})

test('0.8.5: fixed bot screen (글보기 first, only ▶ moves), the reader scrolls a long Korean reply to the end, ●● opens the menu', () => {
  const u = itemScreens['items-5-long-bot']
  const acts = buttons(u).filter((b) => !b.left).map((b) => b.label)
  assert.deepEqual(acts, ['글보기', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '봇 끄기', '확인 필요 (1)', '모델·노력'])
  assert.ok(!buttons(u).some((b) => b.action.startsWith('page:')), 'no page entries')
  // Every focus gives the same frame: same containers at the same places; only ▶ moves.
  const frame = (x: Ui) => render(x).boxes.map((b) => `${b.name}@${b.x},${b.y},${b.w},${b.h}`).join(' ')
  const f0 = frame(u)
  for (let i = 0; i < buttons(u).length; i++) assert.equal(frame({ ...u, focus: i }), f0, `focus ${i} keeps the layout`)
  assert.match(box(u, 'menu'), /^▶ 글보기\n/)
  assert.match(box({ ...u, focus: 3 }, 'menu'), /\n▶ 전체 세션 보기\n/)
  assert.match(box(u, 'left'), /^CLAUDE\.md 를 다시 읽고/)
  assert.match(box(itemScreens['items-5e-long-bot-item'], 'left'), /▶ ● #1 결제 모듈/)
  // The reader: the whole reply from the top to the end, a few lines per ▲▼, where-am-I in the header.
  const top = itemScreens['items-5b-long-read-top']
  const end = itemScreens['items-5c-long-read-end']
  assert.match(render(top).boxes[0].text, /^◁ Glass  글보기 +\d+% · 8\/\d+줄$/)
  assert.match(render(end).boxes[0].text, /끝 · \d+줄$/)
  assert.match(box(top, 'full'), /CLAUDE\.md 를 다시 읽고/)
  assert.match(box(end, 'full'), /끝\.$/)
  assert.equal(frame(top), frame(end), 'the reader frame never moves')
  const seen = new Set<string>()
  for (let k = 0; k <= readerLast(top); k++) for (const l of box({ ...top, page: k }, 'full').split('\n')) seen.add(l)
  for (const l of fullLines(top)) assert.ok(seen.has(l), `line shown: ${l}`)
  assert.match(foot(top), /●● 메뉴/)
  // ●● menu: back to reading first, then the bot's actions; ●● from there is the bot screen.
  const m = itemScreens['items-5d-long-menu']
  assert.deepEqual(buttons(m).map((b) => b.label), ['계속 읽기', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '봇 끄기', '확인 필요 (1)', '모델·노력'])
  assert.match(foot(m), /●● 봇 화면/)
})
