// node relay/test.mjs : the Worker against an in-memory KV and a fake bridge (no Cloudflare needed).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import worker, { allowedTarget, layoutFor, LAYOUT_102, measuredLayout, textPx, widgetFields, WIDGET_LAYOUT } from './worker.js'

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

// Later apps: the board in measured lines. Every line fits its container (with room to spare), no container has
// more lines than it can show, the head is one line of the card, and every cut ends in "…" on a whole character.
assert.equal(layoutFor('1.0.1'), null)
assert.equal(layoutFor('1.0.2'), LAYOUT_102)
for (const v of ['1.0.3', '1.1.0', '2.0.0']) assert.equal(layoutFor(v), WIDGET_LAYOUT, v)
const lines = (s) => (s ? s.split('\n') : [])
const ex = (f) => lines([f.item1, f.item2, f.item3].filter(Boolean).join('\n'))
const check = (f, layout = WIDGET_LAYOUT) => {
  for (const [view, { width, lines: n }] of Object.entries(layout)) {
    for (const [name, max] of Object.entries(n)) {
      const ls = lines(f[name])
      assert.ok(ls.length <= max, `${view}.${name}: ${ls.length} lines`)
      for (const l of ls) assert.ok(textPx(l) <= width - 16, `${view}.${name}: ${l}`)
    }
  }
  for (const v of Object.values(f)) {
    assert.ok(typeof v === 'string' && Buffer.byteLength(v) <= 512)
    assert.equal(v, v.normalize('NFC'))
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v), 'no half of a surrogate pair')
  }
  // The head is one line that fits the card: neither view wraps it.
  assert.equal(lines(f.head).length, 1)
  assert.ok(textPx(f.head) <= layout.card.width - 16, f.head)
}
const both = (views, off, lang) => [[widgetFields(views, off, lang, '1.0.2'), LAYOUT_102], [widgetFields(views, off, lang, '1.0.3'), WIDGET_LAYOUT]]
const MARKED = /^[●○■] /
const CW = WIDGET_LAYOUT.card.width - 16
const EW = WIDGET_LAYOUT.expanded.width - 16

