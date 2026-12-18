// 0.7.2: groups of sessions no bot started (e.g. "Even2 (Mac)") on the bot list and their screens.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { botItems, buttons, homeItems, render, type Ui } from '../src/screens.ts'
import { groupScreens as g } from '../src/fixtures.ts'

const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
const cards = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('bot') || b.name.startsWith('card')).map((b) => b.text)
const labels = (u: Ui) => buttons(u).map((b) => b.label)

test('bot list: group cards after the bots, counted (live and finished), never "봇 끄기"', () => {
  const u = g['grp-1-bots']
  assert.deepEqual(botItems(u).map((b) => b.name), ['Glass', 'Even2 (Mac)', '다른 곳에서 시작된 세션', '새 봇', '연결된 기기'])
  assert.match(head(u), /^Orca Glass  봇 1 · 다른 곳 2 +● 답변 필요 1$/)
  const [, even2] = cards(u)
  // 1.0.6: two lines, its counts on the first, its last words on the second.
  assert.match(even2, /^▶ ◇ Even2 \(Mac\) +답변 필요 · 세션 3 · 지난 38\nGlassbot brand kit/)
  const other = cards({ ...u, botFocus: 2 })[1]
  assert.match(other, /◇ 다른 곳에서 시작된 세션 +끝난 세션만 · 지난 2/)
})

test('group sessions: live first, then finished; no + 새 세션 and no 지난 세션 모두 닫기', () => {
  const u = g['grp-2-sessions']
  assert.deepEqual(homeItems(u).map((s) => s.state), ['answer', 'working', 'working', 'done', 'done'])
  assert.ok(!homeItems(u).some((s) => s.kind), 'no extra rows')
  assert.match(head(u), /^Even2 \(Mac\)  세션 +● 답변 필요 1$/)
  assert.match(foot(u), /●● 봇 화면  길게: 직접 지시/)
  assert.match(cards(u)[0], /^▶ ● Glassbot brand kit/)
  const empty = { ...u, sessions: [] }
  assert.match(cards(empty)[0], /여기 남은 세션이 없어요/)
})

test('group session: 직접 지시 and 세션 끄기 (second tap); no "<bot>에게 묻기"', () => {
  assert.deepEqual(labels(g['grp-4-session-live']), ['글보기', '직접 지시', '설정'])
  assert.deepEqual(labels({ ...g['grp-5-session-armed'], screen: 'botset' }), ['한 번 더 누름', '돌아가기'])
  assert.match(foot(g['grp-5-session-armed']), /한 번 더: 세션 끄기/)
  assert.deepEqual(labels(g['grp-6-session-done']), ['글보기', '직접 지시', '설정'])
})
