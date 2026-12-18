// Glasses notifications, the phone's side (notify.ts), and the Widget files checked against the rules of
// https://hub.evenrealities.com/docs/build/widgets and /docs/build/notifications.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { EN } from '../src/i18n.ts'
import { codeValue, parseCodes, parseKinds, syncCodes, type BindReply } from '../src/notify.ts'
import type { PcLink } from '../src/pcs.ts'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const json = (p: string) => JSON.parse(read(p))
const RELAY = 'https://relay.test'
const link = (id: string, name = id): PcLink => ({ id, name, url: `${RELAY}/b/${id}`, token: 't' })

function sync(links: PcLink[], reply: (id: string, body: any) => BindReply | Error, before = {}, up: (id: string) => boolean = () => true) {
  const asked: Array<[string, any]> = []
  return syncCodes({
    links: () => links, up, relay: RELAY, lang: 'ko', kinds: () => ['answer'],
    bind: async (id, body) => {
      asked.push([id, body])
      const r = reply(id, body)
      if (r instanceof Error) throw r
      return r
    },
  }, before).then((st) => ({ ...st, asked }))
}

test('codes: every PC gives one, told about the others; one that is off keeps its code, a removed one loses it', async () => {
  const st = await sync([link('main', 'Desk'), link('b', 'Laptop'), link('c', 'Home')], (id) => ({ code: `code-${id}`, relay: RELAY + '/', polled: id === 'b' ? 5 : null, bound: id === 'b' }),
    { main: 'old-main', c: 'old-c', gone: 'old-gone' }, (id) => id !== 'c')
  assert.deepEqual(st.codes, { main: 'code-main', b: 'code-b', c: 'old-c' })
  assert.deepEqual([st.note, st.polled, st.bound], ['ok', 5, true])
  assert.deepEqual(st.asked[0], ['main', { code: 'old-main', lang: 'ko', kinds: ['answer'], peers: ['Laptop', 'Home'] }])
  assert.equal(codeValue(st.codes), 'code-b,code-main,old-c')
  assert.equal(codeValue({}), '')
  const unnamed = await sync([link('main', ''), link('b', 'Laptop')], () => ({ code: 'c', relay: RELAY }))
  assert.deepEqual(unnamed.asked[1][1].peers, ['?main'], 'a PC without a known name is still another PC')
})

test('codes: no relay, another relay, an older bridge, a short error', async () => {
  assert.equal((await sync([link('a')], () => ({ code: null, relay: null }))).note, 'norelay')
  const other = await sync([link('a')], () => ({ code: 'x', relay: 'https://other.test' }), { a: 'old' })
  assert.deepEqual([other.note, other.codes], ['norelay', {}], 'the Even app only asks this relay')
  assert.equal((await sync([link('a')], () => new Error('no route POST /notify/bind'))).note, 'old')
  assert.deepEqual((await sync([link('a')], () => new Error('timeout'), { a: 'old' })).codes, { a: 'old' })
  assert.equal((await sync([{ ...link('a'), token: '' }], () => new Error('never'), { a: 'old' })).asked.length, 0, 'cut off: no code')
})

test('saved values', () => {
  assert.deepEqual(parseCodes('{"a":"x","b":3}'), { a: 'x' })
  for (const bad of ['', 'x', 'null', '[]', '3']) assert.deepEqual(parseCodes(bad), {})
  assert.equal(parseKinds('').length, 4)
  assert.deepEqual(parseKinds('done,answer'), ['answer', 'done'])
  assert.deepEqual(parseKinds('none'), [])
})