// The card: one line per work, questions first, then working, then finished; the time at the right edge.
const T0 = Date.UTC(2030, 0, 1, 9, 0) // the PC's clock, far from the relay's: the times come from the view's `now`
const at = (min) => T0 - min * 60_000
const board = { pc: '집 PC', now: T0, counts: { answer: 1, working: 2, done: 2 }, rows: [
  { state: 'done', title: '백업 점검', line: '백업 3개 모두 정상이에요. 가장 오래된 백업은 지난주 금요일 것이에요.', at: at(3) },
  { state: 'working', title: 'Search index rebuild', line: 'Rebuilt the search index for 3 of 5 collections. The remaining two are larger, so the last step will take about twenty more minutes before the tests run again.', at: at(1), since: at(47) },
  ask,
  { state: 'working', title: '블로그 정리', line: '[2/5] 지난 글 42개의 태그를 정리하는 중', at: at(2) },
  { state: 'done', title: 'Docs cleanup', line: 'Rewrote the install and usage sections and fixed two dead links.', at: at(130) },
] }
board.rows[2] = { ...ask, at: at(5) }
for (const [f, layout] of both([board], 0, 'ko')) {
  check(f, layout)
  assert.equal(f.head, '확인 1 · 작업 2 · 완료 2')
  const top = lines(f.top)
  assert.equal(top.length, 5, 'a line per work, nothing wraps')
  assert.deepEqual(top.map((l) => l.replace(/ {2,}.*$/, '')), ['● 리서치 봇', '○ Search index rebuild', '○ 블로그 정리', '■ 백업 점검', '■ Docs cleanup'])
  assert.deepEqual(top.map((l) => /\S+(?: 전)?$/.exec(l)[0]), ['5분 전', '47분', '정리', '3분 전', '2시간 전'], 'asked / finished: how long ago; working: for how long (when the PC knows)')
  // Right-aligned: every line with a time ends within one space of the edge.
  for (const l of top.filter((l) => / {2,}/.test(l))) assert.ok(CW - textPx(l) < 5, `${CW - textPx(l)} px short: ${l}`)
}
const en = widgetFields([board], 0, 'en', '1.0.3')
assert.equal(en.head, 'Ask 1 · Busy 2 · Done 2')
assert.deepEqual(lines(en.top).map((l) => / {2,}(.*)$/.exec(l)?.[1] ?? ''), ['5m ago', '47m', '', '3m ago', '2h ago'])
// Without the PC's `now` (a bridge from before the board) the relay's clock counts; a PC clock a little ahead is "now".
assert.ok(widgetFields([{ counts: {}, rows: [{ state: 'done', title: 'a', line: '', at: Date.now() + 60_000 }] }], 0, 'en', '1.0.3').top.endsWith(' now'))
assert.ok(widgetFields([{ counts: {}, rows: [{ state: 'done', title: 'a', line: '', at: Date.now() - 3 * 86400_000 }] }], 0, 'ko', '1.0.3').top.endsWith(' 3일 전'))
// A name too long for its line is cut with "…" before the time; a short one is whole.
const longName = { counts: { working: 2 }, now: T0, rows: [{ state: 'working', title: 'Rebuild the search index for every collection in the archive', line: '', at: at(0), since: at(12) }, { state: 'working', title: '짧은 이름', line: '', at: at(0), since: at(3) }] }
const ln = lines(widgetFields([longName], 0, 'ko', '1.0.3').top)
assert.match(ln[0], /^○ Rebuild the search…? *… {2,}12분$|^○ Rebuild[^…]*… {2,}12분$/)
assert.match(ln[1], /^○ 짧은 이름 {2,}3분$/)

// The expanded view: the same order; the question whole, first; the works' latest words indented under their names.
for (const [f, layout] of both([board], 0, 'ko')) {
  const e = ex(f)
  assert.equal(e.length, 8)
  assert.deepEqual(e.filter((l) => MARKED.test(l)).map((l) => l.replace(/ {2,}.*$/, '')), ['● 리서치 봇', '○ Search index rebuild', '○ 블로그 정리', '■ 백업 점검', '■ Docs cleanup'])
  assert.equal(e.filter((l) => !MARKED.test(l)).map((l) => l.trim()).join(' ').slice(0, ask.line.length), ask.line, 'the whole question')
  for (const l of e.filter((l) => !MARKED.test(l))) assert.ok(l.startsWith('     ') && !l.startsWith('      '), 'under the name')
  for (const l of e.filter((l) => MARKED.test(l) && / {2,}/.test(l))) assert.ok(EW - textPx(l) < 5, l)
}
// Without the question there is room for words under every work, and a text that does not fit ends where a
// sentence ends (no "…" in the middle of it), or else where a clause ends, with "…".
const calm = { ...board, counts: { working: 2, done: 2 }, rows: board.rows.filter((r) => r.state !== 'answer') }
for (const [f] of both([calm], 0, 'ko')) {
  const e = ex(f)
  assert.deepEqual(e, [
    e[0], '     Rebuilt the search index for 3 of 5 collections.',
    e[2], '     [2/5] 지난 글 42개의 태그를 정리하는 중',
    e[4], '     백업 3개 모두 정상이에요.',
    e[6], '     Rewrote the install and usage sections and fixed…',
  ])
  // Alone on the board, a work shows all of its words.
  assert.equal(ex(widgetFields([{ ...calm, rows: calm.rows.filter((r) => r.since), counts: { working: 1 } }], 0, 'en', '1.0.3')).slice(1).join(' ').replace(/ +/g, ' ').trim(), board.rows[1].line)
}
// A question too long for the lines it can have shows its question first.
const wordy = { counts: { answer: 1, working: 6 }, rows: [{ state: 'answer', title: 'Release bot', line: 'Version 2.3.0 is tagged and signed, and the build server has made the packages for all three platforms from that tag. The changelog lists 26 changes, 18 of them features and 8 fixes, and the docs site has a draft page for each of them that still needs a final read. The package builds on all three platforms. Push the tag and publish the package now, or wait until the docs site is updated as well?', at: 9 },
  ...Array.from({ length: 6 }, (_, i) => ({ state: 'working', title: `Job ${i}`, line: `Step ${i} of 9.`, at: i }))] }
