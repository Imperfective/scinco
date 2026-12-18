// node relay/test.mjs : the Worker against an in-memory KV and a fake bridge (no Cloudflare needed).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import worker, { allowedTarget, layoutFor, LAYOUT_102, LAYOUT_103, LIMIT_LOW, MARK_PX, measuredLayout, textPx, widgetFields, WIDGET_LAYOUT } from './worker.js'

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
// Nothing is lined up with spaces: 1.0.2 and 1.0.3 have the time after the name, later apps a column for it.
assert.equal(layoutFor('1.0.1'), null)
assert.equal(layoutFor('1.0.2'), LAYOUT_102)
assert.equal(layoutFor('1.0.3'), LAYOUT_103)
for (const v of ['1.0.4', '1.1.0', '2.0.0']) assert.equal(layoutFor(v), WIDGET_LAYOUT, v)
assert.equal(textPx(' '), 8, 'a space counts wider than pretext measures it: the glasses may draw it so')
const LAYOUTS = [['1.0.2', LAYOUT_102], ['1.0.3', LAYOUT_103], ['1.0.4', WIDGET_LAYOUT]]
const VIEWS = { card: { list: ['top'], mark: 'cmark', time: 'ctime' }, expanded: { list: ['item1', 'item2', 'item3'], mark: 'emark', time: 'etime' } }
const lines = (s) => (s ? s.split('\n') : [])
const linesOf = (layout, view) => VIEWS[view].list.reduce((n, k) => n + layout[view][k].lines, 0)
/** One view's board as [mark, text, time] per line, whichever the layout. */
const rowsOf = (f, layout, view) => {
  const v = VIEWS[view]
  const list = v.list.flatMap((k) => lines(f[k]))
  if (!layout.columns) {
    return list.map((l) => {
      const m = /^([●○■]) (.*?)(?: · ((?:\d+[^ ·]*|now|방금)(?: 전| ago)?))?$/.exec(l)
      return m ? [m[1], m[2], m[3] ?? ''] : ['', l, '']
    })
  }
  const [marks, times] = [lines(f[v.mark]), lines(f[v.time])]
  return list.map((l, i) => [marks[i] ?? '', l, times[i] ?? ''])
}
const titles = (f, layout, view) => rowsOf(f, layout, view).filter(([m]) => m).map(([m, text]) => `${m} ${text}`)
const words = (f, layout, view) => rowsOf(f, layout, view).filter(([m]) => !m).map(([, text]) => text)
const ex = (f, layout) => rowsOf(f, layout, 'expanded').map(([m, text, time]) => [m && `${m} `, text, time && ` · ${time}`].join(''))
const check = (f, layout) => {
  const names = [...new Set(['card', 'expanded'].flatMap((view) => Object.keys(layout[view])))]
  assert.deepEqual(Object.keys(f), names, 'exactly the fields of the layout')
  for (const view of ['card', 'expanded']) {
    for (const [name, { width, lines: max }] of Object.entries(layout[view])) {
      const ls = lines(f[name])
      assert.ok(ls.length <= max, `${view}.${name}: ${ls.length} lines`)
      if (name === VIEWS[view].mark) for (const l of ls) assert.ok(/^[●○■]?$/.test(l) && MARK_PX <= width - 8, `${view}.${name}: ${l}`)
      else for (const l of ls) assert.ok(textPx(l) <= width - 16, `${view}.${name}: ${l}`)
      // No run of spaces anywhere but the two that indent a row's words (1.0.2, 1.0.3).
      for (const l of ls) assert.ok(!/\S {2}/.test(l) && !/^ {3}/.test(l), `${view}.${name}: spaces: "${l}"`)
    }
    if (layout.columns) {
      // A mark and a time on exactly the lines that name a work: the columns stay with their rows.
      const v = VIEWS[view]
      const list = v.list.flatMap((k) => lines(f[k]))
      const [marks, times] = [lines(f[v.mark]), lines(f[v.time])]
      assert.ok(marks.length <= list.length && times.length <= list.length)
      list.forEach((_, i) => assert.equal(!!marks[i], !!times[i], `${view} line ${i}: ${list[i]}`))
      assert.ok(!f[v.time] || times[0], 'the time column never starts with an empty line')
    }
  }
  for (const v of Object.values(f)) {
    assert.ok(typeof v === 'string' && Buffer.byteLength(v) <= 512)
    assert.equal(v, v.normalize('NFC'))
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(v), 'no half of a surrogate pair')
  }
  assert.equal(lines(f.head).length, 1)
  assert.ok(textPx(f.head) <= layout.card.head.width - 16, f.head)
}
const all = (views, off, lang) => LAYOUTS.map(([version, layout]) => [widgetFields(views, off, lang, version), layout, version])
const MARKED = /^[●○■] /

