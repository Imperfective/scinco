// 0.7.4: groups (a bot elsewhere, e.g. the Mac) get the same
// bot screen: the four buttons, a one-line reason when the bot cannot be reached, its sessions readable.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buttons, groupBlocked, render, gridScreen, type Ui } from '../src/screens.ts'
import { v074Screens as s } from '../src/fixtures.ts'

const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const box = (u: Ui, name: string) => (render(u).boxes.find((b) => b.name === name)?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (name === 'left' && gridScreen(u) ? '' : m))

test('the bot screen header has neither the model nor the version (1.0.6: the model is in 설정, the version on the phone page)', () => {
  assert.match(head(s['v4-1-glass']), /^■ Glass  완료$/)
  for (const u of Object.values(s)) assert.doesNotMatch(render(u).mirror, /v0\.7\.4/)
  assert.deepEqual(labels(s['v4-1-glass']).slice(2, 6), ['직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
})

test('group bot screen: four buttons, why it cannot be reached, its newest session; sessions one tap away', () => {
  const g = s['v4-2-group-blocked']
  assert.match(head(g), /^● Even2 \(Mac\)  답변 필요$/)
  assert.deepEqual(labels(g), ['확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  assert.deepEqual(labels({ ...g, screen: 'botset' }), ['봇 끄기', '돌아가기'], 'a group: 설정 has only 봇 끄기')
  const left = box(g, 'left').replace(/\n/g, ' ')
  // 0.8.2: its sessions as the numbered list (needs-answer first) under the reach line.
  assert.match(left, /말하기 불가: .*연결돼 있지 않아요/)
  assert.match(left, /● Glassbot brand kit/, '1.0.6: no #n beside the numbered buttons')
  assert.match(box({ ...g, sessions: [] }, 'left').replace(/\n/g, ' '), /세션 0 · 지난 0/)
  assert.match(groupBlocked(g)!, /연결돼 있지 않아요/)
  assert.match(foot(g), /●● 봇 목록/)
  const ok = s['v4-3-group-reachable']
  assert.equal(groupBlocked(ok), null)
  // 1.0.6: reachable needs no line; what it is, in full, then its sessions.
  assert.doesNotMatch(box(ok, 'left'), /말하기 불가|직접 말하면/)
  assert.match(box(ok, 'left').replace(/\n/g, ' '), /이 서버의 세션 +● Glassbot brand kit/)
  assert.match(head(s['v4-4-group-status']), /^● Even2 \(Mac\)  작업 현황/)
  const off = s['v4-5-group-off']
  assert.match(box(off, 'note').replace(/\n/g, ' '), /이 서버에서 도는 세션 3개를 멈춰요\. Even2 \(Mac\) 자체는 다른 컴퓨터에 있어 여기서 끌 수 없어요/)
  assert.match(foot(s['v4-6-group-sessions']), /●● 봇 화면/, 'the session list goes back to the group\'s bot screen')
  assert.equal(groupBlocked({ ...g, bot: { id: 'glass', name: 'Glass', default: true } }), null, 'not a group: never blocked')
})