test('widget files: the declared rules', () => {
  const m = json('../public/widget/manifest.json')
  const layout = json('../public/widget/layout.json')
  const edition = json('../../edition.json')
  assert.equal(m.data.endpoint, `${edition.relayOrigin}/even/widget`)
  assert.equal(m.data.request.url, m.data.endpoint, 'older portal validators')
  assert.equal(m.interval.seconds, m.data.interval)
  assert.equal(m.notify.endpoint, `${edition.relayOrigin}/even/notify`)
  assert.deepEqual(Object.keys(m.notify).sort(), ['endpoint', 'interval'])
  for (const s of [m.data.interval, m.notify.interval]) assert.ok(Number.isInteger(s) && s >= 60)
  // The settings page of the public edition writes these keys (main.ts KEY()).
  assert.equal(m.config.code.source.localStorage, 'pub_notify_code')
  assert.equal(m.config.lang.source.localStorage, 'pub_notify_lang')
  for (const q of Object.values(m.data.request.query as Record<string, { from: string }>)) assert.ok(m.config[q.from.replace('config.', '')])
  for (const [view, w, h] of [['card', 352, 288], ['expanded', 576, 288]] as const) {
    const v = layout[view]
    assert.equal(v.containerTotalNum, v.textObject.length + v.imageObject.length)
    assert.ok(v.textObject.length >= 1 && v.textObject.length <= 8)
    assert.equal(new Set(v.textObject.map((c: any) => c.containerID)).size, v.textObject.length)
    assert.equal(new Set(v.textObject.map((c: any) => c.containerName)).size, v.textObject.length)
    for (const c of v.textObject) {
      assert.ok(c.xPosition >= 0 && c.xPosition + c.width <= w && c.yPosition + c.height <= h, c.containerName)
      for (const d of v.textObject) {
        const apart = c === d || c.xPosition + c.width <= d.xPosition || d.xPosition + d.width <= c.xPosition || c.yPosition + c.height <= d.yPosition || d.yPosition + d.height <= c.yPosition
        assert.ok(apart, `no overlap: ${c.containerName}, ${d.containerName}`)
      }
      assert.equal(c.height % 28, 0, 'whole lines')
      // Every container has a binding that resolves from the sample data, within the first-paint budget.
      const path = m.data.responseMap[m.bindings[c.containerName].from.replace('data.', '')]
      const sample = m.defaultData.response[path.replace('$.', '')]
      assert.equal(typeof sample, 'string')
      assert.ok(Buffer.byteLength(sample) <= 32, `${c.containerName}: ${Buffer.byteLength(sample)} bytes`)
    }
  }
})