// The card: one line per work, questions first, then working, then finished; and how long.
const T0 = Date.UTC(2030, 0, 1, 9, 0) // the PC's clock, far from the relay's: the times come from the view's `now`
const at = (min) => T0 - min * 60_000
const board = { pc: '집 PC', now: T0, counts: { answer: 1, working: 2, done: 2 }, rows: [
  { state: 'done', title: '백업 점검', line: '백업 3개 모두 정상이에요. 가장 오래된 백업은 지난주 금요일 것이에요.', at: at(3) },
  { state: 'working', title: 'Index rebuild', line: 'Rebuilt the search index for 3 of 5 collections. The remaining two are larger, so the last step will take about twenty more minutes before the tests run again.', at: at(1), since: at(47) },
  { ...ask, at: at(5) },
  { state: 'working', title: '블로그 정리', line: '[2/5] 지난 글 42개의 태그를 정리하는 중', at: at(2) },
  { state: 'done', title: 'Docs cleanup', line: 'Rewrote the install and usage sections and fixed two dead links.', at: at(130) },
] }
for (const [f, layout, version] of all([board], 0, 'ko')) {
  check(f, layout)
  assert.equal(f.head, '확인 1 · 작업 2 · 완료 2')
  const card = rowsOf(f, layout, 'card')
  assert.deepEqual(card.map(([m, text]) => `${m} ${text}`), ['● 리서치 봇', '○ Index rebuild', '○ 블로그 정리', '■ 백업 점검', '■ Docs cleanup'], version)
  // Asked / finished: how long ago; working: for how long, when the PC knows (in a column "-" when it does not).
  assert.deepEqual(card.map(([, , time]) => time), ['5분 전', '47분', layout.columns ? '-' : '', '3분 전', '2시간 전'], version)
}
// 1.0.2 and 1.0.3: the time right after the name.
assert.deepEqual(lines(widgetFields([board], 0, 'ko', '1.0.3').top), ['● 리서치 봇 · 5분 전', '○ Index rebuild · 47분', '○ 블로그 정리', '■ 백업 점검 · 3분 전', '■ Docs cleanup · 2시간 전'])
assert.deepEqual(lines(widgetFields([board], 0, 'en', '1.0.2').top), ['● 리서치 봇 · 5m ago', '○ Index rebuild · 47m', '○ 블로그 정리', '■ 백업 점검 · 3m ago', '■ Docs cleanup · 2h ago'])
// Later apps: three columns, line for line.
const cols = widgetFields([board], 0, 'en', '1.0.4')
assert.deepEqual([cols.cmark, cols.top, cols.ctime], ['●\n○\n○\n■\n■', '리서치 봇\nIndex rebuild\n블로그 정리\n백업 점검\nDocs cleanup', '5m ago\n47m\n-\n3m ago\n2h ago'])
// Without the PC's `now` (a bridge from before the board) the relay's clock counts; a PC clock a little ahead is "now".
assert.ok(widgetFields([{ counts: {}, rows: [{ state: 'done', title: 'a', line: '', at: Date.now() + 60_000 }] }], 0, 'en', '1.0.3').top.endsWith(' · now'))
assert.equal(widgetFields([{ counts: {}, rows: [{ state: 'done', title: 'a', line: '', at: Date.now() - 3 * 86400_000 }] }], 0, 'ko', '1.0.4').ctime, '3일 전')
// A time too wide for the column drops its "전" / "ago"; after the name it stays whole.
const late = { counts: {}, now: T0, rows: [{ state: 'answer', title: '오래된 질문', line: '계속할까요?', at: at(23 * 60) }] }
assert.equal(widgetFields([late], 0, 'ko', '1.0.4').ctime, '23시간')
assert.equal(widgetFields([late], 0, 'en', '1.0.4').ctime, '23h ago')
assert.equal(widgetFields([late], 0, 'ko', '1.0.3').top, '● 오래된 질문 · 23시간 전')
// A name too long for its room is cut with "…" so that the time always fits; a short one is whole.
const longName = { counts: { working: 2 }, now: T0, rows: [{ state: 'working', title: 'Rebuild the search index for every collection in the archive', line: '', at: at(0), since: at(12) }, { state: 'working', title: '짧은 이름', line: '', at: at(0), since: at(3) }] }
for (const [f, layout] of all([longName], 0, 'ko')) {
  check(f, layout)
  const card = rowsOf(f, layout, 'card')
  assert.match(card[0][1], /^Rebuild the .*…$/)
  assert.deepEqual([card[0][2], card[1][1], card[1][2]], ['12분', '짧은 이름', '3분'])
}

