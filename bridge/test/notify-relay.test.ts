// Glasses notifications end to end: the Even app (simulated from its docs: the Widget's data GET and the
// notification POST) → the real relay Worker → real bridges → back.
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { createBridgeServer } from '../src/server.ts'
import { Devices } from '../src/devices.ts'
import { Notifier } from '../src/notify.ts'
import { BotRegistry } from '../src/bots.ts'
import { TurnManager } from '../src/turns.ts'
import type { Adapter, SessionInfo } from '../src/types.ts'

const WORKER = '../../relay/worker.js'
const worker = ((await import(WORKER)) as { default: { fetch: (r: Request, env: unknown) => Promise<Response> } }).default
const manifest = JSON.parse(readFileSync(new URL('../../plugin/public/widget/manifest.json', import.meta.url), 'utf8'))
const RELAY = new URL(manifest.notify.endpoint).origin

const realFetch = globalThis.fetch
const hosts = new Map<string, string>()
globalThis.fetch = ((u: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(u))
  const to = hosts.get(url.host)
  if (to === 'off') return Promise.reject(new Error('tunnel is gone'))
  // Node wants `duplex` for the request streams the Worker forwards; Cloudflare does not.
  return realFetch(to ? to + url.pathname + url.search : url, { ...init, ...(init?.body instanceof ReadableStream ? { duplex: 'half' } : {}) } as RequestInit)
}) as typeof fetch

const kv = new Map<string, string>()
let writes = 0
const env = {
  ASK_MS: '1500',
  BRIDGES: {
    get: async (k: string, t?: string) => (kv.has(k) ? (t === 'json' ? JSON.parse(kv.get(k)!) : kv.get(k)) : null),
    put: async (k: string, v: string) => void (writes++, kv.set(k, v)),
    delete: async (k: string) => void kv.delete(k),
  },
}
let ip = 0
const relay = (path: string, init: RequestInit = {}) => worker.fetch(new Request(RELAY + path, { ...init, headers: { 'cf-connecting-ip': `198.51.100.${ip}`, ...(init.headers as Record<string, string>) } }), env)

async function pc(id: string, name: string) {
  const host = `${id}.trycloudflare.com`
  const rows: SessionInfo[] = []
  const adapter: Adapter = {
    name: 'fake', start: () => ({ finished: Promise.resolve() }), approve: async () => {}, stop: async () => {}, sessions: async () => rows.map((r) => ({ ...r })),
    stopSession: async (sid) => (Object.assign(rows.find((r) => r.id === sid)!, { state: 'done', updatedAt: clock.now }), { action: 'stopped' }),
  }
  const registry = BotRegistry.single(new TurnManager({ adapter, allowlist: [], botName: 'Scinco' }))
  const devices = new Devices({ master: 'm', legacy: false })
  const clock = { now: Date.now() }
  const key = `${id}-relay-key-`.padEnd(32, 'k')
  const hub = new Notifier({ sources: () => registry.notifySources(), device: (d) => devices.has(d), bridgeId: id, pcName: () => name, now: () => clock.now, lookMs: 500 })
  const state: { relay: string | null } = { relay: RELAY }
  const server = createBridgeServer({ registry, token: 'm', devices, adminSocketOnly: true, bridgeId: id, relayKey: key, notify: { hub, relay: () => state.relay } })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  hosts.set(host, base)
  assert.equal((await relay('/register', { method: 'POST', body: JSON.stringify({ id, url: `https://${host}`, secret: id.repeat(3), key }) })).status, 200)
  return {
    id, host, base, key, rows, clock, devices, state, hub,
    /** A paired phone's own calls, through the relay like the plugin's. */
    phone: () => {
      const d = devices.issue({ name: 'phone' })
      const call = async (path: string, body: unknown) => {
        const r = await relay(`/b/${id}${path}`, { method: 'POST', headers: { authorization: `Bearer ${d.token}` }, body: JSON.stringify(body) })
        return { status: r.status, json: (await r.json()) as any }
      }
      return { id: d.id, call, code: async (peers: string[] = [], code?: string) => (await call('/notify/bind', { lang: 'en', peers, ...(code ? { code } : {}) })).json.code as string }
    },
    set: (sid: string, state: SessionInfo['state'], summary: string) => {
      clock.now += 60_000
      const row = { id: sid, name: `Job ${sid}`, state, summary, updatedAt: clock.now, canStop: true }
      const i = rows.findIndex((r) => r.id === sid)
      if (i >= 0) rows[i] = row
      else rows.push(row)
    },
    off: () => hosts.set(host, 'off'),
    on: () => hosts.set(host, base),
    close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))),
  }
}