const we = ex(widgetFields([wordy], 0, 'en', '1.0.3'))
assert.equal(we[0].replace(/ {2,}.*$/, ''), '● Release bot')
assert.ok(we.join(' ').replace(/ +/g, ' ').includes('Push the tag and publish the package now, or wait until the docs site is updated as well?'), 'the question whole')
assert.ok(!we.join(' ').includes('Version 2.3.0'), 'what comes before it gives way')
assert.ok(we.filter((l) => MARKED.test(l)).length > 2, 'and other works still show')
// Two long questions and a busy row.
const q = (title, line, at) => ({ state: 'answer', title, line, at })
const two = { counts: { answer: 2, working: 1 }, rows: [q('번역 봇', '3장까지 번역했어요. 용어집에 없는 단어 "landing zone"을 "착륙 지점"과 "도착 구역" 중 어느 쪽으로 옮길까요? 앞으로 같은 단어가 12번 더 나와요.', 4), q('가계부 정리', '카드 명세서 두 장에서 같은 결제가 겹쳐 보여요(5월 3일, 12,000원). 한 번만 남길까요?', 3), { state: 'working', title: '사진 정리', line: '[2/4] 중복 사진 찾는 중', at: 2 }] }
const tf = widgetFields([two], 0, 'ko', '1.0.3')
check(tf)
assert.deepEqual(ex(tf).filter((l) => MARKED.test(l)).map((l) => l.replace(/ {2,}.*$/, '')), ['● 번역 봇', '● 가계부 정리', '○ 사진 정리'])
for (const r of two.rows.slice(0, 2)) assert.ok(ex(tf).join(' ').replace(/ +/g, ' ').includes(r.line), 'both questions whole')
// A question that cannot be whole keeps its question and what comes before it, and leaves out what follows.
const asked2 = two.rows[1].line
two.rows[1].line += ' 다른 카드에도 같은 날 결제가 있어요.'
const tg = ex(widgetFields([two], 0, 'ko', '1.0.3'))
assert.ok(tg.join(' ').replace(/ +/g, ' ').includes(two.rows[0].line) && tg.join(' ').replace(/ +/g, ' ').includes(asked2), tg.join('\n'))
assert.ok(!tg.join(' ').includes('다른 카드'))