// The expanded view: the same order; the question whole, first; the works' latest words under their names.
for (const [f, layout, version] of all([board], 0, 'ko')) {
  const e = rowsOf(f, layout, 'expanded')
  assert.equal(e.length, 8, version)
  assert.deepEqual(titles(f, layout, 'expanded'), ['● 리서치 봇', '○ Index rebuild', '○ 블로그 정리', '■ 백업 점검', '■ Docs cleanup'])
  assert.equal(words(f, layout, 'expanded').map((l) => l.trim()).join(' ').slice(0, ask.line.length), ask.line, 'the whole question')
  // 1.0.2 and 1.0.3 indent the words by two spaces; with columns the words start where the names do.
  for (const l of words(f, layout, 'expanded')) assert.ok(layout.columns ? !l.startsWith(' ') : /^ {2}\S/.test(l), l)
}
// Without the question there is room for words under every work, and a text that does not fit ends where a
// sentence ends (no "…" in the middle of it), or else between words with "…".
const calm = { ...board, counts: { working: 2, done: 2 }, rows: board.rows.filter((r) => r.state !== 'answer') }
assert.deepEqual(words(widgetFields([calm], 0, 'ko', '1.0.3'), LAYOUT_103, 'expanded'), [
  '  Rebuilt the search index for 3 of 5 collections.',
  '  [2/5] 지난 글 42개의 태그를 정리하는 중',
  '  백업 3개 모두 정상이에요.',
  '  Rewrote the install and usage sections and fixed…',
])
assert.deepEqual(words(widgetFields([calm], 0, 'ko', '1.0.4'), WIDGET_LAYOUT, 'expanded'), [
  'Rebuilt the search index for 3 of 5…',
  '[2/5] 지난 글 42개의 태그를 정리하는 중',
  '백업 3개 모두 정상이에요.',
  'Rewrote the install and usage sections…',
])
// Alone on the board, a work shows all of its words.
for (const [f, layout] of all([{ ...calm, rows: calm.rows.filter((r) => r.since), counts: { working: 1 } }], 0, 'en')) {
  assert.equal(words(f, layout, 'expanded').map((l) => l.trim()).join(' '), board.rows[1].line)
}
// A question too long for the lines it can have shows its question first.
const wordy = { counts: { answer: 1, working: 6 }, rows: [{ state: 'answer', title: 'Release bot', line: 'Version 2.3.0 is tagged and signed, and the build server has made the packages for all three platforms from that tag. The changelog lists 26 changes, 18 of them features and 8 fixes, and the docs site has a draft page for each of them that still needs a final read. The package builds on all three platforms. Push the tag and publish the package now, or wait until the docs site is updated as well?', at: 9 },
  ...Array.from({ length: 6 }, (_, i) => ({ state: 'working', title: `Job ${i}`, line: `Step ${i} of 9.`, at: i }))] }
