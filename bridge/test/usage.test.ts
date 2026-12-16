// What is left of the AI accounts (usage.ts): only percentages, windows and reset times get through,
// a read never blocks or fails a request, and a model's own window counts only for that model.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { UsageReader } from '../src/usage.ts'
import type { AgentSettings } from '../src/types.ts'
import type { AddressInfo } from 'node:net'

const now = Date.now()
const week = { windowMinutes: 10080, resetsAt: now + 86_400_000, resetDescription: 'Fri' }
const SECRET = 'owner@example.com'
const limits = {
  claude: { provider: 'claude', status: 'ok', updatedAt: now, error: null, session: null, weekly: { ...week, usedPercent: 94 }, fableWeekly: { ...week, usedPercent: 100 }, usageMetadata: { readingAccount: { accountId: SECRET } } },
  codex: { provider: 'codex', status: 'ok', updatedAt: now, session: { usedPercent: 5, windowMinutes: 300, resetsAt: now + 3600_000 }, weekly: { ...week, usedPercent: 57 }, monthly: null },
  gemini: { provider: 'gemini', status: 'unavailable', updatedAt: 0, session: null, weekly: null },
  kimi: { provider: 'kimi', status: 'ok', updatedAt: now, session: null, weekly: { ...week, usedPercent: null } },
  claudeTarget: { runtime: 'host' }, grokAuthConfigured: false,
}
const answer = (rateLimits: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result: { claude: { accounts: [{ email: SECRET }] }, rateLimits } }), stderr: '' })
const reader = (out: () => unknown, opts = {}) => new UsageReader({ run: (async () => out()) as any, waitMs: 50, ...opts })

test('claude: the weekly window applies, Fable\'s own only to Fable; nothing else of the account is kept', async () => {
  const r = reader(() => answer(limits))
  const opus = (await r.get('claude', ['opus', 'Opus 5.5']))!
  assert.deepEqual(opus.windows.map((w) => [w.kind, w.model, w.left, w.applies]), [['weekly', undefined, 6, true], ['model', 'Fable', 0, false]])
  assert.equal(opus.at, now)
  for (const id of ['fable', 'claude-fable-5-2']) assert.ok((await r.get('claude-code', [id]))!.windows.every((w) => w.applies), id)
  assert.doesNotMatch(JSON.stringify([opus, r]), /example\.com|accountId/)
})

test('codex: its 5-hour and weekly windows; a tool without data has none', async () => {
  const r = reader(() => answer(limits))
  assert.deepEqual((await r.get('codex', ['gpt-5.6-luna']))!.windows.map((w) => [w.kind, w.left, w.minutes]), [['session', 95, 300], ['weekly', 43, 10080]])
  for (const a of ['gemini', 'acp:gemini', 'kimi', 'opencode', 'claudeTarget', 'grokAuthConfigured', 'constructor']) assert.equal(await r.get(a, ['x']), undefined, a)
})

test('a read that fails keeps the last windows with their time; a little left is never 0', async () => {
  const r = reader(() => answer({ claude: { ...limits.claude, status: 'error', error: 'rate limited', updatedAt: now - 3600_000, weekly: { ...week, usedPercent: 99.7 } } }))
  const u = (await r.get('claude', ['opus']))!
  assert.deepEqual([u.at, u.windows[0].left], [now - 3600_000, 1])
})

test('an older Orca, no Orca, broken output, a slow one: no usage, no error, no log; read once a minute', async () => {
  const said: unknown[] = []
  const old = [console.log, console.warn, console.error]
  console.log = console.warn = console.error = (...a) => said.push(a)
  try {
    let n = 0
    for (const out of [
      () => ({ code: 1, stdout: `{"ok":false,"error":{"message":"unknown command ${SECRET}"}}`, stderr: SECRET }),
      () => { throw new Error(`ENOENT ${SECRET}`) },
      () => ({ code: 0, stdout: SECRET, stderr: '' }),
      () => answer(undefined),
      () => new Promise(() => {}),
    ]) {
      const r = reader(() => (n++, out()))
      const t = Date.now()
      assert.equal(await r.get('claude', ['opus']), undefined)
      assert.ok(Date.now() - t < 1000)
    }
    assert.equal(n, 5)
    const r = reader(() => (n++, answer(limits)))
    await Promise.all([r.get('claude', ['opus']), r.get('codex', [])])
    await r.get('claude', ['opus'])
    assert.equal(n, 6, 'cached')
  } finally {
    ;[console.log, console.warn, console.error] = old
  }
  assert.deepEqual(said, [])
})

test('a later failure or a slow refresh answers at once from the cache', async () => {
  let n = 0
  const r = reader(() => (n++ ? new Promise(() => {}) : answer(limits)), { ttlMs: 0, waitMs: 60_000 })
  assert.equal((await r.get('claude', ['opus']))!.windows[0].left, 6)
  assert.equal((await r.get('claude', ['opus']))!.windows[0].left, 6)
  assert.equal(n, 2)
})

test('the settings routes carry usage for the agent that runs; without an agent or data, the settings alone', async () => {
  class A extends FakeAdapter {
    agent: string | undefined = 'claude'
    override async agentSettings(): Promise<AgentSettings> {
      return { ...(await super.agentSettings()), ...(this.agent ? { agent: this.agent } : {}) }
    }
  }
  const adapter = new A({ stepMs: 1 })
  const usage = reader(() => answer(limits))
  const server = createBridgeServer({ manager: new TurnManager({ adapter, allowlist: DEFAULT_ALLOWLIST }), token: 'tok', usage })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const call = async (body?: unknown) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/agent-settings`, {
    method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  })).json() as Promise<AgentSettings>
  try {
    const st = await call()
    assert.equal(st.modelLabel, 'Opus 5.5')
    assert.deepEqual(st.usage!.windows.map((w) => w.applies), [true, false])
    assert.deepEqual((await call({ model: 'fable' })).usage!.windows.map((w) => w.applies), [true, true], 'after a change: the new model\'s')
    assert.doesNotMatch(JSON.stringify(st), /example\.com/)
    for (const a of [undefined, 'hermes']) {
      adapter.agent = a
      const plain = await call()
      assert.equal(plain.usage, undefined)
      assert.ok(plain.modelLabel)
    }
  } finally {
    await new Promise((r) => server.close(r))
  }
})
