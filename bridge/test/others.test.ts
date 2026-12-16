// 0.7.2: sessions no bridge bot started, as group cards on the bot list (one per coordinator
// elsewhere, "다른 곳에서 시작된 세션" for leftovers), with the same session actions and no bulk ones.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { OrcaAdapter, OrcaDirectory, type OrcaRunner } from '../src/adapters/orca.ts'
import { BotRegistry, botId, type BotSpec } from '../src/bots.ts'
import { ELSEWHERE, OtherSessions, coordinatorName, fakeGroups, groupId, groupOf, orcaGroups, parseCoordinatorNames } from '../src/others.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { TOKEN } from './helpers.ts'

const MAC = '홍길동의 MacBook Pro'

test('coordinator names: configured name, else the machine; ids are stable and never bot ids', () => {
  const names = parseCoordinatorNames('홍길동의 MacBook Pro=Even2 (Mac); other=Other (PC)')
  assert.equal(coordinatorName(MAC, names), 'Even2 (Mac)', 'a no-break space in coordinatedFrom still matches')
  assert.equal(coordinatorName('집 PC', names), '집 PC')
  assert.equal(coordinatorName(null, names), ELSEWHERE)
  assert.match(groupId(MAC), /^from-[0-9a-f]{8}$/)
  assert.equal(groupId(MAC), groupId(MAC))
  assert.equal(groupId(null), 'elsewhere')
  assert.ok(OtherSessions.isGroupId(groupId(MAC)) && OtherSessions.isGroupId('elsewhere') && !OtherSessions.isGroupId('glass'))
  assert.match(botId('elsewhere', new Set()), /^bot-/, 'a bot never takes a group id')
  assert.match(botId('from 1234abcd', new Set()), /^bot-/)
})

test('groupOf: a coordinator elsewhere gets its group; gone / off bots → elsewhere; Glass and bots keep theirs', () => {
  const tags = new Map([['run_res', 'research'], ['run_old', 'old'], ['run_off', 'offbot']])
  const on = new Set(['glass', 'research'])
  const known = new Set(['glass', 'research', 'old', 'offbot'])
  const w = (runId: string, coordinatedFrom: string | null = null) => ({ dispatchId: 'ctx_1', runId, coordinatedFrom })
  assert.equal(groupOf(w('run_mac', MAC), tags, on, known), '' + `from:홍길동의 MacBook Pro`)
  assert.equal(groupOf(w('run_glass'), tags, on, known), null, 'untagged: Glass')
  assert.equal(groupOf(w('run_res'), tags, on, known), null, 'a bot on the list')
  assert.equal(groupOf(w('run_old'), tags, on, known), 'elsewhere', 'a deleted bot')
  assert.equal(groupOf(w('run_off'), tags, on, known), 'elsewhere', 'a bot that was turned off')
})