for (const [f, layout] of all([wordy], 0, 'en')) {
  check(f, layout)
  const w = words(f, layout, 'expanded').map((l) => l.trim()).join(' ')
  assert.equal(titles(f, layout, 'expanded')[0], '● Release bot')
  assert.ok(w.includes('Push the tag and publish the package now, or wait until the docs site is updated as well?'), w)
  assert.ok(!w.includes('Version 2.3.0'), 'what comes before it gives way')
  assert.ok(titles(f, layout, 'expanded').length > 2, 'and other works still show')
}
// Two long questions and a busy row: both questions whole when they fit.
const q = (title, line, at) => ({ state: 'answer', title, line, at })
const two = { counts: { answer: 2, working: 1 }, rows: [q('번역 봇', '3장까지 번역했어요. 용어집에 없는 단어 "landing zone"을 "착륙 지점"과 "도착 구역" 중 어느 쪽으로 옮길까요? 앞으로 같은 단어가 12번 더 나와요.', 4), q('가계부 정리', '카드 명세서 두 장에서 같은 결제가 겹쳐 보여요(5월 3일, 12,000원). 한 번만 남길까요?', 3), { state: 'working', title: '사진 정리', line: '[2/4] 중복 사진 찾는 중', at: 2 }] }
const tf = widgetFields([two], 0, 'ko', '1.0.3')
check(tf, LAYOUT_103)
assert.deepEqual(titles(tf, LAYOUT_103, 'expanded'), ['● 번역 봇', '● 가계부 정리', '○ 사진 정리'])
for (const r of two.rows.slice(0, 2)) assert.ok(words(tf, LAYOUT_103, 'expanded').map((l) => l.trim()).join(' ').includes(r.line), 'both questions whole')
// A question that cannot be whole keeps its question and what comes before it, and leaves out what follows.
two.rows[1].line += ' 다른 카드에도 같은 날 결제가 있어요.'
for (const [f, layout] of all([two], 0, 'ko')) {
  check(f, layout)
  const w = words(f, layout, 'expanded').map((l) => l.trim()).join(' ')
  assert.ok(w.includes('한 번만 남길까요?') && !w.includes('다른 카드'), w)
}
// The first one, which fits, is whole; the busy row keeps its line.
for (const [f, layout] of all([two], 0, 'ko')) {
  assert.ok(words(f, layout, 'expanded').map((l) => l.trim()).join(' ').includes(two.rows[0].line))
  assert.deepEqual(titles(f, layout, 'expanded'), ['● 번역 봇', '● 가계부 정리', '○ 사진 정리'])
}

// More works than lines: the last line says how many, and of which kind; the card's head counts them all.
const nine = { pc: 'Desk', now: T0, counts: { answer: 1, working: 3, done: 5 }, rows: [
  { state: 'answer', title: 'Translation bot', line: 'Should "landing zone" stay in English?', at: at(5) },
  ...['Photo sorting', 'Test cleanup', '릴리스 노트'].map((title, i) => ({ state: 'working', title, line: `Step ${i + 2} of 4 is running.`, at: at(i), since: at(10 + i) })),
  ...['Backup check', 'Docs cleanup', 'Blog tags', 'Dependency review', 'Log cleanup'].map((title, i) => ({ state: 'done', title, line: 'Finished.', at: at(20 + i) })),
] }
for (const [lang, more102, more] of [['en', '+3 more (3 done)', '+2 more (2 done)'], ['ko', '외 3건 (완료 3)', '외 2건 (완료 2)']]) {
  for (const [f, layout, version] of all([nine], 0, lang)) {
    check(f, layout)
    const card = rowsOf(f, layout, 'card')
    assert.equal(card.length, version === '1.0.2' ? 7 : 8)
    assert.deepEqual(card.at(-1), ['', version === '1.0.2' ? more102 : more, ''])
    assert.match(rowsOf(f, layout, 'expanded').at(-1)[1], lang === 'en' ? /^\+\d more \((\d busy, )?5 done\)$/ : /^외 \d건 \((작업 \d, )?완료 5\)$/)
  }
}
// A bridge from before the board sends at most 4 rows, no `now`, no `since`: the counts still name every work.
const old = { pc: 'Desk', counts: nine.counts, rows: nine.rows.slice(0, 4).map(({ since, ...r }) => ({ ...r, at: Date.now() - 60_000 })) }
for (const [f, layout] of all([old], 0, 'en')) {
  check(f, layout)
  assert.deepEqual(rowsOf(f, layout, 'card').map(([m, text]) => `${m} ${text}`.trim()), ['● Translation bot', '○ Photo sorting', '○ Test cleanup', '○ 릴리스 노트', '+5 more (5 done)'])
  assert.equal(rowsOf(f, layout, 'card')[1][2], layout.columns ? '-' : '', 'a working row without its start shows no time')
  assert.equal(rowsOf(f, layout, 'expanded').at(-1)[1], '+5 more (5 done)')
}

