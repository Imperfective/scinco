// ACP provider and the agent hub ("+ 새 세션" with agents, folder picker, bots on an agent) against a
// fake ACP agent (test/fixtures/fake-acp.mjs) through the real bridge HTTP API.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { ACP_AGENTS, AcpProvider, pickPermission } from '../src/integrations/acp.ts'
import { AgentHub, permissionWord } from '../src/integrations/hub.ts'
import { disposeProviders, integrationAdapter, setProvider, withAgentBots } from '../src/integrations/index.ts'
import { SessionAdapter } from '../src/integrations/session-adapter.ts'
import { BotRegistry } from '../src/bots.ts'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { startBridge, TOKEN } from './helpers.ts'

const fakeAcp = fileURLToPath(new URL('./fixtures/fake-acp.mjs', import.meta.url))
const spec = (log: string) => ({ ...ACP_AGENTS.find((a) => a.id === 'opencode')!, prepare: undefined, command: fakeAcp, args: [], env: { FAKE_LOG: log } })
const logOf = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const until = async (f: () => Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (await f().catch(() => false)) return
  throw new Error('timed out')
}

test('acp: permission choices map to allow/reject kinds, free labels stay labels', () => {
  const std = [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'aa', name: 'Always', kind: 'allow_always' }, { optionId: 'r', name: 'No', kind: 'reject_once' }]
  assert.equal(pickPermission(std, { choice: 'once' }), 'a')
  assert.equal(pickPermission(std, { choice: 'session' }), 'aa')
  assert.equal(pickPermission(std, { choice: 'deny' }), 'r')
  assert.equal(pickPermission(std, { choice: 'once', option: 'Always' }), 'aa')
  assert.equal(pickPermission([{ optionId: 'x', name: 'Only', kind: 'allow_once' }], { choice: 'deny' }), null)
})

test('acp provider through the bridge: stream, approval, labeled question, model change, stop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scinco-acp-'))
  const log = join(dir, 'log.jsonl')
  const provider = new AcpProvider(spec(log))
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir, sessionFile: join(dir, 'session') }))
  try {
    const t = (await b.api('POST', '/turn', { text: 'deploy it' })).json.turnId
    const evs = await b.events(t, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (ev.options) await b.api('POST', '/approve', { id: ev.id, choice: 'once', option: 'Plan B' })
      else await b.api('POST', '/approve', { id: ev.id, choice: 'session' })
    })
    const asks = evs.filter((e) => e.type === 'approval_request') as any[]
    assert.deepEqual(asks[0].choices, ['once', 'session', 'deny'])
    assert.equal(asks[0].command, 'make deploy')
    assert.deepEqual(asks[1].options, ['Plan A', 'Plan B', 'Neither'])
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.match(done.text, /deploy=a2 plan=p2 model=fast\/low$/)
    assert.equal(readFileSync(join(dir, 'session'), 'utf8').trim(), 'fs-1')
    assert.equal(logOf(log)[0].cwd, realpathSync(dir))

    const st = (await b.api('POST', '/agent-settings', { model: 'smart', effort: 'high' })).json
    assert.deepEqual([st.model, st.effort, st.modelLabel, st.efforts], ['smart', 'high', 'Smart 2', ['low', 'high']])
    const t2 = (await b.api('POST', '/turn', { text: 'go slow' })).json.turnId
    const evs2 = await b.events(t2, async (ev) => {
      if (ev.type === 'delta') await b.api('POST', '/stop')
    })
    assert.equal((evs2.at(-1) as any).status, 'cancelled')
    assert.ok(logOf(log).some((m) => m.method === 'session/cancel'))
  } finally {
    await b.close()
    await provider.dispose()
  }
})

