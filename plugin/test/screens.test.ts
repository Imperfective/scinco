// The owner's mockup screens: every container's text must fit inside it in firmware pixels (no
// firmware re-wrap, no clipping), at most 8 containers, exactly one input capture.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PADDING, actionLabel, askLayout, buttons, choiceText, convoKind, progressOf, render, sortSessions, type Box, type Ui } from '../src/screens.ts'
import { META, px } from '../src/view.ts'

const sessions = sortSessions([
  { id: 'w2', name: 'README 정리', state: 'done', summary: 'README 3개 파일 수정', updatedAt: 1 },
  { id: 'main', name: '결제 모듈', state: 'answer', summary: '재시도는 몇 번으로 할까요?', main: true, updatedAt: 3 },
  { id: 'w1', name: '입력 검증', state: 'working', summary: '입력 검증 테스트 실행 중', updatedAt: 2 },
])
const glass = sessions[0]
const base: Ui = { screen: 'list', connected: true, sessions, listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '' }
const ask = { id: 'c1', summary: '재시도는 몇 번으로 할까요?', choices: ['once', 'deny'], options: ['3번', '5번', '재시도 없음'] }
const push = { id: 'c2', summary: 'main 브랜치에 push할까요? 파일 2개, 64줄이 바뀝니다.', choices: ['once', 'deny'], options: ['push', '나중에'] }
const reply = '결제 실패 시 재시도 로직을 넣었습니다. 네트워크 오류만 재시도하고, 카드 거절은 바로 실패로 처리합니다.\n' + META + 'edit payment.rs\n'

const screens: Record<string, Ui> = {
  'ui-1-list': base,
  'ui-2-ask': { ...base, screen: 'convo', session: glass, prompt: '결제 실패 처리 고쳐줘', reply, active: true, approval: ask },
  'ui-3-full': { ...base, screen: 'full', session: glass, prompt: '결제 실패 처리 고쳐줘', reply: reply.repeat(6), active: true, approval: ask },
  'ui-4-speak': { ...base, screen: 'speak', session: glass, levels: [0.2, 0.8, 0.5, 1, 0.1], heard: '재시도는 세 번으로 하고 테스트도 같이 돌려 주세요 '.repeat(4) },
  'ui-5-heard': { ...base, screen: 'heard', session: glass, heard: '재시도는 세 번으로 하고 테스트도 같이 돌려 주세요' },
  'ui-6-working': { ...base, screen: 'convo', session: glass, prompt: '3번', reply: 'payment.rs를 고치고 있어요.\n[3/5] 테스트 작성 중\n', active: true, lastTool: 'edit payment.rs' },
  'ui-7-approve': { ...base, screen: 'convo', session: glass, prompt: '3번', reply: '테스트 12개가 통과했어요.', active: true, approval: push },
  'ui-8-confirm2': { ...base, screen: 'convo', session: glass, prompt: '3번', reply: '테스트 12개가 통과했어요.', active: true, approval: push, focus: 1, armed: true },
  error: { ...base, connected: false, error: '브리지 연결 실패: https://bridge.example.com (Failed to fetch) '.repeat(3) },
}

function inner(b: Box): { w: number; lines: number } {
  const pad = b.border ? 1 + (PADDING[b.name.replace(/\d+$/, '')] ?? 6) : 0
  return { w: b.w - 2 * pad, lines: Math.floor((b.h - 2 * pad) / 27) }
}

for (const [name, u] of Object.entries(screens)) {
  test(`${name}: containers fit the canvas and their text fits them`, () => {
    const { boxes } = render(u)
    assert.ok(boxes.length <= 8, `${boxes.length} containers`)
    assert.equal(boxes.filter((b) => b.capture).length, 1, 'exactly one capture container')
    assert.equal(new Set(boxes.map((b) => b.id)).size, boxes.length, 'unique ids')
    for (const b of boxes) {
      assert.ok(b.name.length <= 16)
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 576 && b.y + b.h <= 288, `${b.name} outside the canvas`)
      assert.ok(b.text.length <= 990)
      const room = inner(b)
      const rows = b.text.split('\n')
      assert.ok(rows.length <= room.lines, `${b.name}: ${rows.length} lines > ${room.lines}`)
      for (const r of rows) assert.ok(px(r) <= room.w, `${b.name}: ${px(r)}px > ${room.w}: ${r}`)
    }
    const fixed = boxes.filter((b) => !b.capture && b.name !== 'footer')
    for (let i = 0; i < fixed.length; i++) for (let j = i + 1; j < fixed.length; j++) {
      const a = fixed[i], c = fixed[j]
      const overlap = a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h
      assert.ok(!overlap, `${a.name} overlaps ${c.name}`)
    }
  })
}

test('session list (level 2): + 새 세션, needs-answer, working, then past; focused card has ▶', () => {
  assert.deepEqual(sessions.map((s) => s.state), ['answer', 'working', 'done'])
  const u = { ...base, listFocus: 1 }
  const cards = render(u).boxes.filter((b) => b.name.startsWith('card'))
  assert.equal(cards.length, 3)
  assert.match(cards[0].text, /^\+ 새 세션/)
  assert.match(cards[1].text, /^▶ ○ 입력 검증 +작업 중/, 'Glass itself is Level 1, not a card')
  assert.match(cards[2].text, /^■ README 정리 +지난 세션/)
  assert.ok(cards[1].color > cards[0].color, 'focused card is brighter')
  assert.equal(render(base).boxes[0].text.split('\n')[0], 'Glass  세션', '1.0.6: no counts; ● 답변 필요 n only when something waits')
})