/** The Even app for one user: what its docs say it sends, and how it treats the answers. */
function evenApp(recipient: string) {
  const a = {
    code: '', accepted: [] as string[], known: new Set<string>(), shown: [] as Array<{ title: string; description: string }>, open: false,
    data: async (withId = true, version = '1.0.1') => {
      const url = new URL(manifest.data.endpoint)
      const config: Record<string, string> = { code: a.code, lang: 'en' }
      for (const [k, v] of Object.entries(manifest.data.request.query as Record<string, { from: string }>)) url.searchParams.set(k, config[v.from.replace('config.', '')])
      const r = await relay(url.pathname + url.search, { method: manifest.data.request.method, headers: { accept: 'application/json', 'x-evenhub-plugin-version': version, ...(withId ? { 'x-evenhub-recipient-id': recipient } : {}) } })
      assert.equal(r.status, 200)
      const j = (await r.json()) as Record<string, string>
      // Every field the Widget binds is a string within the byte budget. The manifest is this app's (columns of
      // marks and times); apps up to 1.0.3 bind only head, top and item1..3.
      const bound = Object.values(manifest.data.responseMap as Record<string, string>).map((p) => p.replace('$.', ''))
      for (const k of /^1\.0\.[0-3]$/.test(version) ? ['head', 'top', 'item1', 'item2', 'item3'] : bound) {
        const v = j[k]
        assert.equal(typeof v, 'string', k)
        assert.ok(Buffer.byteLength(v) <= 512)
      }
      return j
    },
    poll: async () => {
      for (const p of pcs) p.clock.now += 60_000
      const r = await relay(new URL(manifest.notify.endpoint).pathname, {
        method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json; charset=utf-8', 'x-evenhub-plugin-version': '0.8.10', 'x-evenhub-recipient-id': recipient },
        body: JSON.stringify({ receivedIds: a.accepted.slice(0, 64) }),
      })
      assert.equal(r.status, 200)
      assert.match(r.headers.get('cache-control') ?? '', /no-store/)
      const j = (await r.json()) as any
      a.accepted = [] // dropped after any valid answer
      const n = j.notification
      if (!n?.available) return null
      assert.ok(n.id.trim() && n.description.trim() && n.title.length <= 100)
      if (a.open) return null // a plugin is open on the glasses: not accepted, not acknowledged
      if (a.known.has(n.id)) return null // already shown: never again
      a.known.add(n.id)
      a.accepted.push(n.id)
      a.shown.push(n)
      return n as { id: string; title: string; description: string }
    },
  }
  return a
}

let pcs: Array<Awaited<ReturnType<typeof pc>>> = []
async function setup(...ids: Array<[string, string]>) {
  kv.clear()
  ip++
  R1 = randomBytes(16).toString('hex')
  R2 = randomBytes(16).toString('hex')
  pcs = []
  for (const [id, name] of ids) pcs.push(await pc(id, name))
  return pcs
}
const done = () => Promise.all(pcs.map((p) => p.close()))
const A: [string, string] = ['aaaa-aaaa-aaaa', 'Desk']
const B: [string, string] = ['bbbb-bbbb-bbbb', 'Laptop']
// New ids for every test: the relay limits how often one recipient may ask.
let R1 = ''
let R2 = ''

test('relay: bind, poll, show once, acknowledge; nothing readable is stored', async () => {
  const [a] = await setup(A)
  const log = console.log
  const lines: string[] = []
  console.log = (...x) => void lines.push(x.join(' '))
  try {
    const app = evenApp(R1)
    assert.equal(await app.poll(), null, 'not bound yet: no event, 2xx')
    a.set('s1', 'working', 'busy')
    app.code = await a.phone().code()
    const w = await app.data()
    assert.equal(w.head, 'Ask 0 · Busy 1 · Done 0')
    assert.match(w.item1, /^○ Job s1\nbusy$/)
    // Later apps: the board. The card has a line per work; the expanded view its latest words under the name.
    for (const version of ['1.0.2', '1.0.3']) {
      const later = await app.data(true, version)
      assert.deepEqual([later.head, later.top, later.item1, later.item2], [w.head, '○ Job s1', '○ Job s1\n  busy', ''], version)
    }
    // After 1.0.3: marks, names and times in columns of their own (its start was before the first look: "-").
    const cols = await app.data(true, '1.0.4')
    assert.deepEqual([cols.cmark, cols.top, cols.ctime, cols.emark, cols.item1, cols.etime], ['○', 'Job s1', '-', '○', 'Job s1\nbusy', '-'])
    a.set('s1', 'answer', 'Ship the **blue** one?')
    const n = await app.poll()
    assert.deepEqual([n!.title, n!.description], ['Needs your answer · Job s1', 'Ship the blue one?'])
    assert.equal(await app.poll(), null)
    assert.equal(app.shown.length, 1)
    const before = writes
    for (let i = 0; i < 5; i++) await app.poll(), await app.data()
    assert.equal(writes, before, 'nothing is written while nothing changes')
    const stored = [...kv.entries()].flat().join('\n')
    for (const secret of [R1, 'blue', 'Job s1', app.code, app.code.split('.')[1]]) {
      assert.ok(!stored.includes(secret), `stored: ${secret}`)
      assert.ok(!lines.join('\n').includes(secret), `logged: ${secret}`)
    }
  } finally {
    console.log = log
    await done()
  }
})