test('agent hub: folders, "+ 새 세션" with an agent on any bot, answers by 직접 지시, close', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'scinco-hub-')))
  const outside = dirname(root)
  for (const d of ['alpha', 'beta/inner', '.hidden']) mkdirSync(join(root, d), { recursive: true })
  const log = join(root, 'log.jsonl')
  setProvider('acp:opencode', new AcpProvider(spec(log)))
  const hub = new AgentHub({ roots: [root], recentFile: join(root, 'recent.json'), allowlist: DEFAULT_ALLOWLIST })
  const b = await startBridge(hub.wrap('glass', new FakeAdapter({ stepMs: 1, workers: false })))
  // startBridge has no hub routes: a second server on the same manager does.
  const server = createBridgeServer({ manager: b.manager, token: TOKEN, heartbeatMs: 60_000, agents: hub })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  try {
    const top = (await api('GET', '/folders')).json
    assert.deepEqual([top.path, top.recent, top.roots], [null, [], [root]])
    const ls = (await api('GET', `/folders?path=${encodeURIComponent(root)}`)).json
    assert.deepEqual(ls.dirs.map((d: any) => d.name), ['alpha', 'beta'])
    assert.equal(ls.parent, null)
    assert.equal((await api('GET', `/folders?path=${encodeURIComponent(join(root, 'beta'))}`)).json.parent, root)
    assert.equal((await api('GET', `/folders?path=${encodeURIComponent(outside)}`)).status, 403)
    assert.equal((await api('POST', '/sessions/start', { agent: 'acp:opencode', cwd: outside, text: 'x' })).status, 403)
    assert.equal((await api('POST', '/sessions/start', { agent: 'nope', cwd: root, text: 'x' })).status, 400)

    const id = (await api('POST', '/sessions/start', { agent: 'acp:opencode', cwd: join(root, 'alpha'), text: 'deploy alpha' })).json.id
    assert.equal(id, 'fs-1')
    const row = async () => (await api('GET', '/sessions')).json.sessions.find((s: any) => s.id === id)
    await until(async () => (await row())?.state === 'answer')
    let r = await row()
    assert.equal(r.name, 'alpha · OpenCode')
    assert.equal(r.dispatchId, id)
    assert.match(r.text, /확인 필요: Run make deploy\n- 허용\n- 이 세션 동안 허용\n- 거부$/)
    assert.equal((await api('POST', '/sessions/direct', { id, text: '음 글쎄' })).status, 409)
    assert.equal((await api('POST', '/sessions/direct', { id, text: '거부' })).status, 202)
    await until(async () => /Which plan/.test((await row())?.text ?? ''))
    assert.match((await row()).text, /- Plan A\n- Plan B\n- Neither$/)
    await api('POST', '/sessions/direct', { id, text: '확인 응답: Plan A' })
    await until(async () => (await row())?.state === 'done')
    r = await row()
    assert.match(r.text, /deploy=r1 plan=p1/)
    assert.deepEqual((await api('GET', '/folders')).json.recent.map((x: any) => [x.path, x.agent]), [[join(root, 'alpha'), 'acp:opencode']])
    // A follow-up through 직접 지시 is a new message to the same session.
    await api('POST', '/sessions/direct', { id, text: 'go slow' })
    await until(async () => (await row())?.state === 'working')
    assert.equal((await api('POST', '/sessions/close', { id })).json.action, 'stopped')
    assert.equal(await row(), undefined)
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    await b.close()
    await hub.dispose()
    await disposeProviders()
  }
})

test('bots on an agent: POST /bots {agent, folder} runs the bot there, card shows the agent', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'scinco-bots-')))
  mkdirSync(join(root, 'proj'))
  const log = join(root, 'log.jsonl')
  setProvider('acp:opencode', new AcpProvider(spec(log)))
  const hub = new AgentHub({ roots: [root] })
  const env = { AGENT_BOTS_DIR: join(root, 'bots') }
  const registry = new BotRegistry({
    backend: withAgentBots({ name: 'fake', prepare: async (bt) => bt, firstMessage: (bt) => `hi ${bt.name}` }, env),
    defaultBot: { id: 'glass', name: 'Glass', purpose: '' },
    make: (bot) => new TurnManager({
      adapter: hub.wrap(bot.id, bot.provider ? integrationAdapter(bot.provider, bot, env, join(root, `session-${bot.id}`)) : new FakeAdapter({ stepMs: 1, workers: false })),
      allowlist: DEFAULT_ALLOWLIST, botName: bot.name,
    }),
  })
  const server = createBridgeServer({ registry, token: TOKEN, heartbeatMs: 60_000, agents: hub })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  try {
    assert.equal((await api('POST', '/bots', { name: 'Ops', purpose: 'deploys', agent: 'acp:opencode', folder: dirname(root) })).status, 403)
    const made = (await api('POST', '/bots', { name: 'Ops', purpose: 'deploys', agent: 'acp:opencode', folder: join(root, 'proj') })).json
    assert.equal(made.bot.provider, 'acp:opencode')
    assert.equal(made.bot.folder, join(root, 'proj'))
    assert.equal(made.bot.home, undefined) // a chosen project folder is never the bot's (trashable) home
    await until(async () => logOf(log).some((m) => m.method === 'session/prompt'))
    const first = logOf(log)
    assert.equal(first[0].cwd, join(root, 'proj'))
    assert.match(first.find((m) => m.method === 'session/prompt').params.prompt[0].text, /^너는 "Ops" 봇이야/)
    const card = (await api('GET', '/bots')).json.bots.find((x: any) => x.id === made.bot.id)
    assert.equal(card.agent, 'acp:opencode')
    // Without an agent the base backend makes it, as before.
    assert.equal((await api('POST', '/bots', { name: 'Plain', purpose: 'chat' })).json.bot.provider, undefined)
  } finally {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    await hub.dispose()
    await disposeProviders()
  }
})

test('a permission request of a session: only a whole yes allows', () => {
  for (const t of ['허용', '1. 허용', '네', '네.', '좋아요', 'Yes', 'OK!']) assert.equal(permissionWord(t), 'once', t)
  for (const t of ['거부', '3. 거부', '허용하지 마', '아니 하지 마', "don't allow", 'do not approve it', 'No']) assert.equal(permissionWord(t), 'deny', t)
  for (const t of ['네트워크 오류부터 고쳐', '응답이 느려', '허용 목록을 보여 줘', 'look at the token first', 'ok but wait', '']) assert.equal(permissionWord(t), '', t)
})
