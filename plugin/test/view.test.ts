// The screen model is the contract between bridge output and the 576x288 display. Widths are
// firmware pixels (pretext), so a line that passes here is not re-wrapped (and clipped) on glasses.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BODY_LINES, TEXT_W, clean, px, replyLines, window, wrap } from '../src/view.ts'
import { render, type Ui } from '../src/screens.ts'

const base: Ui = { screen: 'full', connected: true, sessions: [], listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '' }

const LONG = `원인을 찾았습니다. 안경 화면은 576px 폭인데, 플러그인이 글자 수(64칸)로 줄을 나눴습니다. 실제 펌웨어 글꼴은 영문 소문자가 약 11px, 한글이 18px 입니다.

The fix measures every line with the firmware font metrics and wraps at the real pixel width.

\`\`\`ts
export function wrap(text: string, maxPx = TEXT_W): string[] {
\tif (getTextWidth(line + word) <= maxPx) line += word // a very long trailing comment that must be hard-broken somewhere
}
\`\`\`

${'긴 답장은 여러 페이지로 나뉩니다. '.repeat(12)}
${'x'.repeat(150)}`

const fullText = (u: Ui) => render(u).boxes.find((b) => b.name === 'full')!.text
const allPages = (u: Ui) => {
  const out: string[] = []
  for (let i = 0; i < 60; i++) out.push(...fullText({ ...u, page: i }).split('\n'))
  return out
}

test('wrap keeps every line inside the measured width, for Hangul, Latin, code and unbroken tokens', () => {
  for (const line of wrap(clean(LONG))) assert.ok(px(line) <= TEXT_W, `${px(line)}px: ${line}`)
  for (const line of replyLines(LONG)) assert.ok(px(line) <= TEXT_W, `${px(line)}px: ${line}`)
  assert.equal(wrap('a\n\nb').length, 3, 'blank lines inside text are kept')
  assert.ok(wrap('가'.repeat(40)).length === 2, 'Hangul is 18px: 40 syllables need two lines')
})

test('no text is lost: every word of a long reply appears on some page', () => {
  const s: Ui = { ...base, done: { prompt: '긴 답 부탁해', text: LONG } }
  const pages = allPages(s).join(' ').replace(/\s+/g, ' ')
  for (const word of ['원인을', '18px', 'firmware', 'getTextWidth(line', 'hard-broken', '나뉩니다.']) assert.ok(pages.includes(word), word)
  // 1.0.6: whole pages; where the reader is sits at the bottom right ("▼ 2/5쪽", "끝 5/5쪽").
  const r = render({ ...s, page: 1 })
  assert.match(r.boxes[0].text.split('\n')[0], /^Glass  글보기$/)
  assert.match(r.boxes[1].text, /▼ 2\/\d+쪽$/)
})

test('code blocks are framed, tabs become spaces, missing glyphs are replaced', () => {
  const lines = replyLines(LONG)
  assert.ok(lines.some((l) => l.startsWith('┌─ ts')))
  assert.ok(lines.some((l) => l === '└─'))
  assert.ok(lines.filter((l) => l.startsWith('│')).length >= 3)
  assert.ok(!lines.join('').includes('\t'))
  assert.equal(clean('a ▸ b'), 'a › b')
})