test('relay: two users get only their own; guessed and copied ids get nothing', async () => {
  const [a, b] = await setup(A, B)
  try {
    const one = evenApp(R1)
    const two = evenApp(R2)
    one.code = await a.phone().code()
    two.code = await b.phone().code()
    await one.data()
    await two.data()
    a.set('mine', 'answer', 'secret of one?')
    b.set('yours', 'answer', 'secret of two?')
    assert.match((await one.poll())!.description, /one/)
    assert.match((await two.poll())!.description, /two/)
    const guess = evenApp('00000000000000000000000000000000')
    assert.equal(await guess.poll(), null)
    for (const code of ['', 'nonsense', `${a.id}.${'A'.repeat(43)}`, `${a.id}.${one.code.split('.')[1].slice(1)}x`]) {
      guess.code = code
      assert.ok(!JSON.stringify(await guess.data()).includes('secret'))
      assert.equal(await guess.poll(), null)
    }
    // A copied code with another recipient: refused, and the owner's phone goes on.
    guess.code = one.code
    assert.ok(!JSON.stringify(await guess.data()).includes('secret'))
    assert.equal(await guess.poll(), null)
    a.set('mine2', 'answer', 'second of one?')
    assert.match((await one.poll())!.description, /second/)
    // User two's id with a code of PC A that is not theirs changes nothing for them.
    const mixed = evenApp(R2)
    mixed.code = `${a.id}.${'B'.repeat(43)}`
    await mixed.data()
    b.set('yours2', 'answer', 'second of two?')
    assert.match((await two.poll())!.description, /second of two/)
  } finally {
    await done()
  }
})

test('relay: a PC never learns the id that would let it ask for the phone\'s other PCs', async () => {
  const [a, b] = await setup(A, B)
  try {
    const got: unknown[] = []
    const real = b.hub.widget.bind(b.hub)
    b.hub.widget = async (code, recipient) => (got.push(recipient), real(code, recipient))
    const app = evenApp(R1)
    app.code = [await a.phone().code(), await b.phone().code()].join(',')
    await app.data()
    a.set('s', 'answer', 'only for the phone?')
    assert.equal(got.length, 1)
    assert.notEqual(got[0], R1)
    assert.equal(await evenApp(String(got[0])).poll(), null)
    assert.match((await app.poll())!.description, /only for the phone/)
  } finally {
    await done()
  }
})

test('bridge: the notification routes answer the relay only', async () => {
  const [a] = await setup(A)
  try {
    const app = evenApp(R1)
    app.code = await a.phone().code()
    await app.data()
    const body = JSON.stringify({ code: app.code, recipient: R1, receivedIds: [] })
    for (const path of ['/notify/widget', '/notify/poll']) {
      // Forwarded by the relay for anybody, also with a forged mark; straight to the tunnel, with and without a guess.
      assert.equal((await relay(`/b/${a.id}${path}`, { method: 'POST', body })).status, 401)
      assert.equal((await relay(`/b/${a.id}${path}`, { method: 'POST', body, headers: { 'x-orca-relay-notify': '1' } })).status, 401)
      assert.equal((await realFetch(a.base + path, { method: 'POST', body })).status, 401)
      assert.equal((await realFetch(a.base + path, { method: 'POST', body, headers: { 'x-orca-relay-notify': '1', 'x-orca-relay-key': 'x'.repeat(a.key.length) } })).status, 401)
    }
    // Binding needs a paired phone; the PC's own terminal is none.
    assert.equal((await relay(`/b/${a.id}/notify/bind`, { method: 'POST', body: '{}' })).status, 401)
    // A bridge without a relay registration has no code to give.
    a.state.relay = null
    assert.deepEqual((await a.phone().call('/notify/bind', { lang: 'en' })).json, { code: null, relay: null })
  } finally {
    await done()
  }
})

