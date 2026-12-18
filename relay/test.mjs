// node relay/test.mjs : the Worker against an in-memory KV and a fake bridge (no Cloudflare needed).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import worker, { allowedTarget, measuredLayout, textPx, widgetFields, WIDGET_LAYOUT } from './worker.js'

const kv = new Map()
const env = { BRIDGES: { get: async (k, t) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => void kv.set(k, v) } }
let seen
const bridge = createServer((req, res) => {
  seen = { url: req.url, headers: req.headers }
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
})
await new Promise((r) => bridge.listen(0, '127.0.0.1', r))
const port = bridge.address().port
const realFetch = globalThis.fetch
// The Worker may only forward to https hosts; map the fake host to the local server.
globalThis.fetch = (u, init) => realFetch(String(u).replace('https://fake-bridge.trycloudflare.com', `http://127.0.0.1:${port}`), init)

const call = (path, init = {}) => worker.fetch(new Request('https://relay.test' + path, init), env)
assert.equal(allowedTarget('https://a-b-c-d.trycloudflare.com'), true)
for (const bad of ['http://x.com', 'https://127.0.0.1', 'https://localhost', 'https://[::1]', 'https://nas.local', 'https://u:p@x.com']) assert.equal(allowedTarget(bad), false, bad)
const reg = (secret, url = 'https://fake-bridge.trycloudflare.com') => call('/register', { method: 'POST', body: JSON.stringify({ id: 'abcd-efgh-jkmn', url, secret, key: 'k'.repeat(32) }) })
assert.equal((await reg('s'.repeat(43))).status, 200)
assert.equal((await reg('x'.repeat(43))).status, 403, 'another secret cannot take the id')
assert.equal((await reg('s'.repeat(43), 'https://127.0.0.1')).status, 400)
const r = await call('/b/abcd-efgh-jkmn/bots?bot=glass', { headers: { authorization: 'Bearer t', 'cf-connecting-ip': '198.51.100.4', 'x-orca-relay-client': 'spoofed' } })
assert.equal(r.status, 200)
assert.equal(seen.url, '/bots?bot=glass')
assert.equal(seen.headers.authorization, 'Bearer t')
assert.equal(seen.headers['x-orca-relay-client'], '198.51.100.4', 'the phone cannot spoof its address')
assert.equal(seen.headers['x-orca-relay-key'], 'k'.repeat(32))
assert.equal((await call('/b/zzzz-zzzz-zzzz/bots')).status, 404)
// Access hook: off by default; on, a 403 when the check says no.
globalThis.fetch = async (u, init) => String(u).startsWith('https://access.test') ? new Response('', { status: 403 }) : realFetch(String(u).replace('https://fake-bridge.trycloudflare.com', `http://127.0.0.1:${port}`), init)
env.ACCESS_CHECK_URL = 'https://access.test/check'
assert.equal((await call('/b/abcd-efgh-jkmn/bots')).status, 403)
// Rate limit: the 21st registration from one IP within a minute is refused.
delete env.ACCESS_CHECK_URL
let last
for (let i = 0; i < 21; i++) last = await call('/register', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.50' }, body: JSON.stringify({ id: 'abcd-efgh-jkmn', url: 'https://fake-bridge.trycloudflare.com', secret: 's'.repeat(43), key: 'k'.repeat(32) }) })
assert.equal(last.status, 429)
// With a binding, its answer decides.
env.LIMIT_FORWARD = { limit: async () => ({ success: false }) }
assert.equal((await call('/b/abcd-efgh-jkmn/bots', { headers: { 'cf-connecting-ip': '203.0.113.51' } })).status, 429)
delete env.LIMIT_FORWARD
// The relay's own requests to a PC carry a mark that nobody can send through it.
await call('/b/abcd-efgh-jkmn/notify/poll', { method: 'GET', headers: { 'x-orca-relay-notify': '1', 'cf-connecting-ip': '203.0.113.52' } })
assert.equal(seen.headers['x-orca-relay-notify'], undefined)
// Glasses notifications (the whole path is tested in bridge/test/notify-relay.test.ts). Unknown: no event, 2xx.
const poll = await call('/even/notify', { method: 'POST', headers: { 'x-evenhub-recipient-id': 'f'.repeat(32) }, body: '{"receivedIds":[]}' })
assert.equal(poll.status, 200)
assert.deepEqual(await poll.json(), { notification: { available: false } })
assert.equal((await call('/even/notify', { method: 'POST', headers: { 'x-evenhub-recipient-id': 'f'.repeat(32) }, body: '{' })).status, 400)
// The Widget's fields: all strings, at most 512 bytes each, whatever the PCs send.
const long = '가'.repeat(400)
const view = { pc: long, counts: { answer: 1, working: 0, done: 'x' }, rows: [{ state: 'answer', title: long, line: long, at: 2 }, { state: 'nope' }, null, { state: 'done', title: 'b', line: '', at: 1 }] }
for (const f of [widgetFields([], 0, 'ko'), widgetFields([], 1, 'en'), widgetFields([view, view], 1, 'ko'), widgetFields([{}], 0, 'xx')]) {
  assert.deepEqual(Object.keys(f), ['head', 'top', 'item1', 'item2', 'item3'])
  for (const v of Object.values(f)) assert.ok(typeof v === 'string' && Buffer.byteLength(v) <= 512)
}
assert.equal(widgetFields([view], 0, 'en').head, 'Ask 1 · Busy 0 · Done 0')

// Apps up to 1.0.1 (and requests without a version) keep the old fields: one row per expanded item, cut in columns.
const ask = { state: 'answer', title: '리서치 봇', line: '보고서 초안을 다 썼어요. 표 3개와 그림 2개를 넣었는데, 결론 부분을 요약형으로 바꿀까요, 아니면 지금처럼 자세하게 둘까요?', at: 3 }
const busy = { state: 'working', title: '블로그 정리', line: '[2/5] 지난 글 42개의 태그를 정리하는 중', at: 2 }
const done = { state: 'done', title: 'Docs cleanup', line: 'Rewrote the install and usage sections and fixed two dead links in the README', at: 1 }
const ko = { pc: '집 PC', counts: { answer: 1, working: 1, done: 1 }, rows: [done, busy, ask] }
for (const v of [undefined, '', '0.8.10', '1.0.1', '1.0.1-beta', 'x']) {
  assert.equal(measuredLayout(v), false, String(v))
  assert.equal(widgetFields([ko], 0, 'ko', v).item1, '● 리서치 봇\n보고서 초안을 다 썼어요. 표 3개와 그림 2개를…')
}
for (const v of ['1.0.2', '1.1.0', '2.0.0', ' 1.0.2 ']) assert.equal(measuredLayout(v), true, v)

// Later apps: measured lines. Every line fits its container (with room to spare), no container has more lines
// than it can show, the expanded view keeps the whole question, and every cut ends in "…" on a whole character.
const lines = (s) => (s ? s.split('\n') : [])
const check = (f) => {
  for (const [view, { width, lines: n }] of Object.entries(WIDGET_LAYOUT)) {
    for (const [name, max] of Object.entries(n)) {
      const ls = lines(f[name])
      if (!(view === 'card' && name === 'head')) assert.ok(ls.length <= max, `${view}.${name}: ${ls.length} lines`)
      for (const l of ls) assert.ok(textPx(l) <= width - 16, `${view}.${name}: ${l}`)
    }
  }
  for (const v of Object.values(f)) {
    assert.ok(typeof v === 'string' && Buffer.byteLength(v) <= 512)
    assert.equal(v, v.normalize('NFC'))
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v), 'no half of a surrogate pair')
  }
  assert.equal(lines(f.head).length, 1)
}
const kf = widgetFields([ko], 0, 'ko', '1.0.2')
check(kf)
assert.equal(kf.head, '확인 1 · 작업 1 · 완료 1')
const expanded = [kf.item1, kf.item2, kf.item3].filter(Boolean).join('\n')
assert.equal(lines(expanded)[0], '● 리서치 봇', 'who needs an answer comes first')
assert.ok(expanded.replace(/\n/g, ' ').includes(ask.line), 'the whole question, nothing cut')
assert.ok(expanded.includes('○ 블로그 정리') && expanded.includes('■ Docs cleanup'))
assert.equal(lines(expanded).length, 8)
// The card: the question first, as much of it as 7 lines hold.
assert.equal(lines(kf.top)[0], '● 리서치 봇')
assert.ok(lines(kf.top).length <= 7)

