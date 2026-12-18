// 0.7.3: the bot screen. The owner talks to the bot directly (직접 말하기); the bot hands the work
// to sessions itself. 작업 현황 정리 (a short bridge-built status), 전체 보기 (its sessions) and
// 봇 끄기 (a "확인 필요" confirm first, not a delete) are the other three buttons, in that order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARMED_ACTIONS, BOT_BUTTONS, buttons, choiceText, fullPages, render, gridScreen, type Ui } from '../src/screens.ts'
import { bot073Screens as s } from '../src/fixtures.ts'

const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const box = (u: Ui, name: string) => (render(u).boxes.find((b) => b.name === name)?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (name === 'left' && gridScreen(u) ? '' : m))
const shown = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('btn')).map((b) => b.text)

test('bot screen: the latest conversation on the left, the four bot buttons in order on the right', () => {
  const u = s['bot3-1-screen']
  // 1.0.6: the model is in 설정; the header has what is left only when it runs low (usage.test.ts).
  assert.equal(head(u), '■ Glass  완료')
  // 0.8.5: the reply's start on the left (글보기 reads it all); no bubble, a fixed frame.
  assert.match(box(u, 'left'), /^두 가지로 나눴어요\./)
  assert.deepEqual(BOT_BUTTONS.map((b) => b.action), ['speak', 'status', 'sessions', 'offask'])
  // 0.8.7 (owner): 1 글보기, 2 확인 필요 (n), 3 직접 말하기, 4 작업 현황, 5 전체 세션 보기, 6 설정, numbered.
  assert.deepEqual(labels(u), ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  // 0.8.10: each in its own box.
  assert.equal(box(u, 'key0'), '▶ 1 글보기')
  assert.equal(box(u, 'key1').trim(), '2 확인 필요 (1)')
  assert.equal(box(u, 'key5').trim(), '6 설정')
  assert.ok(fullPages(u) > 1)
  assert.match(head(s['bot3-6-page2']), /^Glass  글보기/)
  assert.match(foot(s['bot3-6-page2']), /▲▼ 넘기기.*\d\/\d쪽$/)
  // While the bot works: the same four, then 작업 멈추기.
  const w = s['bot3-5-working']
  assert.match(head(w), /^○ Glass  작업 중/)
  assert.deepEqual(labels(w).slice(0, 7), ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정', '작업 멈추기'])
  // 전체 보기 = the bot's session list, with the session it just started.
  assert.match(head(s['bot3-7-sessions']), /^Glass  세션/)
})

test('작업 현황 정리: at most 6 lines, waiting on the owner first; the header has the place and the mark only', () => {
  const u = s['bot3-2-status']
  assert.equal(head(u), '● Glass  작업 현황')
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
  // 1.0.6: in the six slots like every other screen.
  assert.equal(box(u, 'key0'), '▶ 1 취소 (추천)')
  assert.equal(box(s['bot3-4-off-armed'], 'key1'), '▶ 2 봇 끄기')
  assert.ok(!ARMED_ACTIONS.has('botoff'), 'the confirm screen is the confirmation')
  assert.match(foot(u), /●● 취소/)
  const made = { ...u, bot: { id: 'research', name: 'Research' } }
  assert.match(box(made, 'note').replace(/\n/g, ' '), /목록에서 빠지고, 같은 이름으로 만들면 돌아와요/)
  assert.equal(render({ ...u, banner: { id: 'x', name: 'x', botName: 'Glass' } }).boxes.find((b) => b.name === 'banner'), undefined, 'no banner over the confirm')
})
