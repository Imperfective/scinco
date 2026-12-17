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
    let y = 0
    for (const c of v.textObject) {
      assert.ok(c.xPosition >= 0 && c.xPosition + c.width <= w && c.yPosition + c.height <= h, c.containerName)
      assert.ok(c.yPosition >= y, 'no overlap')
      y = c.yPosition + c.height
      assert.equal(c.height % 28, 0, 'whole lines')
      // Every container has a binding that resolves from the sample data, within the first-paint budget.
      const path = m.data.responseMap[m.bindings[c.containerName].from.replace('data.', '')]
      const sample = m.defaultData.response[path.replace('$.', '')]
      assert.equal(typeof sample, 'string')
      assert.ok(Buffer.byteLength(sample) <= 32, `${c.containerName}: ${Buffer.byteLength(sample)} bytes`)
    }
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
