// Words given while a permission request is open: they never allow it, with any bridge.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { denyAndTell } from '../src/bridge-client.ts'

const client = (steer: () => Promise<{ turnId: string; steered: boolean }>) => {
  const calls: unknown[][] = []
  return {
    calls,
    approve: async (...a: unknown[]) => (calls.push(['approve', ...a]), { ok: true }) as never,
    steer: async (t: string) => (calls.push(['steer', t]), steer()),
  }
}

test('the command is denied first, then the words go as an instruction', async () => {
  const c = client(async () => ({ turnId: 't1', steered: true }))
  assert.deepEqual(await denyAndTell(c, 'a1', 'yes, but fix the bug first'), { turnId: 't1', steered: true })
  assert.deepEqual(c.calls, [['approve', 'a1', 'deny'], ['steer', 'yes, but fix the bug first']])
})

test('a bot that takes no instruction while it works: denied, and the caller is told the words did not go', async () => {
  const c = client(async () => Promise.reject(new Error('409')))
  assert.equal(await denyAndTell(c, 'a1', 'yes'), null)
  assert.deepEqual(c.calls[0], ['approve', 'a1', 'deny'])
})

test('the denial failed: nothing else is sent', async () => {
  const c = { ...client(async () => ({ turnId: 't1', steered: true })), approve: async () => Promise.reject(new Error('offline')) }
  await assert.rejects(denyAndTell(c, 'a1', 'yes'))
  assert.deepEqual(c.calls, [])
})

test('words go to /approve only for a question with options', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  assert.equal(main.split('client.answerText(').length, 2)
  assert.match(main, /if \(!ui\.approval\.options\?\.length\) \{[\s\S]*?denyAndTell[\s\S]*?\} else \{\s*const r = await client\.answerText\(/)
})