test('orca groups: the Mac\'s workers (live first, then finished, named from their task), never Glass\'s', async () => {
  const now = Date.now()
  const agents = [
    { orcaSessionId: 'g1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/srv/glass-home', title: 'Glass' },
    { orcaSessionId: '11111111-1111-1111-1111-111111111111', kind: 'chat', agent: 'claude', state: 'working', worktreeId: 'r::/srv/app', title: '사이트 만들기', lastAssistantMessage: '홈페이지 거의 다 됐어요', updatedAt: String(now - 1000) },
    { orcaSessionId: 'w1', kind: 'terminal', state: 'working', worktreeId: 'r::/ws/a', title: 'Glass 워커', updatedAt: String(now - 2000) },
  ]
  const row = (id: string, run: string, extra: Record<string, unknown>) => ({
    dispatchId: id, taskId: `task_${id}`, runId: run, workerState: 'ready', terminalState: 'active', coordinatedFrom: null,
    resource: { worktreeId: 'r::/srv/app' }, projection: { outcome: 'in_progress', liveness: { verdict: 'live' } }, ...extra,
  })
  const workers = [
    row('ctx_m1', 'run_mac', { coordinatedFrom: MAC, agentTerminalHandle: 'structworker_1', resource: { worktreeId: 'r::/srv/app', endpointIncarnation: 'structured:11111111-1111-1111-1111-111111111111' } }),
    row('ctx_m2', 'run_mac', { coordinatedFrom: MAC, workerState: 'succeeded', terminalState: null, projection: { outcome: 'succeeded', liveness: { verdict: 'exited' } } }),
    row('ctx_g', 'run_glass', { resource: { worktreeId: 'r::/ws/a' } }),
    row('ctx_x', 'run_old', { workerState: 'stopped', terminalState: 'released', projection: { outcome: 'cancelled', liveness: { verdict: 'exited' } } }),
  ]
  const tasks = [
    { id: 'task_ctx_m1', task_title: '사이트 만들기...', spec: '사이트를 만드세요', status: 'dispatched', created_at: '2026-12-16 01:00:00' },
    { id: 'task_ctx_m2', task_title: 'README 줄 수 세기...', spec: 'README 줄 수', status: 'completed', created_at: '2026-12-16 00:00:00', completed_at: '2026-12-16T00:05:00.000Z',
      result: JSON.stringify({ outcome: 'succeeded', subject: 'README 는 228줄', body: 'README.md 는 228줄이에요.' }) },
  ]
  const calls: string[][] = []
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'list') return ok({ agents })
    if (args[1] === 'worker-list') return ok({ workers })
    if (args[1] === 'run-list') return ok({ runs: [{ id: 'run_glass', objective: 'git log test' }, { id: 'run_old', objective: '[bot:old] Old' }, { id: 'run_mac', objective: `Coordinated from ${MAC}` }] })
    if (args[1] === 'task-list') return ok({ tasks: args.includes('run_mac') ? tasks : [] })
    if (args[1] === 'worker-stop' || args[1] === 'worker-release') return ok({ ok: true })
    if (args[0] === 'terminal' && args[1] === 'send') return ok({ ok: true })
    if (args[0] === 'agent' && args[1] === 'send') return ok({ requestId: 'req_1' })
    return { code: 1, stdout: '{"ok":false,"error":{"message":"unexpected"}}', stderr: '' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'others-'))
  const directory = new OrcaDirectory(run)
  const others = new OtherSessions(orcaGroups({
    directory, run, names: parseCoordinatorNames('홍길동의 MacBook Pro=Even2 (Mac)'),
    bots: () => ({ on: new Set(['glass']), known: new Set(['glass', 'old']) }),
  }), join(dir, 'others-dismissed.json'))
  const cards = await others.cards()
  assert.deepEqual(cards.map((c) => [c.id, c.name, c.group, c.state, c.live, c.past]), [
    [groupId(MAC), 'Even2 (Mac)', true, 'working', 1, 1],
    ['elsewhere', ELSEWHERE, true, 'idle', 0, 1],
  ])
  const mac = (await others.get(groupId(MAC)))!
  const list = await mac.sessions()
  assert.deepEqual(list.map((s) => [s.dispatchId, s.name, s.state, s.summary]), [
    ['ctx_m1', '사이트 만들기', 'working', '홈페이지 거의 다 됐어요'],
    ['ctx_m2', 'README 줄 수 세기…', 'done', 'README 는 228줄'],
  ], 'its own agent by endpointIncarnation; a finished one from its task report')
  assert.equal(list[1].text, 'README 는 228줄\n\nREADME.md 는 228줄이에요.')
  assert.ok(list.every((s) => s.dispatchId !== 'ctx_g'), 'Glass\'s worker is not in a group')
  assert.ok(!calls.some((c) => c[0] === 'agent' && (c[1] === 'launch' || c[1] === 'show')), 'a group never opens or resolves a chat')
  // Glass still does not list the Mac's workers.
  writeFileSync(join(dir, 'g'), 'orca_session_id:g1\n')
  const glass = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: join(dir, 'g'), run, directory, owner: { bot: 'glass', isDefault: true, known: () => new Set(['glass', 'old']) } })
  assert.deepEqual((await glass.sessions()).map((s) => s.dispatchId), ['ctx_g'])

  // 직접 지시: typed into its chat. 세션 끄기: worker-stop of that Dispatch only.
  assert.deepEqual(await mac.direct(list[0].id, '모바일도 봐 주세요'), { id: list[0].id, via: 'chat' })
  assert.ok(calls.some((c) => c[0] === 'agent' && c[1] === 'send' && c.includes('orca_session_id:11111111-1111-1111-1111-111111111111')))
  await assert.rejects(mac.direct(list[1].id, '다시'), /입력이 닫혀/, 'no live input and no bot to carry it: refused')
  assert.equal((await mac.closeSession(list[0].id)).action, 'stopped')
  const stops = calls.filter((c) => c[1] === 'worker-stop' || c[1] === 'worker-release')
  assert.deepEqual(stops.map((c) => [c[1], c[3]]), [['worker-stop', 'ctx_m1']])
  // A finished one: off this list only (nothing to release), kept off after a restart.
  assert.equal((await mac.closeSession('ctx_m2')).action, 'dismissed')
  assert.ok(JSON.parse(readFileSync(join(dir, 'others-dismissed.json'), 'utf8')).includes('ctx_m2'))
})

function registry(dir: string, others?: OtherSessions) {
  return new BotRegistry({
    backend: { name: 'fake', prepare: async (b) => b },
    defaultBot: { id: 'glass', name: 'Glass', purpose: '기본 봇' },
    file: join(dir, 'bots.json'),
    others,
    make: (bot: BotSpec) => new TurnManager({ adapter: new FakeAdapter({ stepMs: 2, workers: !!bot.isDefault, botName: bot.name }), botName: bot.name, allowlist: DEFAULT_ALLOWLIST }),
  })
}