test('answer screen: numbered options (recommended marked), then 기타 · 말로 답하기 and full view', () => {
  const u = { ...screens['ui-2-ask'], approval: { ...ask, recommended: 0 } }
  assert.equal(convoKind(u), 'ask')
  assert.deepEqual(buttons(u).map(choiceText), ['1 3번 (추천)', '2 5번', '3 재시도 없음', '기타 · 말로 답하기', '글보기', '전체 세션 보기'])
  assert.equal(askLayout(u), 'column', 'short labels: right column')
  // 0.8.10: one box per button, only ▶ moves.
  const menu = (x: Ui) => render(x).boxes.filter((b) => b.name.startsWith('key')).map((b) => b.text)
  assert.deepEqual(menu(u).slice(0, 4), ['▶ 1 3번 (추천)', '   2 5번', '   3 재시도 없음', '   기타 · 말로'])
  assert.equal(menu({ ...u, focus: 4 })[4], '▶ 글보기', 'the menu stays, ▶ moves')
  assert.match(render(u).boxes[0].text.split('\n')[0], /^● 결제 모듈  답변 필요/)
  // 1.0.6: the question is the first thing under the header.
  assert.match(render(u).boxes[0].text.split('\n')[2], /^재시도/)
  const long = { ...u, approval: { ...ask, options: ['안경 진동·배너 강화', '휴대폰 푸시 알림', '취소/보류'] } }
  assert.equal(askLayout(long), 'list', 'a label too long for the column: full-width list')
  const rows = render(long).boxes.filter((b) => b.name.startsWith('opt'))
  assert.deepEqual(rows.map((b) => b.text.trim()), ['▶ 1 안경 진동·배너 강화', '2 휴대폰 푸시 알림', '3 취소/보류', '기타 · 말로 답하기', '글보기'], 'first page; 전체 세션 보기 on the next')
  const six = { ...long, focus: 6, approval: { ...ask, options: ['안경 진동·배너 강화', '휴대폰 푸시 알림', '2분마다 진행 알림', '매일 아침 요약', '취소/보류'] } }
  assert.match(render(six).boxes[1].text, /선택지 2\/2$/, 'more rows than fit: paged, the focused row is shown (where: the footer\'s right end)')
  assert.ok(render(six).boxes.filter((b) => b.name.startsWith('opt')).some((b) => /^▶ 글보기/.test(b.text)))
  assert.ok(!render(long).boxes.some((b) => b.name === 'bubble'), 'the list layout drops the bubble')
  assert.ok(!buttons({ ...u, reply: '' }).some((b) => b.label === '글보기'), 'no full view without text before the question')
})

test('approval: safe default focused, the action needs a second tap', () => {
  const perm = { id: 'p1', summary: 'git push origin main', choices: ['once', 'deny'], command: 'git push origin main' }
  const u = { ...screens['ui-7-approve'], approval: perm }
  assert.equal(convoKind(u), 'approve', 'a backend permission prompt without options')
  // 1.0.6: said in Korean, the question's words before the command's; in the six slots.
  assert.equal(actionLabel(perm), '푸시하기')
  assert.equal(actionLabel({ ...perm, summary: '운영 서버에 배포하려고 해요', command: 'git push && ./deploy.sh' }), '배포하기')
  assert.equal(actionLabel({ ...perm, summary: 'feature 브랜치를 main 에 머지할까요?', command: undefined }), '합치기')
  assert.deepEqual(buttons(u).map((b) => b.label), ['나중에', '푸시하기', '말로 답하기'])
  assert.match(render(u).boxes.find((b) => b.name === 'key0')!.text, /^▶ 나중에/)
  const armed = render({ ...u, focus: 1, armed: true })
  assert.equal(armed.boxes.find((b) => b.name === 'key1')!.text, '▶ 한 번 더 누름')
  assert.match(armed.boxes.find((b) => b.name === 'footer')!.text, /한 번 더/)
  assert.equal(convoKind({ ...u, approval: push }), 'ask', 'a dangerous question with options keeps its options')
  assert.deepEqual(buttons({ ...u, approval: push }).map((b) => [b.label, !!b.arm]).slice(0, 2), [['push', true], ['나중에', false]])
})

test('working: progress bar with n/m and the current step', () => {
  assert.deepEqual(progressOf('a\n[3/5] 테스트 작성 중\n'), { done: 3, total: 5, step: '테스트 작성 중' })
  assert.equal(progressOf('2026/12/15 날짜'), null)
  const left = render(screens['ui-6-working']).boxes.find((b) => b.name === 'left')!.text
  assert.match(left, /payment\.rs를 고치고 있어요\./)
  assert.match(left, /━+─+  3\/5/)
  assert.match(left, /테스트 작성 중$/)
  assert.match(render(screens['ui-6-working']).boxes[0].text.split('\n')[0], /^○ 결제 모듈  작업 중/)
})

test('voice screens: level bar, live transcript box, confirm before send', () => {
  const sp = render(screens['ui-4-speak'])
  assert.match(sp.boxes[0].text.split('\n')[0], /^결제 모듈  듣는 중/)
  assert.match(sp.boxes.find((b) => b.name === 'left')!.text, /[▁▂▃▄▅▆▇█]{16}\n편하게 말하세요/)
  assert.deepEqual(buttons(screens['ui-4-speak']).map((b) => b.label), ['다 말했어요', '취소'])
  const he = render(screens['ui-5-heard'])
  assert.match(he.boxes[0].text.split('\n')[0], /보내기 전 확인/)
  assert.match(he.boxes.find((b) => b.name === 'box')!.text, /재시도는 세 번으로/)
  assert.deepEqual(buttons(screens['ui-5-heard']).map((b) => b.label), ['보내기', '다시 말하기', '취소'])
})
