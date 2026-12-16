// Screens beyond the owner's 8 mockups: connection (pair, connecting, retry, offline), empty list,
// new request by voice, result / failed, stop confirmation, and the other-session banner.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PADDING, buttons, isEmptyList, render, replyPages, resultLines, type Box, type Ui } from '../src/screens.ts'
import { extraScreens, fixtureParts } from '../src/fixtures.ts'
import { px } from '../src/view.ts'

const { base, main, done } = fixtureParts

function inner(b: Box): { w: number; lines: number } {
  const pad = b.border ? 1 + (PADDING[b.name.replace(/\d+$/, '')] ?? 6) : 0
  return { w: b.w - 2 * pad, lines: Math.floor((b.h - 2 * pad) / 27) }
}

for (const [name, u] of Object.entries(extraScreens)) {
  test(`${name}: containers fit the canvas and their text fits them`, () => {
    const { boxes } = render(u)
    assert.ok(boxes.length <= 8, `${boxes.length} containers`)
    assert.equal(boxes.filter((b) => b.capture).length, 1)
    assert.equal(new Set(boxes.map((b) => b.id)).size, boxes.length)
    for (const b of boxes) {
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 576 && b.y + b.h <= 288, `${b.name} outside the canvas`)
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

const head = (u: Ui) => render(u).boxes[0].text
const text = (u: Ui, name: string) => render(u).boxes.find((b) => b.name === name)?.text ?? ''
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)

test('connection screens: pair steps, retry countdown, offline buttons', () => {
  const s = extraScreens
  assert.match(head(s['extra-1-pair']), /^○ Orca Glass  연결 필요/)
  assert.match(text(s['extra-1-pair'], 'left'), /폰에서 연결 코드를 넣어 주세요/)
  assert.match(text(s['extra-1-pair'], 'note'), /^1 .*\n2 .*\n3 /)
  assert.deepEqual(labels(s['extra-1-pair']), ['다시 확인'])
  assert.deepEqual(labels(s['extra-2-connecting']), [])
  assert.match(head(s['extra-3-retry']), /^○ Glass  다시 연결 중/)
  assert.match(text(s['extra-3-retry'], 'note'), /2번째 다시 연결 · 4초 뒤/)
  assert.deepEqual(labels(s['extra-4-offline']), ['다시 시도', '연결 코드 다시 넣기'])
  assert.match(text(s['extra-4-offline'], 'note'), /bridge\.example\.com/)
})

test('empty: Level 1 explains Glass, with the four bot buttons', () => {
  const u = extraScreens['extra-5-empty']
  assert.ok(isEmptyList(u))
  assert.ok(!isEmptyList(base))
  assert.match(head(u), /^■ Glass  봇/)
  assert.match(text(u, 'left'), /Glass 에게 직접 말하세요/)
  assert.deepEqual(labels(u), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기', '모델·노력'])
})

test('new request: voice screens say 새 요청 and send as a new request', () => {
  assert.match(head(extraScreens['extra-6-new-speak']), /^● 새 요청  듣는 중/)
  assert.match(text(extraScreens['extra-6-new-speak'], 'left'), /할 일을 말하세요/)
  assert.match(head(extraScreens['extra-7-new-heard']), /^● 새 요청  보내기 전 확인/)
  assert.deepEqual(labels(extraScreens['extra-7-new-heard']), ['새 요청 보내기', '다시 말하기', '취소'])
})

test('result: ■ 완료 with what changed; failed is ● 실패 with retry first', () => {
  const r = extraScreens['extra-8-result']
  assert.match(head(r), /^■ Glass  완료/)
  assert.equal(text(r, 'bubble'), '결제 실패 처리 고쳐줘')
  // 0.8.3: the reply is paged on the bot screen; what changed (files, tests) ends its last page.
  const lastPage = buttons(r).filter((b) => b.action.startsWith('page:')).at(-1)
  const rl = lastPage ? { ...r, focus: buttons(r).findIndex((b) => b.action === lastPage.action) } : r
  assert.deepEqual(replyPages(r).lines.slice(-2), ['· 파일 2개: payment.rs, payment.rs', '· 테스트 12 통과'])
  assert.match(text(rl, 'left').split('\n\n● #1')[0], /· 테스트 12 통과$/)
  assert.deepEqual(labels(r), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기', '확인 필요 (1)', '대화 넘겨보기', '모델·노력'])
  const f = extraScreens['extra-9-failed']
  assert.match(head(f), /^● Glass  실패/)
  assert.match(text(f, 'left'), /^실패했어요\./)
  assert.deepEqual(labels(f), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기', '확인 필요 (1)', '대화 넘겨보기', '다시 시도', '모델·노력'])
  assert.match(head({ ...r, done: { ...done, status: 'cancelled' } }), /^■ Glass  중단됨/)
  assert.ok(resultLines({ text: '가 '.repeat(400) }, 6).length <= 6)
})

test('stop: 계속하기 focused, 작업 멈추기 needs a second tap; working offers 작업 멈추기', () => {
  const st = extraScreens['extra-10-stop']
  assert.match(head(st), /^● Glass  멈출까요\?/)
  assert.deepEqual(labels(st), ['계속하기', '작업 멈추기'])
  assert.match(text(st, 'btn0'), /^▶ 계속하기/)
  assert.match(text(st, 'note'), /3\/5\n테스트 작성 중/)
  const armed = extraScreens['extra-11-stop-confirm2']
  assert.equal(text(armed, 'btn1'), '▶ 한 번 더 누름')
  assert.match(text(armed, 'footer'), /한 번 더: 멈추기/)
  assert.deepEqual(labels({ ...base, screen: 'convo', session: main, active: true }), ['직접 말하기', '작업 현황 정리', '전체 보기', '봇 끄기', '확인 필요 (1)', '작업 멈추기'])
})

test('banner: another session needing an answer replaces the footer, not on the list', () => {
  const b = extraScreens['extra-12-banner']
  assert.match(text(b, 'banner'), /^● Glass › 결제 모듈  답변 필요 +●● 세션 목록에서$/)
  assert.equal(text(b, 'footer'), '')
  assert.equal(text({ ...b, screen: 'list' }, 'banner'), '')
})
