// The packed app runs from the Even app's own loopback origin: it must still reach the real bridge.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_BRIDGE, isLocal, pickBridgeUrl } from '../src/settings.ts'

test('a packed app on a loopback origin uses the production bridge, and drops a saved loopback URL', () => {
  assert.equal(pickBridgeUrl({ origin: 'http://127.0.0.1:25955' }), DEFAULT_BRIDGE)
  assert.equal(pickBridgeUrl({ saved: 'http://127.0.0.1:25955', origin: 'http://127.0.0.1:25955' }), DEFAULT_BRIDGE)
  assert.equal(pickBridgeUrl({ saved: 'http://localhost:5173/', origin: 'file://' }), DEFAULT_BRIDGE)
  assert.equal(pickBridgeUrl({ saved: 'http://192.168.0.7:8787' }), DEFAULT_BRIDGE)
  assert.equal(pickBridgeUrl({ origin: DEFAULT_BRIDGE }), DEFAULT_BRIDGE)
  assert.equal(pickBridgeUrl({ saved: 'https://other.example.com/' }), 'https://other.example.com', 'a real saved URL stays')
  assert.equal(pickBridgeUrl({ param: 'http://127.0.0.1:8787', saved: 'https://x.example' }), 'http://127.0.0.1:8787', 'explicit ?bridge= wins (dev)')
  for (const u of ['http://[::1]:1', 'http://10.0.0.2', 'http://172.20.1.1', 'file:///a', 'nonsense', 'http://pi.local']) assert.ok(isLocal(u), u)
  assert.ok(!isLocal(DEFAULT_BRIDGE))
})

test('public: the PC address the phone types', async () => {
  const { resolveAddress } = await import('../src/settings.ts')
  const relay = 'https://relay.example'
  assert.deepEqual(resolveAddress(' ABCD-efgh-jkmn ', relay), { url: 'https://relay.example/b/abcd-efgh-jkmn', id: 'abcd-efgh-jkmn' })
  assert.equal(resolveAddress('abcd-efgh-jkmn', ''), null, 'no relay configured')
  assert.deepEqual(resolveAddress('seasonal-deck-org-unless', relay), { url: 'https://seasonal-deck-org-unless.trycloudflare.com' })
  assert.deepEqual(resolveAddress('https://seasonal-deck-org-unless.trycloudflare.com/', relay), { url: 'https://seasonal-deck-org-unless.trycloudflare.com' })
  assert.deepEqual(resolveAddress('https://glass.my-home.net', relay), { url: 'https://glass.my-home.net' })
  assert.equal(resolveAddress('http://glass.my-home.net', relay), null, 'no plain http outside the LAN')
  assert.equal(resolveAddress('hello world!', relay), null)
})
