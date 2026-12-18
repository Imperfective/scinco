// Continuity on the phone: the saved-history cache (2 MB, split keys) and the history screens,
// which work with the PC off.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CACHE_MAX, loadMemory, saveMemory, trimSnapshot, type MemorySnapshot } from '../src/memory.ts'
import { PADDING, botItems, buttons, render, type Box, type Ui } from '../src/screens.ts'
import { fixtureParts } from '../src/fixtures.ts'
import { px } from '../src/view.ts'

const snap = (n = 3, msgs = 6, len = 80): MemorySnapshot => ({
  at: Date.UTC(2026, 11, 16, 5), pc: 'server', repo: 'me/scinco-memory', bots: [
    { id: 'glass', name: 'Glass', purpose: '기본 봇 · 코딩 요청과 워커 세션 관리', sessions: Array.from({ length: n }, (_, i) => ({
      id: `pc-${i}`, title: i ? `워커 ${i}` : 'Glass · server', pc: 'server', updatedAt: Date.UTC(2026, 11, 16, 5 - i), worker: i > 0,
      summary: '릴레이를 배포했고 사이트 미리보기를 올렸어요. 다음은 소유자 확인.',
      messages: Array.from({ length: msgs }, (_, k) => ({ role: k % 2 ? 'bot' as const : 'user' as const, text: '가'.repeat(len) + ` ${k}`, at: Date.UTC(2026, 11, 16, 4, k) })),
    })) },
    { id: 'empty', name: 'Empty', purpose: '', sessions: [] },
  ],
})

function inner(b: Box): { w: number; lines: number } {
  const pad = b.border ? 1 + (PADDING[b.name.replace(/\d+$/, '')] ?? 6) : 0
  return { w: b.w - 2 * pad, lines: Math.floor((b.h - 2 * pad) / 27) }
}
function fits(u: Ui) {
  const { boxes } = render(u)
  assert.equal(new Set(boxes.map((b) => b.id)).size, boxes.length)
  for (const b of boxes) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 576 && b.y + b.h <= 288, `${b.name} outside`)
    const room = inner(b)
    const rows = b.text.split('\n')
    assert.ok(rows.length <= room.lines, `${b.name}: ${rows.length} lines > ${room.lines}`)
    for (const r of rows) assert.ok(px(r) <= room.w, `${b.name}: ${px(r)}px > ${room.w}: ${r}`)
  }
  return boxes
}

test('cache: split keys round trip, trimmed to 2 MB keeping summaries', async () => {
  const store = new Map<string, string>()
  const s = snap()
  await saveMemory(async (k, v) => void store.set(k, v), s)
  assert.deepEqual(await loadMemory(async (k) => store.get(k) ?? ''), s)
  const big = snap(30, 200, 400) // ~ 7 MB of Hangul
  const t = trimSnapshot(big)
  assert.ok(new TextEncoder().encode(JSON.stringify(t)).length <= CACHE_MAX)
  assert.equal(t.bots[0].sessions.length, 30, 'sessions stay, old messages go')
  assert.ok(t.bots[0].sessions.every((x) => x.summary))
  assert.equal(t.bots[0].sessions[0].messages.length, 200, 'the newest session keeps its messages')
  const len = await saveMemory(async (k, v) => void store.set(k, v), big)
  assert.ok(len <= CACHE_MAX && Number(store.get('mem_n')) > 1 && [...store.values()].every((v) => v.length <= 60 * 1024))
  assert.equal(await loadMemory(async () => ''), undefined)
})

test('history: offline screen offers it, bots → sessions → reading, all fit the glasses', () => {
  const base = { ...fixtureParts.base, memory: snap() } as Ui
  const offline: Ui = { ...base, connected: false, link: 'offline', screen: 'result' }
  assert.ok(buttons(offline).some((b) => b.action === 'hist:open'))
  assert.ok(!buttons({ ...offline, memory: undefined }).some((b) => b.action === 'hist:open'))
  const bots: Ui = { ...offline, screen: 'history', history: { level: 'bots' }, focus: 0 }
  assert.deepEqual(buttons(bots).map((b) => b.action), ['hist:bot:glass'], 'bots without sessions are not listed')
  assert.match(fits(bots)[0].text, /기록.*PC 꺼짐/)
  const sessions: Ui = { ...bots, history: { level: 'sessions', bot: 'glass' } }
  assert.equal(buttons(sessions).length, 3)
  assert.match(render(sessions).mirror, /릴레이를 배포했고/)
  fits(sessions)
  const read: Ui = { ...sessions, history: { level: 'read', bot: 'glass', session: 'pc-0' }, page: 1 }
  const boxes = fits(read)
  // 1.0.6: where you are at the footer's right end, as in 글보기.
  assert.match(boxes[1].text, /2\/\d+쪽$/)
  // Connected: the bot list has a "기록" row.
  const on: Ui = { ...base, connected: true, screen: 'bots' }
  const rows = botItems(on)
  const at = rows.findIndex((r) => r.kind === 'history')
  assert.ok(at > 0)
  assert.match(render({ ...on, botFocus: at }).mirror, /▶ 기록/)
  assert.ok(!botItems({ ...on, memory: undefined }).some((r) => r.kind === 'history'))
})
