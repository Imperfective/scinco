// 0.7.3: the bot screen. The owner talks to the bot directly (직접 말하기); the bot hands the work
// to sessions itself. 작업 현황 정리 (a short bridge-built status), 전체 보기 (its sessions) and
// 봇 끄기 (a "확인 필요" confirm first, not a delete) are the other three buttons, in that order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARMED_ACTIONS, BOT_BUTTONS, buttons, choiceText, fullPages, render, type Ui } from '../src/screens.ts'
import { bot073Screens as s } from '../src/fixtures.ts'

const head = (u: Ui) => render(u).boxes[0].text
const foot = (u: Ui) => render(u).boxes[1].text
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const box = (u: Ui, name: string) => render(u).boxes.find((b) => b.name === name)?.text ?? ''
const shown = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('btn')).map((b) => b.text)

test('bot screen: the latest conversation on the left, the four bot buttons in order on the right', () => {
  const u = s['bot3-1-screen']
  assert.match(head(u), /^■ Glass  완료 +Opus 5\.5$/)
  assert.match(box(u, 'bubble'), /^환불 API 도 붙이고, 입력 검증은/)
  assert.match(box(u, 'left'), /^두 가지로 나눴어요\./)
  assert.deepEqual(BOT_BUTTONS.map((b) => b.action), ['speak', 'status', 'sessions', 'offask'])
  assert.deepEqual(labels(u).slice(0, 4), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기'])
  assert.deepEqual(shown(u), ['▶ 직접 말하기', '작업 현황', '전체 보기', '봇 끄기'], 'four buttons on the glasses, the first focused')
  // A long reply: the rest is paged in the full view (대화 넘겨보기 below the four).
  assert.ok(fullPages(u) > 1)
  assert.equal(labels(u)[4], '확인 필요 (1)', '0.8.2: one item waits on the owner')
  assert.equal(labels(u)[5], `대화 넘겨보기 (${fullPages(u)}쪽)`)
  assert.match(head(s['bot3-6-page2']), new RegExp(`^◁ Glass  전체 보기 2/${fullPages(u)}`))
  assert.match(foot(s['bot3-6-page2']), /▲▼ 페이지/)
  // While the bot works: the same four, then 작업 멈추기.
  const w = s['bot3-5-working']
  assert.match(head(w), /^○ Glass  작업 중/)
  assert.deepEqual(labels(w).slice(0, 6), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기', '확인 필요 (1)', '작업 멈추기'])
  // 전체 보기 = the bot's session list, with the session it just started.
  assert.match(head(s['bot3-7-sessions']), /^◁ Glass  세션 3/)
})

test('작업 현황 정리: at most 6 lines, waiting on the owner first, counts in the header', () => {
  const u = s['bot3-2-status']
  assert.match(head(u), /^● Glass  작업 현황 +● 1  ○ 2  ■ 3$/)
  const lines = box(u, 'left').split('\n')
  assert.ok(lines.length <= 6)
  assert.match(lines[1], /^● 결제 모듈: 재시도는/)
  assert.deepEqual(labels(u), ['직접 말하기', '전체 보기', '돌아가기'])
  assert.match(box({ ...u, status: null }, 'left'), /정리하는 중/)
  assert.match(head({ ...u, status: { lines: ['■ Glass: 쉬는 중'], counts: { answer: 0, working: 0, done: 0 }, at: 0 } }), /^■ Glass  작업 현황/)
})

test('봇 끄기: a "확인 필요" confirm, 취소 focused and recommended; not a delete, no second tap', () => {
  const u = s['bot3-3-off-confirm']
  assert.match(head(u), /^● Glass  확인 필요$/)
  assert.match(box(u, 'left'), /Glass 를 끌까요\?/)
  const note = box(u, 'note').replace(/\n/g, ' ')
  assert.match(note, /작업 중인 세션 3개/)
  assert.match(note, /폴더·대화·끝난 세션은 그대로/)
  assert.match(note, /목록에 남고 다음 말에 다시 일해요/, 'Glass stays')
  assert.deepEqual(buttons(u).map(choiceText), ['1 취소 (추천)', '2 봇 끄기'])
  assert.equal(box(u, 'btn0'), '▶ 1 취소 (추천)')
  assert.equal(box(s['bot3-4-off-armed'], 'btn1'), '▶ 2 봇 끄기')
  assert.ok(!ARMED_ACTIONS.has('botoff'), 'the confirm screen is the confirmation')
  assert.match(foot(u), /●● 취소/)
  const made = { ...u, bot: { id: 'research', name: 'Research' } }
  assert.match(box(made, 'note').replace(/\n/g, ' '), /목록에서 빠지고, 같은 이름으로 만들면 돌아와요/)
  assert.equal(render({ ...u, banner: { id: 'x', name: 'x', botName: 'Glass' } }).boxes.find((b) => b.name === 'banner'), undefined, 'no banner over the confirm')
})