// More works than lines: the last line says how many, and of which kind; the card's head counts them all.
const nine = { pc: 'Desk', now: T0, counts: { answer: 1, working: 3, done: 5 }, rows: [
  { state: 'answer', title: 'Translation bot', line: 'Should "landing zone" stay in English?', at: at(5) },
  ...['Photo sorting', 'Test cleanup', '릴리스 노트'].map((title, i) => ({ state: 'working', title, line: `Step ${i + 2} of 4 is running.`, at: at(i), since: at(10 + i) })),
  ...['Backup check', 'Docs cleanup', 'Blog tags', 'Dependency review', 'Log cleanup'].map((title, i) => ({ state: 'done', title, line: 'Finished.', at: at(20 + i) })),
] }
for (const [lang, more102, more] of [['en', '+3 more (3 done)', '+2 more (2 done)'], ['ko', '외 3건 (완료 3)', '외 2건 (완료 2)']]) {
  const [[f102], [f]] = both([nine], 0, lang)
  check(f102, LAYOUT_102)
  check(f)
  assert.equal(lines(f102.top).length, 7)
  assert.equal(lines(f102.top).at(-1), more102)
  assert.equal(lines(f.top).length, 8)
  assert.equal(lines(f.top).at(-1), more)
  assert.ok(MARKED.test(ex(f).at(-2)) || ex(f).at(-2).startsWith('     '))
  assert.match(ex(f).at(-1), lang === 'en' ? /^\+\d more \((\d busy, )?5 done\)$/ : /^외 \d건 \((작업 \d, )?완료 5\)$/)
}
// A bridge from before the board sends at most 4 rows, no `now`, no `since`: the counts still name every work.
const old = { pc: 'Desk', counts: nine.counts, rows: nine.rows.slice(0, 4).map(({ since, ...r }) => ({ ...r, at: Date.now() - 60_000 })) }
const of = widgetFields([old], 0, 'en', '1.0.3')
check(of)
assert.deepEqual(lines(of.top).map((l) => l.replace(/ {2,}.*$/, '')), ['● Translation bot', '○ Photo sorting', '○ Test cleanup', '○ 릴리스 노트', '+5 more (5 done)'])
assert.ok(lines(of.top)[1].endsWith('Photo sorting'), 'a working row without its start shows no time')
assert.equal(ex(of).at(-1), '+5 more (5 done)')

// Several PCs: the expanded view names the PC of each work, the card does not; one bot is not named, two are.
const pcA = { pc: 'Desk', now: T0, counts: { working: 1 }, rows: [{ state: 'working', title: 'Photo sorting', line: 'Step 2 of 4.', at: at(0), since: at(8), bot: 'Tidy bot' }] }
const pcB = { pc: 'Laptop', now: T0, counts: { working: 1, done: 1 }, rows: [{ state: 'working', title: 'Budget sheet', line: 'Matching statements.', at: at(0), since: at(3), bot: 'Tidy bot' }, { state: 'done', title: 'Tidy bot', line: 'Done.', at: at(4), bot: 'Tidy bot' }] }
const mp = widgetFields([pcA, pcB], 1, 'en', '1.0.3')
check(mp)
assert.equal(mp.head, 'Ask 0 · Busy 2 · Done 1 · 1 PC off')
assert.ok(ex(mp).some((l) => /^○ Photo sorting {2,}Desk · 8m$/.test(l)), ex(mp).join('\n'))
assert.ok(lines(mp.top).every((l) => !l.includes('Desk') && !l.includes('Laptop')))
pcB.rows[0].bot = 'Release bot'
assert.ok(ex(widgetFields([pcA, pcB], 0, 'en', '1.0.3')).some((l) => /^○ Budget sheet {2,}Laptop · Release bot · 3m$/.test(l)))
// A row from another PC that this PC lists (its own `pc`) is named even when only one PC answers.
assert.ok(ex(widgetFields([{ ...pcA, rows: [{ ...pcA.rows[0], pc: 'Laptop' }] }], 0, 'en', '1.0.3'))[0].endsWith('Laptop · 8m'))
// When the head with the PCs that are off is wider than the card, the counts stay and the PCs go to the last line.
const big = { now: T0, counts: { answer: 12, working: 14, done: 31 }, rows: nine.rows }
for (const [f, layout] of both([big], 2, 'ko')) {
  check(f, layout)
  assert.equal(f.head, '확인 12 · 작업 14 · 완료 31')
  assert.equal(lines(f.top).at(-1), 'PC 2대 꺼짐')
  assert.equal(ex(f).at(-1), 'PC 2대 꺼짐')
  assert.match(lines(f.top).at(-2), /^외 \d+건/)
}