// Long text: at most 3 rows (the card 2), questions before the rest; the first row gets the lines left over, the others a title and one line; cuts end in "…".
const longRow = (state, title, word, n, at) => ({ state, title, line: Array.from({ length: n }, (_, i) => `${word}${i}`).join(' '), at })
const many = { pc: 'Desk', counts: { answer: 2, working: 2, done: 0 }, rows: [longRow('answer', 'Release bot', 'question', 80, 4), longRow('answer', '번역 봇', '문장을', 80, 3), longRow('working', 'Build', 'step', 80, 2), longRow('working', 'Lint', 'file', 80, 1)] }
for (const lang of ['en', 'ko']) {
  const f = widgetFields([many], 0, lang, '1.0.2')
  check(f)
  const ex = lines([f.item1, f.item2, f.item3].join('\n'))
  assert.deepEqual(ex.filter((l) => /^[●○■] /.test(l)), ['● Release bot', '● 번역 봇'], 'a row that asks nothing gives way to a question')
  assert.equal(ex.length, 8)
  assert.equal(ex.indexOf('● 번역 봇'), 6, 'the first row: title and 5 lines of text')
  // Each row's last line ends in '…' (its text goes on); the lines before it are full lines.
  ex.forEach((l, i) => !/^[●○■] /.test(l) && assert.equal(l.endsWith('…'), i === ex.length - 1 || /^[●○■] /.test(ex[i + 1]), l))
  assert.deepEqual(lines(f.top).filter((l) => /^[●○■] /.test(l)), ['● Release bot', '● 번역 봇'])
  assert.equal(lines(f.top).indexOf('● 번역 봇'), 5, 'the card: the first row has 4 lines of text')
}
// Two questions and a busy row: the busy row gives way so that both questions are whole; with room, all three show.
const q = (title, line, at) => ({ state: 'answer', title, line, at })
const two = { counts: {}, rows: [q('번역 봇', '3장까지 번역했어요. 용어집에 없는 단어 "landing zone"을 "착륙 지점"과 "도착 구역" 중 어느 쪽으로 옮길까요? 앞으로 같은 단어가 12번 더 나와요.', 4), q('가계부 정리', '카드 명세서 두 장에서 같은 결제가 겹쳐 보여요(5월 3일, 12,000원). 한 번만 남길까요?', 3), { state: 'working', title: '사진 정리', line: '[2/4] 중복 사진 찾는 중', at: 2 }] }
const tf = widgetFields([two], 0, 'ko', '1.0.2')
check(tf)
const tex = [tf.item1, tf.item2, tf.item3].join(' ').replace(/\n/g, ' ')
assert.ok(tex.includes(two.rows[0].line) && tex.includes(two.rows[1].line) && !tex.includes('사진 정리'), tex)
two.rows[0].line = '용어를 어느 쪽으로 옮길까요?'
assert.ok(widgetFields([two], 0, 'ko', '1.0.2').item2.includes('○ 사진 정리'))
// One word longer than a line (a path, Hangul without spaces) is broken between characters.
const blob = { pc: '', counts: { answer: 1 }, rows: [{ state: 'answer', title: '가'.repeat(60), line: '나'.repeat(300) + ' ' + 'C:/Users/someone/projects/' + 'x'.repeat(200), at: 1 }] }
const bf = widgetFields([blob], 0, 'ko', '1.0.2')
check(bf)
assert.ok(lines(bf.item1)[0].endsWith('…') && lines(bf.item1)[1].startsWith('나'))
assert.ok(lines(bf.item3).at(-1).endsWith('…'))
// Decomposed Hangul (as macOS file names have it) is joined first, so a cut never splits a syllable.
const nfd = widgetFields([{ counts: {}, rows: [{ state: 'working', title: '정리'.normalize('NFD'), line: '한글 '.repeat(200).normalize('NFD'), at: 1 }] }], 0, 'ko', '1.0.2')
check(nfd)
assert.ok(nfd.item1.startsWith('○ 정리\n한글 한글'))
// Narrow characters cannot push a container past 512 bytes.
check(widgetFields([{ counts: {}, rows: [{ state: 'done', title: 'i', line: 'il1.'.repeat(400), at: 1 }] }], 0, 'en', '1.0.2'))
// Emoji and other astral characters stay whole.
check(widgetFields([{ counts: {}, rows: [{ state: 'done', title: '😀'.repeat(40), line: '🎉 '.repeat(200), at: 1 }] }], 0, 'en', '1.0.2'))
// The empty and quiet states, and PCs that are off.
for (const [views, off] of [[[], 0], [[], 2], [[{ pc: 'A', counts: {}, rows: [] }], 1]]) {
  for (const lang of ['ko', 'en']) {
    const f = widgetFields(views, off, lang, '1.0.2')
    check(f)
    assert.deepEqual(Object.keys(f), ['head', 'top', 'item1', 'item2', 'item3'])
    assert.ok(f.head && f.top && f.item1)
  }
}
// And the Worker reads the version from the Even app's header.
const asked = async (version) => (await call('/even/widget?lang=en', { headers: version ? { 'x-evenhub-plugin-version': version } : {} })).json()
assert.equal((await asked('1.0.1')).top, 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).top, 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).item1, 'to connect this widget to your PC')
bridge.close()
console.log('relay ok')