test('relay: unpairing ends it at once, on the PC and in the relay', async () => {
  const [a] = await setup(A)
  try {
    const app = evenApp(R1)
    const phone = a.phone()
    app.code = await phone.code()
    await app.data()
    assert.ok([...kv.keys()].some((k) => k.startsWith('n:')))
    a.set('s', 'answer', 'still there?')
    assert.equal((await phone.call('/devices/revoke', { id: phone.id })).status, 200)
    assert.equal(await app.poll(), null)
    assert.ok(![...kv.keys()].some((k) => k.startsWith('n:')), 'the relay forgot the phone')
    assert.equal((await app.data()).head, 'Open Scinco on your phone')
    assert.equal(await app.poll(), null)
  } finally {
    await done()
  }
})

test('relay: several PCs on one phone, one of them off: the others go on, and it comes back', async () => {
  const [a, b] = await setup(A, B)
  try {
    const app = evenApp(R1)
    app.code = [await a.phone().code(['Laptop']), await b.phone().code(['Desk'])].join(',')
    await app.data()
    a.set('x', 'done', 'x is ready')
    b.set('y', 'answer', 'y or n?')
    assert.equal((await app.poll())!.title, 'Needs your answer · Job y (Laptop)', 'the question first, whatever the PC')
    assert.equal((await app.poll())!.title, 'Done · Job x (Desk)')
    b.off()
    // The acknowledgement of y went to B before it went off; x is acknowledged now.
    assert.equal(await app.poll(), null)
    a.set('x2', 'answer', 'x2?')
    const w = await app.data()
    assert.match(w.head, /1 PC off$/)
    assert.match((await app.poll())!.title, /Job x2/)
    a.off()
    assert.equal(await app.poll(), null, 'all off: no event, 2xx')
    assert.equal((await app.data()).head, 'Your PC is off')
    a.on()
    b.on()
    b.set('y', 'working', 'on it')
    b.set('y', 'answer', 'y again?')
    const titles = [await app.poll(), await app.poll(), await app.poll(), await app.poll(), await app.poll()].flatMap((n) => (n ? [n.title] : []))
    assert.deepEqual(titles, ['Needs your answer · Job y (Laptop)'], 'x2 is not shown twice although its acknowledgement was lost, and does not block y')
  } finally {
    await done()
  }
})

test('relay: reinstall or new glasses (a new recipient id) works again after the phone page was open', async () => {
  const [a] = await setup(A)
  try {
    const app = evenApp(R1)
    const phone = a.phone()
    app.code = await phone.code()
    await app.data()
    const again = evenApp(R2)
    again.code = app.code
    await again.data()
    assert.equal(await again.poll(), null)
    again.code = await phone.code([], app.code)
    assert.notEqual(again.code, app.code)
    await again.data()
    a.set('s', 'answer', 'hello again?')
    assert.match((await again.poll())!.description, /hello again/)
    assert.equal(await app.poll(), null, 'the old id is over')
  } finally {
    await done()
  }
})

test('relay: nothing is lost while a plugin is open; seen in the app or stopped there means no pop-up', async () => {
  const [a] = await setup(A)
  try {
    const app = evenApp(R1)
    const phone = a.phone()
    app.code = await phone.code()
    await app.data()
    app.open = true
    a.set('s', 'answer', 'later?')
    for (let i = 0; i < 5; i++) assert.equal(await app.poll(), null)
    app.open = false
    assert.match((await app.poll())!.description, /later/)
    await app.poll()
    a.set('t', 'answer', 'seen this?')
    assert.equal((await phone.call('/notify/seen', { items: [{ bot: 'glass', session: 't' }] })).status, 200)
    assert.equal(await app.poll(), null)
    a.set('u', 'working', 'long job')
    await app.poll()
    assert.equal((await phone.call('/sessions/close', { id: 'u' })).status, 200)
    assert.equal(await app.poll(), null)
  } finally {
    await done()
  }
})

test('relay: bad requests and floods', async () => {
  const [a] = await setup(A)
  try {
    const app = evenApp(R1)
    app.code = await a.phone().code()
    await app.data()
    const other = R2
    const post = (body: string, id = R1) => relay('/even/notify', { method: 'POST', body, headers: { 'x-evenhub-recipient-id': id } })
    assert.equal((await post('not json')).status, 400)
    assert.equal((await post('[]')).status, 200)
    assert.equal((await post(JSON.stringify({ receivedIds: [1, null, 'x'.repeat(5000), 'unknown'] }))).status, 200)
    assert.equal((await relay('/even/notify')).status, 405)
    assert.equal((await relay('/even/widget', { method: 'POST' })).status, 405)
    assert.equal(((await (await relay('/even/notify', { method: 'POST', body: '{}' })).json()) as any).notification.available, false)
    const last = []
    for (let i = 0; i < 25; i++) last.push((await post('{"receivedIds":[]}')).status)
    assert.equal(last.at(-1), 429, 'one recipient is limited')
    assert.equal((await post('{"receivedIds":[]}', other)).status, 200, 'others are not')
  } finally {
    await done()
  }
})
