// node relay/test.mjs : the Worker against an in-memory KV and a fake bridge (no Cloudflare needed).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import worker, { allowedTarget } from './worker.js'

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
bridge.close()
console.log('relay ok')
