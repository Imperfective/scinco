// The 헤이 신코 switch in the settings, and the other on/off settings (안경 알림) drawn the same way.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wakeState } from '../src/wake-control.ts'

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const pub = readFileSync(new URL('../src/public.ts', import.meta.url), 'utf8')

test('the 헤이 신코 switch and the notification switches are real switches', () => {
  for (const id of ['wake-on', 'notify-answer', 'notify-failed', 'notify-done', 'notify-report']) {
    const tag = html.match(new RegExp(`<input [^>]*id="${id}"[^>]*>`))?.[0] ?? ''
    assert.match(tag, /type="checkbox"/, id)
    assert.match(tag, /role="switch"/, id)
    assert.match(tag, /class="switch"/, id)
    assert.match(html, new RegExp(`<label class="switchrow">[^\\n]*id="${id}"`), `${id}: the whole row is its label`)
  }
  assert.doesNotMatch(html, /<input type="checkbox"(?![^>]*role="switch")/, 'no plain checkbox left in the settings')
  assert.match(html, /input\.switch:checked \{ background-color: var\(--accent\)/)
  assert.match(html, /prefers-reduced-motion: reduce\) \{ input\.switch \{ transition: none; \}/)
  assert.match(html, /input\.switch:disabled \{ opacity: \.45/)
  // Its state comes from the shared wake state: on or off, and not to be touched while a take is recorded.
  assert.match(pub, /\$<HTMLInputElement>\('wake-on'\)\.checked = v\.on/)
  assert.match(pub, /\$<HTMLInputElement>\('wake-on'\)\.disabled = busy/)
})

test('the line under the switch says what is on, how many takes there are and what is next', () => {
  assert.equal(wakeState(true, 3), '켜짐 · 목소리 3/3 등록됨')
  assert.equal(wakeState(false, 3), '꺼짐 · 목소리 3/3 등록됨')
  assert.equal(wakeState(false, 1), '꺼짐 · 목소리 1/3 · 켜면 남은 녹음부터 해요')
  assert.equal(wakeState(true, 2), '켜짐 · 목소리 2/3 · 녹음을 마치면 들어요')
})
