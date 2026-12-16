// 0.8.2: the bot screen lists the bot's work items as "#1 …" lines (● needs answer / ○ working /
// ■ done; needs-answer first, newest first), scrollable, tap opens the session; "확인 필요 (n)"
// lists only what waits on the owner, numbered the same way, hidden at 0.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askItems, buttons, render, replyPages, sessionOptions, workItems, type Session, type Ui } from '../src/screens.ts'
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
  assert.deepEqual(right(u), ['▶ 직접 말하기', '작업 현황', '전체 보기', '봇 끄기'])
  // ▼ past the buttons lands on #1 (▶ on the left), the right column keeps its window.
  const i = buttons(u).findIndex((b) => b.action === 'item:w1')
  const on = { ...u, focus: i }
  assert.match(box(on, 'left'), /▶ ● #1 결제 모듈/)
  assert.ok(right(on).every((t) => !t.startsWith('▶')))
  assert.match(foot(on), /#1\/5 .*● 열기/)
  // Scrolls: the last item is shown when focused.
  const last = { ...u, focus: buttons(u).findIndex((b) => b.action === `item:${items.at(-1)!.id}`) }
  assert.match(box(last, 'left'), /▶ ■ #5 /)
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
  assert.deepEqual(b.slice(0, 4).map((x) => [x.n, x.label]), [[1, '3번'], [2, '5번'], [3, '없음'], [undefined, '직접 지시']])
  assert.match(box(itemScreens['items-3-session-options'], 'btn0'), /^▶ 1 3번 \(추천\)/)
  const plain: Session = { ...s, text: '그냥 질문이에요?' }
  assert.deepEqual(sessionOptions(plain), [])
  assert.deepEqual(sessionOptions({ ...s, state: 'working' }), [])
  const risky: Session = { ...s, summary: 'main 에 머지할까요?', text: 'main 에 머지할까요?\n1. 머지\n2. 보류' }
  const u = { ...itemScreens['items-3-session-options'], session: risky, sessions: [risky] }
  assert.deepEqual(buttons(u).slice(0, 2).map((x) => !!x.arm), [true, false])
})

test('0.8.3: a long Korean reply is paged on the bot screen (never cut), and the full view pages it all', () => {
  const p1 = itemScreens['items-5-long-p1']
  const { lines, room, pages } = replyPages(p1)
  assert.ok(pages >= 2, `a 6-line Korean reply needs more than one page (${lines.length} lines, ${room} per page)`)
  // Page 1: the reply from its start, no "…" cut, the bot buttons on the right with the first focused.
  const left1 = box(p1, 'left')
  assert.match(left1, /^CLAUDE\.md 를 다시 읽고/)
  assert.ok(!left1.split('\n').some((l) => l.endsWith(' …')), 'no line cut with …')
  assert.deepEqual(right(p1), ['▶ 직접 말하기', '작업 현황', '전체 보기', '봇 끄기'])
  assert.match(foot(p1), new RegExp(`^1/${pages}쪽`))
  // Every reply line shows on exactly one page, in order: pages 2..n are focus stops after the buttons.
  const seen: string[] = []
  for (let k = 1; k <= pages; k++) {
    const u = k === 1 ? p1 : { ...p1, focus: buttons(p1).findIndex((b) => b.action === `page:${k}`) }
    const shown = box(u, 'left').split('\n')
    seen.push(...shown.slice(0, Math.min(room, lines.length - (k - 1) * room)))
    if (k > 1) {
      assert.match(foot(u), new RegExp(`^${k}/${pages}쪽`))
      assert.ok(right(u).every((t) => !t.startsWith('▶')), 'the right column keeps its buttons, none focused')
    }
  }
  assert.deepEqual(seen, lines)
  const last = itemScreens['items-5c-long-last']
  assert.match(box(last, 'left'), /끝\./)
  // ▲ from page 2 is back on the buttons; the right column is still usable (tap on 직접 말하기 = speak).
  assert.equal(buttons(p1)[0].action, 'speak')
  // The full view pages the whole reply too: its last page ends with the last sentence.
  const full = itemScreens['items-5e-long-full-last']
  assert.match(render(full).boxes.find((b) => b.name === 'full')!.text, /끝\.$/)
  assert.match(render(itemScreens['items-5d-long-full']).boxes[0].text, /전체 보기 1\/\d/)
})