test('widget text: the layout has the lines the relay fills, and every line fits the glasses font', async () => {
  const { getTextWidth } = await import('@evenrealities/pretext')
  const relay: any = await import('../../relay/worker.js')
  const layout = json('../public/widget/layout.json')
  type Plan = Record<string, { width: number; lines: number }>
  // docs/build/widgets: 28 px per line, at most 8 text containers, inside 352x288 / 576x288.
  const columns = { card: ['cmark', ['top'], 'ctime'], expanded: ['emark', ['item1', 'item2', 'item3'], 'etime'] } as const
  for (const view of ['card', 'expanded'] as const) {
    const plan: Plan = relay.WIDGET_LAYOUT[view]
    const boxes = layout[view].textObject
    const at = (name: string) => boxes.find((c: any) => c.containerName === name)
    assert.deepEqual(boxes.map((c: any) => c.containerName), Object.keys(plan), view)
    for (const c of boxes) {
      assert.equal(c.width, plan[c.containerName].width, `${view}.${c.containerName}`)
      assert.equal(c.height, plan[c.containerName].lines * 28, `${view}.${c.containerName}`)
    }
    // The board: marks, names (one flow over touching containers) and times side by side, from the same y
    // for the same 8 lines, so line i of each column is the same line on the glasses.
    const [mark, list, time] = columns[view]
    const flow = list.map(at)
    for (let i = 1; i < flow.length; i++) assert.equal(flow[i].yPosition, flow[i - 1].yPosition + flow[i - 1].height)
    for (const c of flow) assert.equal(c.xPosition, flow[0].xPosition)
    for (const c of [at(mark), at(time)]) assert.deepEqual([c.yPosition, c.height], [flow[0].yPosition, 8 * 28], c.containerName)
    assert.equal(flow.reduce((n: number, c: any) => n + c.height / 28, 0), 8)
    assert.ok(at(mark).xPosition + at(mark).width <= flow[0].xPosition && flow[0].xPosition + flow[0].width <= at(time).xPosition)
    assert.equal(at('head').yPosition + 28 + 8, flow[0].yPosition)
  }
  // The layouts of the apps already out: 1.0.2 (a card head two lines high, 7 under it), 1.0.3 (1 and 8).
  const old = { head: { width: 528, lines: 1 }, item1: { width: 528, lines: 3 }, item2: { width: 528, lines: 3 }, item3: { width: 528, lines: 2 } }
  assert.deepEqual(relay.LAYOUT_102, { columns: false, card: { head: { width: 320, lines: 2 }, top: { width: 320, lines: 7 } }, expanded: old })
  assert.deepEqual(relay.LAYOUT_103, { columns: false, card: { head: { width: 320, lines: 1 }, top: { width: 320, lines: 8 } }, expanded: old })

  // Made-up content, Korean and English, short and long: the lines as the firmware font measures them.
  const ko = { pc: '집 PC', counts: { answer: 2, working: 1, done: 1 }, rows: [
    { state: 'answer', title: '리서치 봇', line: '보고서 초안을 다 썼어요. 표 3개와 그림 2개를 넣었는데, 결론 부분을 요약형으로 바꿀까요, 아니면 지금처럼 자세하게 둘까요? 둘 다 괜찮다면 요약형으로 하고 원래 결론은 부록으로 옮길게요.', at: 4 },
    { state: 'answer', title: 'Release bot', line: 'Version 2.3.0 is tagged and the changelog is written. Push the tag to GitHub and publish the package to npm now, or wait until the docs site is updated as well?', at: 3 },
    { state: 'working', title: '블로그 정리', line: '[2/5] 지난 글 42개의 태그를 정리하는 중', at: 2 },
    { state: 'done', title: 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW', line: 'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', at: 1 },
  ] }
  // And mixed random text (a fixed seed): ASCII, Hangul, punctuation, spaces.
  let seed = 7
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n)
  const alphabet = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:;!?()[]{}<>/\\|@#$%^&*-_=+~"\'`가나다라마바사아자차카타파하글봇질문작업완료테스트·…●○■ ']
  const text = (n: number) => Array.from({ length: n }, () => alphabet[rnd(alphabet.length)]).join('')
  const fuzz = Array.from({ length: 30 }, (_, i) => ({ pc: text(8), counts: {}, rows: [0, 1, 2].map((j) => ({ state: ['answer', 'working', 'done'][j], title: text(10 + rnd(60)), line: text(20 + rnd(400)), at: i })) }))
  // Many works (the board's "more" line), times, several bots.
  const now = Date.now()
  const busy = { pc: 'Desk', now, counts: { answer: 1, working: 5, done: 6 }, rows: [...ko.rows.slice(0, 1), ...Array.from({ length: 11 }, (_, i) => ({
    state: i < 5 ? 'working' : 'done', title: i % 2 ? `작업 ${i} 정리` : `Job number ${i}`, line: text(40 + rnd(200)), at: now - i * 600_000, since: now - i * 900_000, bot: i % 3 ? 'Tidy bot' : '정리 봇',
  }))] }
  // 1.0.6: what is left of the account, on the last line (the widest words: a model's own limit, a PC's name).
  const limit = (kind: string, left: number, more = {}) => ({ kind, left, minutes: kind === 'session' ? 300 : 10080, at: now, ...more })
  const limits = [[{ ...ko, limit: limit('model', 0, { model: 'Fable' }) }], [{ ...busy, limit: limit('session', 12) }, { ...ko, pc: '거실에 있는 아주 오래된 노트북', limit: limit('weekly', 38) }], [{ ...ko, rows: [], limit: limit('weekly', 100) }]]
  const views = [[ko], [ko, { ...ko, pc: 'Laptop' }], [busy], [busy, { ...ko, pc: 'Laptop' }], [], ...limits, ...fuzz.map((v) => [v])]
  for (const v of views) for (const lang of ['ko', 'en']) for (const off of [0, 3]) for (const [version, layout] of [['1.0.2', relay.LAYOUT_102], ['1.0.3', relay.LAYOUT_103], ['1.0.4', relay.WIDGET_LAYOUT]]) {
    const f = relay.widgetFields(v, off, lang, version)
    for (const view of ['card', 'expanded']) {
      for (const [name, { width, lines: n }] of Object.entries(layout[view] as Plan)) {
        const lines = f[name] ? f[name].split('\n') : []
        for (const l of lines) {
          // Every line fits as pretext measures it, and still when the glasses draw each space 3 px wider.
          const spaces = l.split(' ').length - 1
          assert.ok(getTextWidth(l) + 3 * spaces <= width - 4, `${version} ${view}.${name}: ${getTextWidth(l)} px, ${spaces} spaces: ${l}`)
        }
        assert.ok(lines.length <= n, `${version} ${view}.${name}`)
        assert.ok(Buffer.byteLength(f[name]) <= 512)
      }
    }
    // The head is one line of the card in every layout: neither view wraps it.
    assert.ok(getTextWidth(f.head) <= layout.card.head.width - 4 && !f.head.includes('\n'), f.head)
  }
})

test('the phone page: every notification text has an English one', () => {
  const html = read('../index.html')
  // Wake settings now precede notifications in the page. Select the notification
  // section itself instead of assuming the old DOM order.
  const start = html.indexOf('<section id="notifybox"')
  const box = html.slice(start, html.indexOf('</section>', start) + '</section>'.length)
  const texts = [...box.matchAll(/>([^<>]*[가-힣][^<>]*)</g)].map((m) => m[1].trim())
  const main = read('../src/main.ts')
  const sync = main.slice(main.indexOf('async function syncNotify'), main.indexOf('async function wireNotify'))
  texts.push(...[...sync.matchAll(/tr\('([^']+)'/g)].map((m) => m[1]))
  assert.ok(texts.length >= 18, String(texts.length))
  for (const t of texts) assert.ok(EN[t], t)
})