// Several PCs: the expanded view names the PC of each work after its name, the card does not; one bot is not named, two are.
const pcA = { pc: 'Desk', now: T0, counts: { working: 1 }, rows: [{ state: 'working', title: 'Photo sorting', line: 'Step 2 of 4.', at: at(0), since: at(8), bot: 'Tidy bot' }] }
const pcB = { pc: 'Laptop', now: T0, counts: { working: 1, done: 1 }, rows: [{ state: 'working', title: 'Budget sheet', line: 'Matching statements.', at: at(0), since: at(3), bot: 'Tidy bot' }, { state: 'done', title: 'Tidy bot', line: 'Done.', at: at(4), bot: 'Tidy bot' }] }
for (const [f, layout] of all([pcA, pcB], 1, 'en')) {
  check(f, layout)
  // Counted with wide spaces the head and the PC that is off do not fit one card line: the PC goes last.
  assert.equal(f.head, 'Ask 0 · Busy 2 · Done 1')
  assert.deepEqual(rowsOf(f, layout, 'card').at(-1), ['', '1 PC off', ''])
  assert.ok(rowsOf(f, layout, 'expanded').some(([m, text, time]) => m === '○' && text === 'Photo sorting · Desk' && time === '8m'), ex(f, layout).join('\n'))
  assert.ok(rowsOf(f, layout, 'card').every(([, text]) => !text.includes('Desk') && !text.includes('Laptop')))
}
pcB.rows[0].bot = 'Release bot'
for (const [f, layout] of all([pcA, pcB], 0, 'en')) assert.ok(rowsOf(f, layout, 'expanded').some(([, text, time]) => text === 'Budget sheet · Laptop · Release bot' && time === '3m'), ex(f, layout).join('\n'))
// A row from another PC that this PC lists (its own `pc`) is named even when only one PC answers.
for (const [f, layout] of all([{ ...pcA, rows: [{ ...pcA.rows[0], pc: 'Laptop' }] }], 0, 'en')) assert.equal(rowsOf(f, layout, 'expanded')[0][1], 'Photo sorting · Laptop')
// A long name keeps its room: the PC and the bot give way first.
const crowded = { pc: 'Desk', now: T0, counts: { working: 1 }, rows: [{ state: 'working', title: '아주 긴 작업 이름이 들어가는 자리', line: 'x', at: at(0), since: at(8), bot: '정리 봇', pc: '거실 데스크톱 컴퓨터' }, { state: 'done', title: 'b', line: '', at: at(1), bot: '번역 봇' }] }
const cr = rowsOf(widgetFields([crowded], 0, 'ko', '1.0.4'), WIDGET_LAYOUT, 'expanded')[0][1]
assert.ok(cr.startsWith('아주 긴 작업 이름이') && !cr.includes('정리 봇'), cr)
// When the head with the PCs that are off is wider than the card, the counts stay and the PCs go to the last line.
const big = { now: T0, counts: { answer: 12, working: 14, done: 31 }, rows: nine.rows }
for (const [f, layout] of all([big], 2, 'ko')) {
  check(f, layout)
  assert.equal(f.head, '확인 12 · 작업 14 · 완료 31')
  assert.deepEqual(rowsOf(f, layout, 'card').at(-1), ['', 'PC 2대 꺼짐', ''])
  assert.deepEqual(rowsOf(f, layout, 'expanded').at(-1), ['', 'PC 2대 꺼짐', ''])
  assert.match(rowsOf(f, layout, 'card').at(-2)[1], /^외 \d+건/)
}

