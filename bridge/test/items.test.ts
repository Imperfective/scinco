// Orca Items that wait on the owner (items.ts): read for the hub's bot and for bots on a paired PC,
// listed with the sessions that ask, answered through the owning bot's chat. Every item is made up.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OrcaAdapter, OrcaDirectory, type OrcaRunner } from '../src/adapters/orca.ts'
import { BotRegistry } from '../src/bots.ts'
import { parseQuestion } from '../src/confirm.ts'
import { answerMessage, itemRow, itemText, itemsOn, optionText, readItem, sameQuestion, unasked } from '../src/items.ts'
import { Mailbox, PcHub, orcaPcs, pcId, type PcCard } from '../src/pcs.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import type { Adapter, AdapterEvent, SessionInfo } from '../src/types.ts'
import { TOKEN } from './helpers.ts'

const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
const no = (message: string, code = 'x') => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { code, message } }), stderr: `error: ${code}: ${message}` })
const until = async (what: string, f: () => unknown) => {
  for (let i = 0; i < 800; i++) {
    if (await f()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`never: ${what}`)
}

const row = (number: number, more: Record<string, unknown> = {}): any => ({
  uid: `itm_${number}`, number, title: `항목 ${number}`, status: 'needs_you', version: 3, snoozedUntil: null, lastActivityAt: 1000 + number,
  question: { eventId: `e${number}`, text: `${number}번 색은 무엇이 좋은지 알려 주세요.`, gist: `${number}번 색` }, ...more,
})
const choice = (number = 12): any => row(number, {
  title: '거실 조명', description: '저녁 조명 일', doneMeans: '저녁에 불이 켜진다',
  question: {
    eventId: `e${number}`, gist: '자동으로 켤까요?',
    text: '조명을 연결했어요.\n@C:\\somewhere\\plan.md\n\n자동으로 켤까요?\n   - 켜기 (recommended): 해 지고 10분 뒤\n   - 규칙 삭제: 모두 지워요',
    decisions: [{ question: '자동으로 켤까요?', replies: [{ label: '켜기', detail: '해 지고 10분 뒤', recommended: true }, { label: '규칙 삭제', detail: '모두 지워요', recommended: false }] }],
    images: [{ path: '/x/y.png', name: 'y.png', bytes: 10 }],
  },
})
const two = (): any => row(18, {
  question: { eventId: 'e18', gist: '둘을 정해 주세요', text: '식단이 있어요.\n\n1. 며칠 치를 만들까요?\n   - 5일\n   - 7일\n2. 목록도 만들까요?\n   - 네\n   - 아니요',
    decisions: [{ question: '며칠 치를 만들까요?', replies: [{ label: '5일' }, { label: '7일', recommended: true }] }, { question: '목록도 만들까요?', replies: [{ label: '네' }, { label: '아니요' }] }] },
})

test('an item is read with its question, options, pictures and files; anything else is left out', () => {
  const i = readItem(choice())!
  assert.equal(i.id, 'item:itm_12:e12')
  assert.deepEqual(i.decisions, [{ question: '자동으로 켤까요?', options: [{ label: '켜기', detail: '해 지고 10분 뒤' }, { label: '규칙 삭제', detail: '모두 지워요' }], recommended: 0 }])
  const text = itemText(i)
  assert.match(text, /^#12 거실 조명\n\n조명을 연결했어요\.\n첨부: plan\.md\n\n사진: y\.png\n\n끝난 상태: 저녁에 불이 켜진다\n\n설명: 저녁 조명 일/)
  assert.doesNotMatch(text, /somewhere|\/x\/|recommended/)
  assert.equal(text.match(/자동으로 켤까요\?/g)!.length, 1, 'the question is not said twice')
  assert.match(text, /자동으로 켤까요\?\n1\. 켜기 \(추천\)\n2\. 규칙 삭제$/)
  assert.match(itemText(readItem(row(1, { question: { text: '@지민 에게 물어봤어요.\n알려 주세요.' } }))!), /@지민 에게/, 'a name is not a file')
  for (const raw of [null, 'x', {}, { ...choice(), status: 'in_progress' }, { status: 'needs_you' }]) assert.equal(readItem(raw), null)
  const bare = readItem({ uid: 'itm_1', number: 1, status: 'needs_you', title: '빈 항목', question: null, version: 7 })!
  assert.equal(bare.id, 'item:itm_1:v7')
  assert.equal(itemRow(bare).summary, '빈 항목')
})

test('an app from before this version shows the same buttons from the text, and none where there is no one list', () => {
  const ask = parseQuestion(itemText(readItem(choice())!))!
  assert.deepEqual([ask.question, ask.options], ['자동으로 켤까요?', ['켜기', '규칙 삭제']])
  assert.equal(parseQuestion(itemText(readItem(row(15))!)), null)
  assert.equal(parseQuestion(itemText(readItem(two())!)), null)
  assert.equal(readItem(two())!.decisions.length, 2)
  const prose = readItem(row(3, { question: { eventId: 'e', text: '초안이 있어요.\n\n어느 쪽으로 할까요?\n1. 짧게\n2. 길게', gist: '' } }))!
  assert.deepEqual(prose.decisions[0].options.map((o) => o.label), ['짧게', '길게'], 'options written in plain words')
})

test('a tapped option is sent as its own words; the owner’s words stay as they are', () => {
  const i = readItem(choice())!
  for (const t of ['2. 규칙 삭제', '규칙 삭제', '2', '2번', '7. 규칙 삭제']) assert.equal(optionText(i, t), '규칙 삭제', t)
  assert.equal(optionText(i, '주말에만 켜 줘'), '주말에만 켜 줘')
  assert.equal(optionText(i, '9'), '9')
  assert.equal(optionText(readItem(row(15))!, '2'), '2')
  const m = answerMessage(i, '켜기')
  assert.match(m, /^항목 답변 \(#12 「거실 조명」\): 켜기\n\n질문: 자동으로 켤까요\?/)
  assert.match(m, /orca bot item show 12/)
})

test('the same question in a chat and on an item is one question', () => {
  const i = readItem(choice())!
  assert.ok(sameQuestion(i, '자동으로  켤까요'))
  assert.ok(!sameQuestion(i, '수동으로 켤까요?'))
  assert.ok(!sameQuestion(i, '네?'))
  assert.ok(!sameQuestion(readItem(two())!, '며칠 치를 만들까요?'), 'the chat asks one of two: the item still has the other')
  const chat = (over: Partial<SessionInfo>): SessionInfo => ({ id: 'x', name: 'x', state: 'answer', summary: '자동으로 켤까요?', ...over })
  assert.equal(unasked([i], [chat({})]).length, 0)
  assert.equal(unasked([i], [chat({ state: 'done' })]).length, 1)
  assert.equal(unasked([i], [itemRow(i)]).length, 1)
})

/** Items of one bot behind a fake `orca bot item list`, with a clock. */
function box(items: any[]) {
  const st = { items, calls: 0, at: 1_000_000, fail: undefined as undefined | (() => ReturnType<typeof no>), slow: 0, busy: 0, most: 0 }
  const make = itemsOn(async (args) => {
    assert.deepEqual(args.slice(0, 3), ['bot', 'item', 'list'])
    st.calls++
    st.most = Math.max(st.most, ++st.busy)
    if (st.slow) await new Promise((r) => setTimeout(r, st.slow))
    st.busy--
    return st.fail ? st.fail() : ok({ items: st.items })
  }, { now: () => st.at, firstWaitMs: 40 })
  return { st, make, bot: make('b') }
}

test('the list: cached, snoozed items wait, a failing or old Orca never throws', async () => {
  const { st, make, bot } = box([choice(), row(15, { snoozedUntil: 1_060_000 }), row(16, { snoozedUntil: new Date(1_000).toISOString() })])
  assert.deepEqual((await bot.list()).map((i) => i.number), [12, 16])
  await bot.list()
  assert.equal(st.calls, 1)
  st.at += 61_000
  await bot.list()
  await until('a read behind', () => st.calls === 2)
  assert.deepEqual((await bot.list()).map((i) => i.number), [12, 15, 16], 'the snooze is over')
  // A read that fails keeps what is known for a while, then says nothing rather than something old.
  st.fail = () => no('connect ECONNREFUSED')
  st.at += 20_000
  await bot.list()
  await until('the failed read', () => bot.note)
  assert.equal((await bot.list()).length, 3)
  st.at += 10 * 60_000
  assert.equal((await bot.list()).length, 0)
  assert.match(bot.note!, /읽지 못했어요/)
  // An Orca without the command: no more questions for a while, on no bot of that computer.
  const old = box([])
  old.st.fail = () => no('Unknown command: bot item list')
  assert.deepEqual(await old.bot.list(), [])
  assert.deepEqual(await old.make('c').list(), [])
  assert.equal(old.st.calls, 1)
  assert.match(old.bot.note!, /업데이트/)
  old.st.fail = undefined
  old.st.items = [choice()]
  old.st.at += 11 * 60_000
  await old.bot.list()
  await until('it was updated', async () => (await old.bot.list()).length === 1)
  assert.equal(old.bot.note, undefined)
  assert.ok(st.calls < 6)
  assert.equal(make('b'), bot)
})

test('a slow Orca holds a list up only briefly, and gets at most three questions at once', async () => {
  const { st, make } = box([choice()])
  st.slow = 120
  const t = Date.now()
  const all = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((b) => make(b).list()))
  assert.ok(Date.now() - t < 115, 'did not wait for the answers')
  assert.deepEqual(all.flat(), [])
  await until('all read', () => st.calls === 7 && !st.busy)
  assert.equal(st.most, 3)
  assert.equal((await make('g').list()).length, 1)
})

test('an answer goes out once, to the question as it stands; an undelivered one comes back', async () => {
  const { st, bot } = box([choice(), row(15)])
  const id = 'item:itm_12:e12'
  let state: 'running' | 'ok' | 'failed' = 'running'
  const sent: string[] = []
  const send = async (i: { id: string }) => (sent.push(i.id), { result: 'r', settled: () => state })
  const refused = (status: number, re: RegExp) => (err: any) => err.status === status && re.test(err.message)
  await bot.list()
  // The bot asked something else meanwhile; the item was handled; Orca cannot be asked.
  st.items = [choice(), row(15)]
  st.items[0].question.eventId = 'e13'
  await assert.rejects(bot.answer(id, send), refused(409, /질문이 바뀌었어요/))
  st.items = [row(15)]
  await assert.rejects(bot.answer(id, send), refused(409, /이미 처리된/))
  st.fail = () => no('connect ECONNREFUSED')
  await assert.rejects(bot.answer(id, send), refused(502, /보내지 않았어요/))
  assert.deepEqual(sent, [])
  st.fail = undefined
  st.items = [choice(), row(15)]
  // Two taps at once: one message.
  const both = await Promise.allSettled([bot.answer(id, send), bot.answer(id, send)])
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
  assert.deepEqual(sent, [id])
  assert.deepEqual((await bot.list()).map((i) => i.number), [15], 'answered: not asked again while the bot works')
  await assert.rejects(bot.answer(id, send), refused(409, /이미 답을/))
  state = 'failed'
  assert.equal((await bot.list()).length, 2, 'the message did not arrive')
  state = 'ok'
  await bot.answer(id, send)
  assert.equal((await bot.list()).length, 1)
  st.at += 11 * 60_000
  await bot.list()
  assert.equal((await bot.list()).length, 2, 'the bot left the item as it was')
  bot.drop()
  st.fail = () => no('off')
  assert.deepEqual(await bot.list(), [])
})

// ── End to end: a hub bot over scripts/fake-orca.mjs ──────────────────────────────────────────

const FAKE = fileURLToPath(new URL('../../scripts/fake-orca.mjs', import.meta.url))

async function serve(registry: BotRegistry, pcs?: PcHub) {
  const server = createBridgeServer({ registry, token: TOKEN, ...(pcs ? { pcs } : {}), pcName: () => '서버' })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  return { api, close: () => (server.closeAllConnections(), new Promise((r) => server.close(r))) }
}

test('the hub’s own bot: its items are asks, an answer reaches its chat, and the bot moves the item', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'items-'))
  const file = join(dir, 'orca.json')
  writeFileSync(file, JSON.stringify({ repos: [], chats: {}, n: 0, req: 0, bots: [{ id: 'b1', name: 'Helper' }], items: [{ ...choice(), bot: 'b1' }, { ...row(15), bot: 'b1' }, { ...row(16), bot: 'b1', status: 'in_progress' }, { ...row(17), bot: 'other' }] }))
  const run: OrcaRunner = (args, timeout) => new Promise((resolve) =>
    execFile(process.execPath, [FAKE, ...args], { timeout, env: { ...process.env, FAKE_ORCA_STATE: file } }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout, stderr })))
  const items = itemsOn(run, { ttlMs: 0, firstWaitMs: 10_000 })('Helper')
  const registry: BotRegistry = new BotRegistry({
    backend: { name: 'orca' }, defaultBot: { id: 'glass', name: 'Helper', purpose: '' },
    make: (b) => new TurnManager({ adapter: new OrcaAdapter({ target: 'bot:Helper', run, directory: new OrcaDirectory(run), watchMs: 0 }), allowlist: DEFAULT_ALLOWLIST, botName: b.name, items }),
  })
  const b = await serve(registry)
  try {
    const rows = async () => ((await b.api('GET', '/sessions')).json.sessions as SessionInfo[]).filter((s) => s.item)
    assert.deepEqual((await rows()).map((s) => [s.item!.number, s.state, s.canDirect]), [[15, 'answer', true], [12, 'answer', true]])
    const card = (await b.api('GET', '/bots')).json.bots[0]
    assert.deepEqual([card.asks, card.live, card.state], [2, 0, 'answer'], 'an item waits on the owner, it is not a running session')
    assert.equal((await b.api('GET', '/pcs')).json.pcs[0].asks, 2)
    assert.equal((await b.api('GET', '/bots/status?bot=glass')).json.counts.answer, 2)
    assert.equal((await b.api('POST', '/sessions/close', { id: 'item:itm_12:e12' })).status, 404, 'nothing here closes an item')
    const r = await b.api('POST', '/sessions/direct', { id: 'item:itm_12:e12', text: '2. 규칙 삭제' })
    assert.equal(r.status, 202)
    assert.equal(r.json.via, 'glass')
    await until('the turn ends', async () => !(await b.api('GET', '/state')).json.activeTurn)
    const sum = (await b.api('GET', `/summary?turn=${r.json.turnId}`)).json
    assert.match(sum.prompt, /^항목 답변 \(#12 「거실 조명」\): 규칙 삭제\n/)
    assert.match(sum.text, /item #12 goes on/)
    const st = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(st.items.find((i: any) => i.number === 12).status, 'in_progress')
    assert.equal(st.chats['fake-home-b1'].entries.filter((e: any) => e.role === 'user').length, 1)
    await until('one left', async () => (await rows()).length === 1)
    const again = await b.api('POST', '/sessions/direct', { id: 'item:itm_12:e12', text: '켜기' })
    assert.equal(again.status, 409)
    const ask = await b.api('POST', '/sessions/tell', { id: 'item:itm_15:e15', text: '후보를 세 개 보여 줘', ask: true })
    assert.equal(ask.status, 202)
    await until('asked', async () => !(await b.api('GET', '/state')).json.activeTurn)
    assert.match((await b.api('GET', `/summary?turn=${ask.json.turnId}`)).json.prompt, /^세션 문의 \(항목 15, 항목 #15\): 후보를/)
    assert.equal((await rows()).length, 1, 'a question about the item is not its answer')
  } finally {
    await b.close()
    registry.manager().dispose()
  }
})

test('an answer never closes a question the bot has open in its chat, and one question counts once', async () => {
  const { st, bot } = box([choice(), row(15)])
  const sent: string[] = []
  let emit: ((e: AdapterEvent) => void) | undefined
  const adapter: Adapter = {
    name: 'x', start: (_id, text, e) => (sent.push(text), (emit = e), { finished: new Promise(() => {}) }),
    approve: async () => {}, stop: async () => {}, sessions: async () => [],
  }
  const m = new TurnManager({ adapter, allowlist: DEFAULT_ALLOWLIST, items: bot })
  const numbers = async () => (await m.sessions()).filter((s) => s.item).map((s) => s.item!.number).sort()
  assert.deepEqual(await numbers(), [12, 15])
  const turn = m.startTurn('조명 해 줘')
  emit!({ type: 'approval_request', id: 'q', summary: '자동으로 켤까요?', choices: ['once', 'deny'], options: ['켜기', '규칙 삭제'] })
  assert.deepEqual(await numbers(), [15], 'the chat asks it already')
  await assert.rejects(m.direct('item:itm_15:e15', '파랑'), (e: any) => e.status === 409 && /먼저 묻고/.test(e.message))
  assert.deepEqual(await numbers(), [15], 'not sent: still open')
  await m.approve('q', 'once', '켜기')
  assert.deepEqual(await numbers(), [15], 'answered in the chat: not asked again on the item')
  emit!({ type: 'done', status: 'completed', text: '켰어요' })
  await until('closed', () => !m.active())
  st.items = [row(15)]
  // A question the bot put in its chat on its own is not dropped by an answer to something else.
  m.publishNotice('다 했어요.\n\n확인 필요: 지금 올릴까요?\n- 네\n- 아니요')
  await assert.rejects(m.direct('item:itm_15:e15', '파랑'), (e: any) => e.status === 409)
  assert.equal(m.state().pendingApprovals.length, 1)
  assert.ok(m.has(turn))
  assert.equal(sent.length, 1)
})

// ── Bots on other PCs ─────────────────────────────────────────────────────────────────────────

const CHAT = '99999999-9999-9999-9999-999999999999'

async function withPcs() {
  const st = {
    items: [choice(), row(15), row(16, { snoozedUntil: Date.now() + 3600_000 })] as any[],
    up: { 'env-home': true, 'env-old': true, 'env-bad': true } as Record<string, boolean>,
    calls: [] as string[][], entries: [] as any[], dead: false,
    agents: [] as any[],
  }
  const run: OrcaRunner = async (args) => {
    st.calls.push(args)
    const at = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
    const env = at('--environment')
    const cmd = args[1] === 'item' ? args.slice(0, 3).join(' ') : `${args[0]} ${args[1]}`
    if (env) {
      if (!st.up[env]) return no('connect ECONNREFUSED', 'remote_runtime_unavailable')
      switch (cmd) {
        case 'bot list': return ok({ bots: [{ id: 'homebot', name: '집사' }, ...(env === 'env-home' ? [{ id: 'w', name: 'Writer' }] : [])] })
        case 'bot item list':
          if (env === 'env-old') return no('Unknown command: bot item list')
          if (env === 'env-bad') return no('database is locked')
          return ok({ items: at('--bot') === 'homebot' ? st.items : [] })
        case 'bot chats': return ok({ chats: [{ id: CHAT, home: true, closed: false }] })
        case 'agent list': return ok({ agents: st.agents })
        case 'orchestration worker-list': return ok({ workers: [] })
        case 'agent show': return ok({ places: [{ state: 'done' }] })
        case 'agent send':
          if (st.dead) return no('chat not found')
          st.entries.push({ kind: 'message', role: 'user', text: args[3] }, { kind: 'message', role: 'assistant', text: '이어서 할게요' })
          return ok({ requestId: 'r1' })
        case 'agent wait': return ok({ status: 'done' })
        case 'agent read': return ok({ entries: st.entries })
      }
      return no(`unexpected ${cmd}`)
    }
    switch (cmd) {
      case 'host list': return ok({ hosts: [['집 PC', 'env-home'], ['옛 PC', 'env-old'], ['아픈 PC', 'env-bad']].map(([name, id]) => ({ kind: 'environment', name, id })) })
      case 'bot list': return ok({ bots: [], clients: [{ name: '노트북', onClient: 'c-lap', bots: [{ id: 'lapbot', name: 'Lap' }] }] })
    }
    return ok({ agents: [], workers: [], runs: [], tasks: [] })
  }
  const dir = mkdtempSync(join(tmpdir(), 'items-pcs-'))
  const pcs = new PcHub({
    source: orcaPcs({ run, directory: new OrcaDirectory(run), mailbox: new Mailbox({ run, dir: '/srv/glass' }), watchMs: 0 }), ttlMs: 0,
    make: (ref, name, adapter, items) => new TurnManager({ adapter, botName: name, allowlist: DEFAULT_ALLOWLIST, items, stateFile: join(dir, `turns-${ref}.json`) }),
  })
  const registry = BotRegistry.single(new TurnManager({ adapter: { name: 'x', start: () => ({ finished: Promise.resolve() }), approve: async () => {}, stop: async () => {} }, allowlist: DEFAULT_ALLOWLIST }))
  const b = await serve(registry, pcs)
  const card = async (name: string) => ((await b.api('GET', '/pcs')).json.pcs as PcCard[]).find((p) => p.name === name)!
  return { st, ...b, card, close: () => (pcs.dispose(), b.close()) }
}

test('a paired PC: its bot’s items count, open and are answered through that bot’s chat there', async () => {
  const b = await withPcs()
  try {
    const home = await b.card('집 PC')
    assert.deepEqual(home.bots.filter((x) => !x.group).map((x) => [x.name, x.asks, x.state, x.live]), [['집사', 2, 'answer', 0], ['Writer', 0, 'idle', 0]])
    assert.equal(home.asks, 2)
    const q = `?bot=${pcId('집 PC')}.homebot`
    const rows = (await b.api('GET', `/sessions${q}`)).json.sessions as SessionInfo[]
    assert.deepEqual(rows.filter((s) => s.item).map((s) => s.name), ['항목 15', '거실 조명'], 'the snoozed one waits')
    assert.equal((await b.api('GET', `/sessions?bot=${pcId('집 PC')}`)).json.sessions.length, 0, 'an item is not a session of the PC')
    const r = await b.api('POST', `/sessions/direct${q}`, { id: 'item:itm_12:e12', text: '1. 켜기' })
    assert.equal(r.status, 202)
    await until('sent', () => b.st.entries.length)
    assert.match(b.st.entries[0].text, /^항목 답변 \(#12 「거실 조명」\): 켜기\n/)
    const sent = b.st.calls.filter((c) => c[1] === 'send')
    assert.equal(sent.length, 1)
    assert.ok(sent[0].includes('env-home') && sent[0][2].includes(CHAT))
    assert.ok(!b.st.calls.some((c) => c[1] === 'item' && c[2] !== 'list'), 'the bridge only ever lists items')
    assert.equal((await b.card('집 PC')).asks, 1)
    // The PC goes off: nothing on it can be answered from here.
    b.st.up['env-home'] = false
    await until('off', async () => (await b.card('집 PC')).state === 'off')
    assert.equal((await b.card('집 PC')).asks, 0)
    assert.equal((await b.api('POST', `/sessions/direct${q}`, { id: 'item:itm_15:e15', text: '파랑' })).status, 409)
    b.st.up['env-home'] = true
    await until('back', async () => (await b.card('집 PC')).asks === 1)
  } finally {
    await b.close()
  }
})

test('an answer that could not be delivered leaves the item on the list', async () => {
  const b = await withPcs()
  try {
    await b.card('집 PC')
    const q = `?bot=${pcId('집 PC')}.homebot`
    b.st.dead = true
    const r = await b.api('POST', `/sessions/direct${q}`, { id: 'item:itm_15:e15', text: '파랑' })
    assert.equal(r.status, 202)
    await until('failed', async () => (await b.api('GET', `/summary${q}&turn=${r.json.turnId}`)).json.status === 'failed')
    const rows = (await b.api('GET', `/sessions${q}`)).json.sessions as SessionInfo[]
    assert.ok(rows.some((s) => s.item?.number === 15))
  } finally {
    await b.close()
  }
})

test('an older Orca, a failing one and a PC that only shares its bots: the list stays, and says what is missing', async () => {
  const b = await withPcs()
  try {
    const pcs = (await b.api('GET', '/pcs')).json.pcs as PcCard[]
    assert.equal(pcs.length, 5)
    const bot = (name: string) => pcs.find((p) => p.name === name)!.bots[0]
    for (const name of ['옛 PC', '아픈 PC', '노트북']) assert.deepEqual([bot(name).asks, bot(name).reach?.ok], [0, true], name)
    assert.match(bot('옛 PC').itemsNote!, /업데이트/)
    assert.match(bot('아픈 PC').itemsNote!, /읽지 못했어요/)
    assert.match(bot('노트북').itemsNote!, /그 PC 의 Orca 에서 확인/)
    assert.equal(bot('집 PC').itemsNote, undefined)
    assert.equal((await b.api('GET', `/sessions?bot=${pcId('옛 PC')}.homebot`)).status, 200)
  } finally {
    await b.close()
  }
})

test('a question that a chat on the PC already asks is counted once', async () => {
  const b = await withPcs()
  b.st.agents = [{ orcaSessionId: CHAT, kind: 'chat', agent: 'claude', state: 'waiting', title: '집사', lastAssistantMessage: '연결했어요.\n\n확인 필요: 자동으로 켤까요?\n- 켜기\n- 규칙 삭제', updatedAt: Date.now(), hostId: 'local' }]
  try {
    const home = await b.card('집 PC')
    assert.equal(home.bots[0].asks, 1, 'item 15 only')
    assert.equal(home.asks, 2, 'the chat and item 15')
  } finally {
    await b.close()
  }
})