test('HTTP: group cards after the bots; ?bot=<group> has sessions, direct and close; no talking, no bulk close', async () => {
  const reg = registry(mkdtempSync(join(tmpdir(), 'others-http-')), new OtherSessions(fakeGroups()))
  const server = createBridgeServer({ registry: reg, token: TOKEN, heartbeatMs: 60_000 })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  try {
    const bots = (await api('GET', '/bots')).json.bots
    assert.deepEqual(bots.map((b: any) => [b.name, !!b.group]), [['Glass', false], ['Even2 (Mac)', true], [ELSEWHERE, true]])
    const mac = bots[1]
    assert.deepEqual([mac.state, mac.live, mac.asks, mac.past], ['answer', 2, 1, 2])
    const q = `?bot=${mac.id}`
    const list = (await api('GET', `/sessions${q}`)).json.sessions
    assert.deepEqual(list.map((s: any) => s.state), ['answer', 'working', 'done', 'done'], 'live first, then finished')
    assert.ok(!list.some((s: any) => s.main), 'a group has no conversation row')
    assert.deepEqual((await api('GET', `/state${q}`)).json, { adapter: 'group', activeTurn: null, pendingApprovals: [] })
    assert.deepEqual((await api('GET', `/turns${q}`)).json, { turns: [] })
    assert.equal((await api('GET', `/summary${q}`)).json.turnId, null)
    for (const [m, p, body] of [['POST', '/turn', { text: 'hi' }], ['POST', '/steer', { text: 'hi' }], ['POST', '/sessions/new', { text: 'x' }], ['POST', '/sessions/close-past', {}],
      ['POST', '/sessions/tell', { id: list[0].id, text: 'x' }], ['GET', '/agent-settings', undefined]] as const) {
      assert.equal((await api(m, p + q, body)).status, 409, `${p} is refused for a group`)
    }
    // 0.7.4: the Mac cannot be reached in the demo: one line why, and talking is refused with it.
    assert.deepEqual(mac.reach, { ok: false, reason: 'Mac 이 이 서버에 연결돼 있지 않아요 (꺼졌거나 반납됨). 세션은 그대로 볼 수 있어요' })
    assert.match((await api('POST', `/turn${q}`, { text: 'hi' })).json.error, /연결돼 있지 않아요/)
    assert.equal(bots[2].reach.ok, false)
    const st = (await api('GET', `/bots/status${q}`)).json
    assert.match(st.lines.join('\n'), /● 브랜드 키트/)
    assert.equal((await api('POST', '/bots/delete', { id: mac.id })).status, 409)
    assert.equal((await api('POST', '/bots/open', { id: mac.id })).json.last, 'glass', 'clients still open in the bot used last')
    const d = await api('POST', `/sessions/direct${q}`, { id: list[1].id, text: '모바일도' })
    assert.deepEqual([d.status, d.json.via], [202, 'terminal'])
    const c = await api('POST', `/sessions/close${q}`, { id: list[1].id })
    assert.deepEqual([c.status, c.json.action], [200, 'stopped'])
    const gone = await api('POST', `/sessions/close${q}`, { id: 'fake-m3' })
    assert.equal(gone.json.action, 'dismissed')
    assert.ok(!(await api('GET', `/sessions${q}`)).json.sessions.some((s: any) => s.id === 'fake-m3'))
    // 0.7.4 봇 끄기 on a group: its live sessions here are stopped, the group stays.
    const off = await api('POST', '/bots/off', { id: mac.id })
    assert.deepEqual([off.status, off.json.stopped, off.json.kept], [200, 1, true])
    assert.ok(!(await api('GET', `/sessions${q}`)).json.sessions.some((s: any) => s.state !== 'done'))
    // Glass is untouched by any of this.
    assert.ok((await api('GET', '/sessions')).json.sessions.some((s: any) => s.main))
    assert.equal((await api('GET', '/sessions?bot=from-00000000')).status, 404)
  } finally {
    await new Promise((r) => server.close(r))
  }
})

test('group reach (0.7.4): from orca bot list — not paired, paired without a shared bot, reachable (send as a question)', async () => {
  const { reachOf } = await import('../src/others.ts')
  const runner = (clients: any[], calls: string[][] = []) => async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'bot') return { code: 0, stdout: JSON.stringify({ ok: true, result: { bots: [], clients } }), stderr: '' }
    return { code: 0, stdout: '{"ok":true}', stderr: '' }
  }
  const r1 = await reachOf('Mac A', runner([]))
  assert.equal(r1.ok, false)
  assert.match(r1.reason!, /^Mac A 이\(가\) 이 서버에 연결돼 있지 않아요 \(꺼졌거나 반납됨\)/)
  const r2 = await reachOf('Mac A', runner([{ name: 'Mac\u00a0A', onClient: 'c-a', bots: [] }]))
  assert.equal(r2.ok, false)
  assert.match(r2.reason!, /내보인 봇이 없어/)
  const calls: string[][] = []
  const r3 = await reachOf('Mac A', runner([{ name: 'Mac A', onClient: 'c-a', bots: [{ name: 'Even2' }] }], calls))
  assert.equal(r3.ok, true)
  await r3.send!('결제 모듈 어떻게 됐어?')
  assert.deepEqual(calls.at(-1)!.slice(0, 7), ['orchestration', 'send', '--to', 'bot:Even2', '--on-client', 'c-a', '--type'])
  assert.ok(calls.at(-1)!.includes('결제 모듈 어떻게 됐어?'))
})