// Long text and odd characters: every line still fits, every field stays under 512 bytes.
const longRow = (state, title, word, n, at) => ({ state, title, line: Array.from({ length: n }, (_, i) => `${word}${i}`).join(' '), at })
const many = { pc: 'Desk', counts: { answer: 2, working: 2, done: 0 }, rows: [longRow('answer', 'Release bot', 'question', 80, 4), longRow('answer', '번역 봇', '문장을', 80, 3), longRow('working', 'Build', 'step', 80, 2), longRow('working', 'Lint', 'file', 80, 1)] }
for (const lang of ['en', 'ko']) for (const [f, layout] of both([many], 0, lang)) {
  check(f, layout)
  assert.deepEqual(lines(f.top).slice(0, 4).map((l) => l.replace(/ {2,}.*$/, '')), ['● Release bot', '● 번역 봇', '○ Build', '○ Lint'])
  // No sentence ends: the cut is on a character, with "…".
  assert.ok(ex(f).filter((l) => !MARKED.test(l)).some((l) => l.endsWith('…')))
}
// One word longer than a line (a path, Hangul without spaces) is broken between characters.
const blob = { pc: '', counts: { answer: 1 }, rows: [{ state: 'answer', title: '가'.repeat(60), line: '나'.repeat(300) + ' ' + 'C:/Users/someone/projects/' + 'x'.repeat(200), at: 1 }] }
for (const [f, layout] of both([blob], 0, 'ko')) {
  check(f, layout)
  assert.match(lines(f.top)[0], /^● 가+… {2,}\d+일 전$/)
  assert.match(ex(f)[0], /^● 가+… {2,}\d+일 전$/)
  assert.ok(ex(f)[1].startsWith('     나'))
  assert.ok(ex(f).at(-1).endsWith('…'))
}
// Decomposed Hangul (as macOS file names have it) is joined first, so a cut never splits a syllable.
const nfd = widgetFields([{ counts: {}, rows: [{ state: 'working', title: '정리'.normalize('NFD'), line: '한글 '.repeat(200).normalize('NFD'), at: 1 }] }], 0, 'ko', '1.0.3')
check(nfd)
assert.ok(nfd.item1.startsWith('○ 정리\n     한글 한글'))
// Narrow characters and many short names cannot push a container past 512 bytes (the spaces before the times go first).
const narrow = { counts: { done: 12 }, now: T0, rows: Array.from({ length: 12 }, (_, i) => ({ state: 'done', title: i % 2 ? '.' : 'i'.repeat(100), line: 'il1.'.repeat(400), at: at(i) })) }
for (const lang of ['en', 'ko']) for (const [f, layout] of both([narrow], 0, lang)) {
  check(f, layout)
  assert.match(lines(f.top).at(-1), /^\+\d+ more|^외 \d+건/)
}
// Emoji and other astral characters stay whole.
for (const [f, layout] of both([{ counts: {}, rows: [{ state: 'done', title: '😀'.repeat(40), line: '🎉 '.repeat(200), at: 1 }] }], 0, 'en')) check(f, layout)
// The empty and quiet states, and PCs that are off.
for (const [views, off] of [[[], 0], [[], 2], [[{ pc: 'A', counts: {}, rows: [] }], 1]]) {
  for (const lang of ['ko', 'en']) {
    for (const [f, layout] of both(views, off, lang)) {
      check(f, layout)
      assert.deepEqual(Object.keys(f), ['head', 'top', 'item1', 'item2', 'item3'])
      assert.ok(f.head && f.top && f.item1)
    }
  }
}
assert.equal(widgetFields([{ pc: 'A', counts: {}, rows: [] }], 1, 'ko', '1.0.3').top, '지금은 조용해요')

// And the Worker reads the version from the Even app's header.
const asked = async (version) => (await call('/even/widget?lang=en', { headers: version ? { 'x-evenhub-plugin-version': version } : {} })).json()
assert.equal((await asked('1.0.1')).top, 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).top, 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).item1, 'to connect this widget to your PC')
bridge.close()
console.log('relay ok')