// Long text and odd characters: every line still fits, every field stays under 512 bytes.
const longRow = (state, title, word, n, at) => ({ state, title, line: Array.from({ length: n }, (_, i) => `${word}${i}`).join(' '), at })
const many = { pc: 'Desk', counts: { answer: 2, working: 2, done: 0 }, rows: [longRow('answer', 'Release bot', 'question', 80, 4), longRow('answer', '번역 봇', '문장을', 80, 3), longRow('working', 'Build', 'step', 80, 2), longRow('working', 'Lint', 'file', 80, 1)] }
for (const lang of ['en', 'ko']) for (const [f, layout] of all([many], 0, lang)) {
  check(f, layout)
  assert.deepEqual(titles(f, layout, 'card').slice(0, 4), ['● Release bot', '● 번역 봇', '○ Build', '○ Lint'])
  // No sentence ends: the cut is between words, with "…".
  assert.ok(words(f, layout, 'expanded').some((l) => l.endsWith('…')))
}
// One word longer than a line (a path, Hangul without spaces) is broken between characters.
const blob = { pc: '', counts: { answer: 1 }, rows: [{ state: 'answer', title: '가'.repeat(60), line: '나'.repeat(300) + ' ' + 'C:/Users/someone/projects/' + 'x'.repeat(200), at: 1 }] }
for (const [f, layout] of all([blob], 0, 'ko')) {
  check(f, layout)
  assert.match(rowsOf(f, layout, 'card')[0][1], /^가+…$/)
  assert.ok(words(f, layout, 'expanded')[0].trim().startsWith('나'))
  assert.ok(words(f, layout, 'expanded').at(-1).endsWith('…'))
}
// Decomposed Hangul (as macOS file names have it) is joined first, so a cut never splits a syllable.
for (const [f, layout] of all([{ counts: {}, rows: [{ state: 'working', title: '정리'.normalize('NFD'), line: '한글 '.repeat(200).normalize('NFD'), at: 1 }] }], 0, 'ko')) {
  check(f, layout)
  assert.equal(titles(f, layout, 'expanded')[0], '○ 정리')
  assert.ok(words(f, layout, 'expanded')[0].trim().startsWith('한글 한글'))
}
// Narrow characters and many short names cannot push a container past 512 bytes: fewer works, and the "more" line.
const narrow = { counts: { done: 12 }, now: T0, rows: Array.from({ length: 12 }, (_, i) => ({ state: 'done', title: i % 2 ? '.' : 'i'.repeat(100), line: 'il1.'.repeat(400), at: at(i) })) }
for (const lang of ['en', 'ko']) for (const [f, layout] of all([narrow], 0, lang)) {
  check(f, layout)
  assert.match(rowsOf(f, layout, 'card').at(-1)[1], /^\+\d+ more|^외 \d+건/)
}
// Emoji and other astral characters stay whole.
for (const [f, layout] of all([{ counts: {}, rows: [{ state: 'done', title: '😀'.repeat(40), line: '🎉 '.repeat(200), at: 1 }] }], 0, 'en')) check(f, layout)
// The empty and quiet states, and PCs that are off: the text in the list, no marks, no times.
for (const [views, off] of [[[], 0], [[], 2], [[{ pc: 'A', counts: {}, rows: [] }], 1]]) {
  for (const lang of ['ko', 'en']) {
    for (const [f, layout] of all(views, off, lang)) {
      check(f, layout)
      assert.ok(f.head && f.top && f.item1)
      if (layout.columns) assert.deepEqual([f.cmark, f.ctime, f.emark, f.etime], ['', '', '', ''])
    }
  }
}
for (const v of ['1.0.3', '1.0.4']) assert.equal(widgetFields([{ pc: 'A', counts: {}, rows: [] }], 1, 'ko', v).top, '지금은 조용해요\nPC 1대 꺼짐')

