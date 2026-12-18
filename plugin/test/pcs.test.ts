import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergePcs, parseLinks, pcNews, type LinkReport, type PcCard } from '../src/pcs.ts'
import { botItems, buttons, remoteBlocked, render, severalPcs, type BotCard, type Ui } from '../src/screens.ts'

const bot = (id: string, o: Partial<BotCard> = {}): BotCard => ({ id, name: id, purpose: '', state: 'idle', live: 0, last: '', ...o })
const card = (id: string, name: string, o: Partial<PcCard> = {}): PcCard => ({ id, name, kind: 'env', state: 'on', bots: [bot(`${id}.b`, { remote: true, reach: { ok: true } })], live: 0, asks: 0, ...o })
const report = (link: string, cards: PcCard[], up = true): LinkReport => ({ link, up, at: 1000, cards })
const hub = (...more: PcCard[]) => report('main', [card('here', '서버', { kind: 'here', bots: [bot('glass', { default: true })] }), ...more])

const ui = (o: Partial<Ui> = {}): Ui => ({
  screen: 'pcs', connected: true, bots: [], bot: { id: 'glass', name: 'Glass', default: true }, botFocus: 0, sessions: [], listFocus: 0,
  focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '', ...o,
})

test('hub and direct PCs are one list: this PC first, then on, talk only, off', () => {
  const list = mergePcs([hub(card('pc-2', 'Mac', { kind: 'client', state: 'limited' }), card('pc-3', '노트북', { state: 'off' })), report('abcd-efgh-jkmn', [card('here', '집 PC', { kind: 'here' })])])
  assert.deepEqual(list.map((p) => [p.name, p.kind, p.state]), [['서버', 'here', 'on'], ['집 PC', 'direct', 'on'], ['Mac', 'client', 'limited'], ['노트북', 'env', 'off']])
  assert.equal(list[1].key, 'abcd-efgh-jkmn:here')
})

test('a PC that waits for an answer comes first', () => {
  assert.deepEqual(mergePcs([hub(card('pc-1', '집 PC', { asks: 1 }))]).map((p) => p.name), ['집 PC', '서버'])
})

test('a PC seen both ways is one line; its own bridge wins while it is up', () => {
  const viaHub = card('pc-1', '집 PC')
  const own = report('home', [card('here', ' 집  pc ', { kind: 'here' })])
  assert.deepEqual(mergePcs([hub(viaHub), own]).map((p) => p.link), ['main', 'home'])
  assert.deepEqual(mergePcs([hub(viaHub), { ...own, up: false }]).map((p) => p.key), ['main:here', 'main:pc-1'])
})

test('the hub is off: what it knew is off, the direct PC works', () => {
  const list = mergePcs([{ ...hub(card('pc-2', 'Mac', { live: 2, asks: 1 })), up: false }, report('home', [card('here', '집 PC', { kind: 'here' })])])
  const mac = list.find((p) => p.name === 'Mac')!
  assert.deepEqual([mac.state, mac.up, mac.live, mac.asks, mac.lastSeen], ['off', false, 0, 0, 1000])
  assert.equal(list.find((p) => p.name === '집 PC')!.state, 'on')
})

test('news: a bot on another PC starts asking; a PC that just came on is not news', () => {
  const ask = { bots: [bot('pc-1.b', { state: 'answer' })] }
  const quiet = mergePcs([hub(card('pc-1', '집 PC'))])
  const now = mergePcs([hub(card('pc-1', '집 PC', ask))])
  assert.deepEqual(pcNews(quiet, now).map((n) => [n.pc.name, n.kind]), [['집 PC', 'answer']])
  assert.deepEqual(pcNews(now, now), [])
  assert.deepEqual(pcNews(mergePcs([hub(card('pc-1', '집 PC', { state: 'off' }))]), now), [])
})

test('the PC list shows every name and state; one PC alone has no such level', () => {
  const pcs = mergePcs([hub(card('pc-1', '집 PC', { live: 2, asks: 1 }), card('pc-2', 'Mac', { kind: 'client', state: 'limited', bots: [], note: '항상 허용을 켜세요' }))])
  const m = render(ui({ pcs, pc: 'main:here', pcFocus: 0 })).mirror
  // 1.0.6: a PC that is on and fine says nothing about it; ● is only for what waits on the owner.
  for (const w of ['PC 3', '서버', '▶ 집 PC', '● 답변 필요 1', 'Mac', '말하기만', '항상 허용을 켜세요', '나가기']) assert.ok(m.includes(w), w + '\n' + m)
  assert.ok(!m.includes('켜짐'), m)
  assert.equal(severalPcs(ui({ pcs: mergePcs([hub()]) })), false)
})

test("another PC's bots: no new bot, off, delete or model here; off means read only", () => {
  const on = mergePcs([hub(card('pc-1', '집 PC'))])
  const u = ui({ pcs: on, pc: 'main:pc-1', screen: 'result', bots: on.find((p) => p.name === '집 PC')!.bots, bot: { id: 'pc-1.b', name: '집사', remote: true } })
  assert.deepEqual(botItems(u).map((b) => b.id), ['pc-1.b'])
  const acts = buttons(u).map((b) => b.action)
  assert.ok(acts.includes('speak') && acts.includes('sessions'))
  const set = buttons({ ...u, screen: 'botset' }).map((b) => b.action)
  assert.deepEqual(set, ['setback'])
  assert.match(render({ ...u, screen: 'botset' }).mirror, /집 PC 에서 해요/)
  assert.match(render(u).mirror, /집사 · 집 PC/)
  assert.equal(remoteBlocked(u), null)
  assert.equal(remoteBlocked({ ...u, bots: [bot('pc-1.b', { remote: true, reach: { ok: false, reason: '꺼짐' } })] }), '꺼짐')
  // This PC keeps everything it had.
  assert.ok(buttons({ ...u, pc: 'main:here', bot: { id: 'glass', name: 'Glass', default: true }, screen: 'botset' }).some((b) => b.action === 'offask'))
})

test('a PC without listed bots says what to do there', () => {
  const pcs = mergePcs([hub(card('pc-2', 'Mac', { kind: 'client', state: 'limited', bots: [], note: '항상 허용을 켜세요' }))])
  const m = render(ui({ screen: 'bots', pcs, pc: 'main:pc-2' })).mirror
  assert.match(m, /^Mac  봇 0/)
  assert.match(m, /항상 허용을 켜세요/)
  assert.match(m, /PC 목록/)
})

test('a session of a paired PC takes a direct instruction', () => {
  const s = { id: 's', name: '백업', state: 'working' as const, summary: '', canDirect: true }
  assert.ok(buttons(ui({ screen: 'session', session: s, sessions: [s] })).some((b) => b.action === 'direct'))
  assert.ok(!buttons(ui({ screen: 'session', session: { ...s, canDirect: false }, sessions: [s] })).some((b) => b.action === 'direct'))
})

test('saved links: broken values are dropped', () => {
  assert.deepEqual(parseLinks('nope'), [])
  assert.equal(parseLinks(JSON.stringify([{ id: 'a', url: 'https://x', token: 't', name: '' }, { id: 1 }])).length, 1)
})
