// Public edition: the TCP port (what the tunnel reaches) is never "local", the master token works only
// on the admin socket, pairing returns the bridge id, the relay passes the phone's address.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { Devices } from '../src/devices.ts'
import { WIN } from '../src/platform.ts'
import { Tunnel, urlFromLog } from '../src/tunnel.ts'
import type { AdminFlag } from '../src/guard.ts'

const MASTER = 'master-token-xyz'

async function start() {
  const manager = new TurnManager({ adapter: new FakeAdapter({ stepMs: 1 }), allowlist: [] })
  const devices = new Devices({ master: MASTER, legacy: false })
  const server = createBridgeServer({ manager, token: MASTER, devices, adminSocketOnly: true, bridgeId: 'abcd-efgh-jkmn', relayKey: 'k'.repeat(32), heartbeatMs: 60_000 })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const sock = WIN ? `\\\\.\\pipe\\og-${process.pid}-${Date.now()}` : join(mkdtempSync(join(tmpdir(), 'og-')), 'admin.sock')
  const admin = createServer((req, res) => {
    ;(req as AdminFlag).orcaGlassAdmin = true
    server.emit('request', req, res)
  })
  await new Promise<void>((r) => admin.listen(sock, r))
  const viaSocket = (method: string, path: string, token: string) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const req = request({ socketPath: sock, method, path, headers: { authorization: `Bearer ${token}` } }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode!, json: JSON.parse(b || '{}') }))
    })
    req.on('error', reject)
    req.end()
  })
  return { base, viaSocket, close: () => { server.close(); admin.close() } }
}

test('public: master token only on the admin socket; pairing gives the bridge id; the relay passes the phone IP', async () => {
  const b = await start()
  try {
    const h = await (await fetch(b.base + '/healthz')).json()
    assert.deepEqual(h, { ok: true, bridge: 'abcd-efgh-jkmn' })
    // From the tunnel port the master token is refused, even without proxy headers.
    assert.equal((await fetch(b.base + '/bots', { headers: { authorization: `Bearer ${MASTER}` } })).status, 401)
    const code = await b.viaSocket('POST', '/pair', MASTER)
    assert.equal(code.status, 200)
    assert.match(code.json.code, /^\d{6}$/)
    const devs = await b.viaSocket('GET', '/devices', MASTER)
    assert.deepEqual(devs.json.devices, [], 'no shared-token "기존 기기" entry')
    const claim = await fetch(b.base + '/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.json.code }) })
    const got = await claim.json() as any
    assert.equal(got.bridge, 'abcd-efgh-jkmn')
    assert.match(got.token, /^g2d_/)
    assert.equal((await fetch(b.base + '/bots', { headers: { authorization: `Bearer ${got.token}` } })).status, 200)
    // A paired phone may make codes too (0.7.1), the tunnel port never counts as the terminal.
    const wrong = (ip: string, key?: string) => fetch(b.base + '/pair/claim', { method: 'POST', headers: { 'content-type': 'application/json', 'x-orca-relay-client': ip, ...(key ? { 'x-orca-relay-key': key } : {}) }, body: JSON.stringify({ code: '000000' }) })
    // Five wrong codes from one phone behind the relay lock that phone, not another one.
    for (let i = 0; i < 5; i++) await wrong('198.51.100.1', 'k'.repeat(32))
    assert.equal((await wrong('198.51.100.1', 'k'.repeat(32))).status, 429)
    assert.equal((await wrong('198.51.100.2', 'k'.repeat(32))).status, 403, 'another phone behind the relay is not locked')
    // Without the relay key the header is ignored (the caller's own address counts).
    assert.notEqual((await wrong('198.51.100.9', 'nope')).status, 0)
  } finally {
    b.close()
  }
})

test('tunnel: URL from cloudflared metrics or log; registers with the relay on change', async () => {
  assert.equal(urlFromLog('INF |  https://old-one-two-three.trycloudflare.com  |\n... https://new-four-five-six.trycloudflare.com'), 'https://new-four-five-six.trycloudflare.com')
  let host = 'alpha-beta-gamma-delta.trycloudflare.com'
  const posts: any[] = []
  const fake = (async (url: string, init?: RequestInit) => {
    if (url.endsWith('/quicktunnel')) return new Response(JSON.stringify({ hostname: host }))
    posts.push(JSON.parse(String(init?.body)))
    return new Response('{"ok":true}')
  }) as typeof fetch
  const dir = mkdtempSync(join(tmpdir(), 'og-'))
  const t = new Tunnel({ metrics: '127.0.0.1:1', stateFile: join(dir, 'tunnel.json'), relay: { base: 'https://relay.example', id: 'abcd', secret: 's', key: 'k' }, fetch: fake, logLine: () => {} })
  assert.equal((await t.check()).url, 'https://alpha-beta-gamma-delta.trycloudflare.com')
  await t.check()
  assert.equal(posts.length, 1, 'same URL: no new registration within 10 minutes')
  host = 'other-words-here-now.trycloudflare.com'
  await t.check()
  assert.equal(posts.length, 2)
  assert.deepEqual(posts[1], { id: 'abcd', url: 'https://other-words-here-now.trycloudflare.com', secret: 's', key: 'k' })
  assert.ok(t.state.relay?.registered)
})

test('long poll: events after `since` as JSON, as soon as there are some; closed turns answer at once', async () => {
  const manager = new TurnManager({ adapter: new FakeAdapter({ stepMs: 30 }), allowlist: [] })
  const devices = new Devices({ master: MASTER, legacy: false })
  const server = createBridgeServer({ manager, token: MASTER, devices, heartbeatMs: 60_000 })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const tok = devices.issue({ name: 't' }).token
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }
  try {
    const { turnId } = await (await fetch(base + '/turn', { method: 'POST', headers: H, body: JSON.stringify({ text: 'hello' }) })).json() as any
    let since = 0
    const seen: string[] = []
    for (let i = 0; i < 200 && !seen.includes('done'); i++) {
      const r = await (await fetch(`${base}/events?turn=${turnId}&since=${since}&wait=5`, { headers: H })).json() as any
      for (const ev of r.events) {
        seen.push(ev.type)
        since = ev.seq
        // The fake adapter asks for an approval on the way: answer it like the glasses would.
        if (ev.type === 'approval_request') await fetch(base + '/approve', { method: 'POST', headers: H, body: JSON.stringify({ id: ev.id, choice: 'once' }) })
      }
    }
    assert.ok(seen.includes('delta') && seen.at(-1) === 'done', seen.join(','))
    const t0 = Date.now()
    const after = await (await fetch(`${base}/events?turn=${turnId}&since=${since}&wait=5`, { headers: H })).json() as any
    assert.deepEqual(after.events, [])
    assert.equal(after.closed, true)
    assert.ok(Date.now() - t0 < 1000, 'a finished turn does not hold the poll')
  } finally {
    server.close()
  }
})