// What is left of the AI account (1.0.6): the glasses' words on the board's last line, in every measured layout.
const week = (left, more = {}) => ({ kind: 'weekly', left, minutes: 10080, at: at(5), ...more })
const lastOf = (f, layout, view) => rowsOf(f, layout, view).at(-1)
for (const [lang, text, low] of [['ko', '주간 38% 남음', '! 주간 6% 남음'], ['en', 'week 38% left', '! week 6% left']]) {
  for (const [f, layout, version] of all([{ ...board, limit: week(38) }], 0, lang)) {
    check(f, layout)
    for (const view of ['card', 'expanded']) {
      assert.deepEqual(lastOf(f, layout, view), ['', text, ''], `${version} ${view}`)
      assert.equal(rowsOf(f, layout, view).length, linesOf(layout, view), 'always the last line: the same place every time')
    }
    assert.deepEqual(titles(f, layout, 'card'), titles(widgetFields([board], 0, lang, version), layout, 'card'), 'the board as before')
  }
  for (const [f, layout] of all([{ ...board, limit: week(6) }], 0, lang)) assert.equal(lastOf(f, layout, 'card')[1], low)
}
assert.equal(LIMIT_LOW, 25)
assert.equal(lastOf(widgetFields([{ ...board, limit: week(25) }], 0, 'ko', '1.0.4'), WIDGET_LAYOUT, 'card')[1], '! 주간 25% 남음')
assert.equal(lastOf(widgetFields([{ ...board, limit: week(26) }], 0, 'ko', '1.0.4'), WIDGET_LAYOUT, 'card')[1], '주간 26% 남음')
// The other windows, as the glasses name them.
for (const [limit, text] of [[{ kind: 'session', left: 40, minutes: 300 }, '5시간 40% 남음'], [{ kind: 'monthly', left: 70, minutes: 43200 }, '월간 70% 남음'], [{ kind: 'model', model: 'Fable', left: 0, minutes: 10080 }, '! Fable 주간 0% 남음']]) {
  const f = widgetFields([{ ...board, limit: { ...limit, at: at(1) } }], 0, 'ko', '1.0.4')
  assert.equal(lastOf(f, WIDGET_LAYOUT, 'expanded')[1], text)
  // The card's names column is narrow: a model's own limit drops "주간" there.
  assert.equal(lastOf(f, WIDGET_LAYOUT, 'card')[1], text.replace('Fable 주간', 'Fable'))
}
// It takes a line from the board: the "more" line counts what that leaves out.
for (const [f, layout, version] of all([{ ...nine, limit: week(38) }], 0, 'en')) {
  check(f, layout)
  const card = rowsOf(f, layout, 'card')
  assert.deepEqual(card.at(-1), ['', 'week 38% left', ''])
  const shown = card.filter(([m]) => m).length
  const more = Number(/^\+(\d+) more/.exec(card.at(-2)[1])[1])
  assert.equal(shown + more, 9, `${version}: every work counted`)
}
// Not shown: an older bridge (no limit), a reading older than 30 minutes, a window reset since, anything malformed.
const noLimit = (limit) => all([{ ...board, limit }], 0, 'ko').every(([f]) => !Object.values(f).some((v) => /% 남음|한도/.test(v)))
for (const bad of [undefined, null, week(38, { at: at(31) }), week(38, { resetsAt: at(0) }), week('38'), week(140), week(-1), week(38.5), { ...week(38), kind: 'yearly' },
  { kind: 'model', model: '<b>x</b>', left: 3, minutes: 1, at: at(1) }, { kind: 'model', left: 3, minutes: 1, at: at(1) }, 'week 38%']) assert.ok(noLimit(bad), JSON.stringify(bad))
assert.ok(!noLimit(week(38, { at: at(30) })), '30 minutes is still good')
// Up to 1.0.1 (columns of characters): never.
assert.ok(!Object.values(widgetFields([{ ...board, limit: week(6) }], 0, 'ko', '1.0.1')).some((v) => v.includes('%')))
// Several PCs: the lowest; the expanded view says on which PC when they differ, the card never names one.
const twoPcs = [{ ...pcA, limit: week(38) }, { ...pcB, limit: { kind: 'session', left: 12, minutes: 300, at: at(2) } }]
for (const [f, layout] of all(twoPcs, 0, 'ko')) {
  check(f, layout)
  assert.equal(lastOf(f, layout, 'card')[1], '! 5시간 12% 남음')
  assert.equal(lastOf(f, layout, 'expanded')[1], '! 5시간 12% 남음 · Laptop')
}
for (const [f, layout] of all([{ ...pcA, limit: week(38) }, { ...pcB, limit: week(38) }], 0, 'ko')) assert.equal(lastOf(f, layout, 'expanded')[1], '주간 38% 남음', 'the same everywhere: no PC')
for (const [f, layout] of all([{ ...pcA, limit: week(38) }, pcB], 0, 'ko')) assert.equal(lastOf(f, layout, 'expanded')[1], '주간 38% 남음', 'one PC tells: no PC either')
// With a PC off, both lines: the PC first, the limit last.
for (const [f, layout] of all([{ ...big, limit: week(6) }], 2, 'ko')) {
  check(f, layout)
  assert.deepEqual(rowsOf(f, layout, 'card').slice(-2).map(([, t]) => t), ['PC 2대 꺼짐', '! 주간 6% 남음'])
}
// All quiet: the quiet line on top, the limit last.
for (const [f, layout] of all([{ pc: 'A', now: T0, counts: {}, rows: [], limit: week(38) }], 0, 'ko')) {
  check(f, layout)
  const list = rowsOf(f, layout, 'card')
  assert.deepEqual([list[0][1], list.at(-1)[1], list.length], ['지금은 조용해요', '주간 38% 남음', linesOf(layout, 'card')])
}

