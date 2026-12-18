// 0.7.1: "봇 삭제" (a warning with 취소 focused, then 삭제, then one more tap) and "연결된 기기".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARMED_ACTIONS, botItems, buttons, deleteWarning, render, gridScreen, type Ui } from '../src/screens.ts'
import { secureScreens as s, botScreens } from '../src/fixtures.ts'

const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const box = (u: Ui, name: string) => (render(u).boxes.find((b) => b.name === name)?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (name === 'left' && gridScreen(u) ? '' : m))

test('봇 삭제: at the end of a made bot\'s buttons (봇 끄기 is in the top four), never for Glass', () => {
  // 0.8.7: 봇 삭제 is the last action of 설정 (before 돌아가기).
  const all = (u: Ui) => [...labels(u), ...labels({ ...u, screen: 'botset' })]
  assert.equal(labels({ ...s['sec-1-botdel-button'], screen: 'botset' }).at(-2), '봇 삭제')
  assert.equal(labels(s['sec-1-botdel-button'])[5], '설정')
  const glass = { ...s['sec-1-botdel-button'], bot: { id: 'glass', name: 'Glass', default: true } }
  assert.ok(!all(glass).includes('봇 삭제'))
  assert.ok(all(botScreens['bots-7-made']).includes('봇 삭제'), 'a made bot has it even when alone')
})

test('봇 삭제 warning: the text, 취소 focused, 삭제 needs one more tap', () => {
  const w = s['sec-2-botdel-warning']
  assert.match(head(w), /^● 봇 삭제: Research/)
  assert.equal(deleteWarning('Research'), '봇 삭제: Research. 대화, 규칙, 메모 폴더가 모두 지워지고 되돌릴 수 없어요.')
  assert.match(box(w, 'left').replace(/\n/g, ' '), /대화, 규칙, 메모 폴더가 모두 지워지고 되돌릴 수 없어요/)
  assert.deepEqual(labels(w), ['취소', '삭제'])
  assert.equal(w.focus, 0)
  assert.match(box(w, 'key0'), /^▶ 취소/)
  assert.ok(buttons(w)[1].arm, '삭제 is armed (second tap)')
  assert.ok(ARMED_ACTIONS.has('botdelete'))
  const a = s['sec-4-botdel-armed']
  assert.equal(labels(a)[1], '한 번 더 누르면 삭제')
  assert.match(foot(a), /한 번 더: 삭제 +다른 동작: 취소/)
  assert.match(box(a, 'note'), /다른 동작은 모두 취소/)
})

test('연결된 기기: a row on the bot list, the focused device\'s details, 연결 끊기 on the second tap', () => {
  const list = s['sec-5-bots-devices-row']
  assert.equal(botItems(list).at(-1)!.kind, 'devices')
  // 1.0.6: the row says where it goes; the footer keeps only ●● 나가기.
  assert.match(render(list).boxes.find((b) => b.text.includes('연결된 기기'))!.text, /^▶ 연결된 기기\n/)
  const d = s['sec-6-devices']
  assert.match(head(d), /^연결된 기기 3/)
  assert.deepEqual(labels(d), ['기존 기기 (공용 토큰)', '안경 앱 · iPhone (이 기기)', 'Mac · Chrome', '닫기'])
  assert.match(box(d, 'left'), /^Mac · Chrome\n처음 .+\n마지막 /)
  assert.match(box(d, 'left'), /두 번 누르면 연결을 끊어요/)
  const a = s['sec-7-devices-armed']
  assert.equal(labels(a)[2], '한 번 더: 연결 끊기')
  assert.match(foot(a), /한 번 더: 연결 끊기/)
})