// 1.0.7: a hub also tells the PCs it reaches (`limits`, each named). Apps after 1.0.6 fold them in; what an older app
// or a request without a version gets stays exactly what it was.
const NEXT = '1.0.7'
const home = (left, more = {}) => ({ pc: 'Home PC', ...week(left), ...more })
const hubIdle = { ...board, limits: [home(41)] }
for (const view of ['card', 'expanded']) {
  const f = widgetFields([hubIdle], 0, 'ko', NEXT)
  check(f, WIDGET_LAYOUT)
  assert.equal(lastOf(f, WIDGET_LAYOUT, view)[1], '주간 41% 남음', 'the hub idle, a paired PC in use: its number, one PC tells, so no name')
}
{
  // Both in use at different numbers: the lowest, and in the expanded view the PC it is on.
  const f = widgetFields([{ ...board, limit: week(38), limits: [home(12, { kind: 'session', minutes: 300 })] }], 0, 'ko', NEXT)
  check(f, WIDGET_LAYOUT)
  assert.equal(lastOf(f, WIDGET_LAYOUT, 'card')[1], '! 5시간 12% 남음')
  assert.equal(lastOf(f, WIDGET_LAYOUT, 'expanded')[1], '! 5시간 12% 남음 · Home PC')
  const g = widgetFields([{ ...board, limit: week(12), limits: [home(38)] }], 0, 'ko', NEXT)
  assert.equal(lastOf(g, WIDGET_LAYOUT, 'expanded')[1], '! 주간 12% 남음 · 집 PC', 'the hub\'s own is the lowest: the hub named')
}
// Each one checked like a view's own: unnamed, old, reset, malformed ones are left out; at most 8 per view.
for (const bad of [{ ...week(3) }, home(3, { pc: '  ' }), home(3, { at: at(31) }), home(3, { resetsAt: at(0) }), home(300), { ...home(3), kind: 'yearly' }, null, 'x']) {
  assert.equal(lastOf(widgetFields([{ ...board, limit: week(38), limits: [bad] }], 0, 'ko', NEXT), WIDGET_LAYOUT, 'card')[1], '주간 38% 남음', JSON.stringify(bad))
}
assert.equal(lastOf(widgetFields([{ ...board, limits: [...Array(8).fill(home(50)), home(2)] }], 0, 'ko', NEXT), WIDGET_LAYOUT, 'card')[1], '주간 50% 남음', 'the ninth is not read')
assert.ok(!Object.values(widgetFields([{ ...board, limits: 'all' }], 0, 'ko', NEXT)).some((v) => /% 남음/.test(v)))
// Up to 1.0.6 and without a version: `limits` changes nothing at all.
for (const version of [undefined, '', '1.0.1', '1.0.2', '1.0.3', '1.0.4', '1.0.5', '1.0.6', 'x']) {
  for (const views of [[hubIdle], [{ ...board, limit: week(38), limits: [home(12)] }], [{ ...pcA, limits: [home(5)] }, { ...pcB, limit: week(60) }]]) {
    const plain = views.map(({ limits: _l, ...v }) => v)
    for (const lang of ['ko', 'en']) assert.deepEqual(widgetFields(views, 1, lang, version), widgetFields(plain, 1, lang, version), `${version} ${lang}`)
  }
}

// And the Worker reads the version from the Even app's header.
const asked = async (version) => (await call('/even/widget?lang=en', { headers: version ? { 'x-evenhub-plugin-version': version } : {} })).json()
assert.equal((await asked('1.0.1')).top, 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).top.replace(/\n/g, ' '), 'to connect this widget to your PC')
assert.equal((await asked('1.0.2')).item1, 'to connect this widget to your PC')
assert.deepEqual(Object.keys(await asked('1.0.3')), ['head', 'top', 'item1', 'item2', 'item3'])
const cl = await asked('1.0.4')
assert.deepEqual(Object.keys(cl), ['head', 'cmark', 'top', 'ctime', 'emark', 'item1', 'item2', 'item3', 'etime'])
assert.equal(cl.top.replace(/\n/g, ' '), 'to connect this widget to your PC')
bridge.close()
console.log('relay ok')
