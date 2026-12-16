// Backend adapters against stand-ins: a mock hermes api_server speaking the real wire format
// (gateway/platforms/api_server_runs.py) and a fake orca CLI runner.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { HermesAdapter } from '../src/adapters/hermes.ts'
import { OrcaAdapter, type OrcaRunner } from '../src/adapters/orca.ts'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startBridge } from './helpers.ts'

function mockHermes(key: string) {
  const calls: Array<{ path: string; body: any; auth?: string }> = []
  let approve: ((choice: string) => void) | null = null
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    const body = raw ? JSON.parse(raw) : undefined
    calls.push({ path: req.url!, body, auth: req.headers.authorization })
    if (req.headers.authorization !== `Bearer ${key}`) return void res.writeHead(401).end('{}')
    const frame = (seq: number, data: object) =>
      res.write(`id: ${seq}\ndata: ${JSON.stringify({ run_id: 'run_1', timestamp: 1, ...data })}\n\n`)
    if (req.url === '/v1/runs') return void res.writeHead(202, { 'content-type': 'application/json' }).end('{"run_id":"run_1","status":"started"}')
    if (req.url === '/v1/runs/run_1/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      frame(1, { event: 'message.delta', delta: 'Looking. ' })
      frame(2, { event: 'tool.started', tool: 'terminal', preview: 'npm test' })
      frame(3, { event: 'approval.request', command: 'git status', description: 'look at the changes', choices: ['once', 'session', 'deny'], request_id: 'req-a' })
      await new Promise<string>((r) => (approve = r))
      frame(4, { event: 'tool.completed', tool: 'terminal', preview: '5 passed, 1 failed' })
      frame(5, { event: 'approval.request', command: 'git push --force', description: 'force push', choices: ['once', 'deny'], request_id: 'req-b' })
      const second = await new Promise<string>((r) => (approve = r))
      frame(6, { event: 'run.completed', output: `Done (${second}).` })
      return void res.end()
    }
    if (req.url === '/v1/runs/run_1/approval') {
      approve?.(body.choice)
      return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"object":"hermes.run.approval_response"}')
    }
    res.writeHead(404).end('{}')
  })
  return { server, calls }
}

test('hermes adapter: runs, SSE translation, request_id-scoped approvals, auto-approve via policy', async () => {
  const h = mockHermes('k1')
  await new Promise<void>((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(h.server.address() as AddressInfo).port}`
  const b = await startBridge(new HermesAdapter({ baseUrl: url, apiKey: 'k1', sessionId: 'glasses' }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'fix it' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: 'deny' })
    })
    assert.deepEqual(h.calls.find((c) => c.path === '/v1/runs')?.body, { input: 'fix it', session_id: 'glasses' })
    const approvals = h.calls.filter((c) => c.path.endsWith('/approval')).map((c) => c.body)
    assert.deepEqual(approvals, [
      { choice: 'once', request_id: 'req-a' }, // git status only reads: answered by the bridge
      { choice: 'deny', request_id: 'req-b' }, // force push: the owner said no
    ])
    const asked = evs.filter((e) => e.type === 'approval_request') as any[]
    assert.deepEqual(asked.map((a) => a.id), ['req-b'])
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.equal(done.text, 'Done (deny).')
    assert.deepEqual((await b.api('GET', '/summary')).json.tests, { passed: 5, failed: 1 })
  } finally {
    await b.close()
    h.server.close()
  }
})

/**
 * Scripted stand-in for the orca CLI: one chat whose transcript grows as it answers. Each send
 * gets the next scripted reply; `agent wait` reports done once that reply is in the transcript.
 */
function fakeOrca(replies: string[], opts: { deadSession?: string } = {}) {
  const calls: string[][] = []
  const entries: any[] = [{ kind: 'message', role: 'assistant', text: 'older turn' }]
  let sends = 0
  let answered = 0
  let state = 'done'
  let launches = 0
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ id: 'rpc-1', ok: true, result }), stderr: '' })
    const fail = (message: string) => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { message } }), stderr: '' })
    const [a, b] = args
    const session = args[2]
    if (a === 'agent' && b === 'show') {
      if (opts.deadSession && session === opts.deadSession) return ok({ places: [] })
      return ok({ places: [{ state }] })
    }
    if (a === 'agent' && b === 'list') return ok({ agents: [] })
    if (a === 'agent' && b === 'launch') {
      launches++
      return ok({ outcome: { kind: 'chat', orcaSessionId: `22222222-0000-0000-0000-00000000000${launches}` } })
    }
    if (a === 'bot' && b === 'chats') return ok({ chats: [{ chatId: 'chat:9', title: 'Home Chat', orcaSessionId: '11111111-2222-3333-4444-555555555555' }] })
    if (a === 'agent' && b === 'send') {
      if (opts.deadSession && session === opts.deadSession) return fail('chat not found')
      if (args.includes('--now')) return ok({ requestId: 'req-stop' })
      sends++
      entries.push({ kind: 'message', role: 'user', text: args[3] })
      state = 'working'
      return ok({ requestId: `req-${sends}`, status: 'accepted' })
    }
    if (a === 'agent' && b === 'read') {
      if (answered < sends) {
        entries.push({ kind: 'tool', name: 'Bash', state: 'completed' }, { kind: 'message', role: 'assistant', text: replies[answered] })
        answered++
        state = 'done'
      }
      return ok({ entries: entries.slice(-100) })
    }
    if (a === 'agent' && b === 'wait') {
      const n = Number(args[2].split('-')[1])
      if (answered < n) {
        await new Promise((r) => setTimeout(r, 5))
        return { code: 2, stdout: JSON.stringify({ ok: true, result: { status: 'timed_out' } }), stderr: '' }
      }
      return ok({ status: 'done', outcome: 'success' })
    }
    return fail('unexpected')
  }
  /** A message the chat writes on its own (e.g. after a worker reports). */
  const push = (text: string) => entries.push({ kind: 'message', role: 'assistant', text })
  return { run, calls, launches: () => launches, push }
}

const CONFIRM_REPLY = [
  'glass-home 에 README.md, CLAUDE.md 가 있습니다.',
  '',
  '확인 필요: 테스트 파일을 지울까요?',
  '- 지우기',
  '- 백업 후 지우기',
  '- 그대로 두기',
  '명령: rm -rf tests/tmp',
].join('\n')

test('orca adapter: "확인 필요:" reply becomes a confirm prompt; the chosen option goes back to the same chat', async () => {
  const o = fakeOrca([CONFIRM_REPLY, '백업하고 지웠습니다. 3 passed, 0 failed.'])
  const b = await startBridge(new OrcaAdapter({ target: 'bot:coder', run: o.run, pollMs: 2, waitTimeoutS: 1 }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'tests/tmp 정리해' })).json.turnId
    const evs = await b.events(turnId, async (ev: any) => {
      if (ev.type === 'approval_request') {
        assert.equal((await b.api('POST', '/approve', { id: ev.id, option: '없는 선택' })).status, 400)
        assert.equal((await b.api('POST', '/approve', { id: ev.id, option: '백업 후 지우기' })).status, 200)
      }
    })
    const asked = evs.find((e) => e.type === 'approval_request') as any
    assert.equal(asked.summary, '테스트 파일을 지울까요?')
    assert.deepEqual(asked.options, ['지우기', '백업 후 지우기', '그대로 두기'])
    assert.equal(asked.command, 'rm -rf tests/tmp')
    assert.ok(!asked.answerElsewhere)
    // Dangerous command, but it is the bot's own question: the owner answered, not the policy.
    assert.equal((evs.find((e) => e.type === 'approval_resolved') as any).by, 'user')
    const sends = o.calls.filter((c) => c[0] === 'agent' && c[1] === 'send').map((c) => [c[2], c[3]])
    assert.deepEqual(sends, [
      ['orca_session_id:11111111-2222-3333-4444-555555555555', 'tests/tmp 정리해'],
      ['orca_session_id:11111111-2222-3333-4444-555555555555', '확인 응답: 백업 후 지우기'],
    ])
    const deltas = evs.filter((e) => e.type === 'delta').map((e: any) => e.text).join('')
    assert.match(deltas, /README\.md/, 'the text before the confirm block is streamed')
    assert.doesNotMatch(deltas, /확인 필요/, 'the confirm block itself is the prompt, not transcript')
    assert.doesNotMatch(deltas, /older turn/)
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.match(done.text, /백업하고/)
    assert.deepEqual((await b.api('GET', '/summary')).json.tests, { passed: 3, failed: 0 })
  } finally {
    await b.close()
  }
})

test('orca adapter: double tap answers the last option; stop while asking cancels without sending', async () => {
  const o = fakeOrca([CONFIRM_REPLY, '그대로 뒀습니다.'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1 }))
  try {
    const t1 = (await b.api('POST', '/turn', { text: 'a' })).json.turnId
    await b.events(t1, async (ev: any) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: 'deny' })
    })
    assert.ok(o.calls.some((c) => c[1] === 'send' && c[3] === '확인 응답: 그대로 두기'))
    assert.ok(!o.calls.some((c) => c[0] === 'bot'), 'session: target needs no bot lookup')

    const o2 = fakeOrca([CONFIRM_REPLY])
    const b2 = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o2.run, pollMs: 2, waitTimeoutS: 1 }))
    const t2 = (await b2.api('POST', '/turn', { text: 'b' })).json.turnId
    const evs = await b2.events(t2, async (ev: any) => {
      if (ev.type === 'approval_request') await b2.api('POST', '/stop')
    })
    assert.equal((evs.at(-1) as any).status, 'cancelled')
    assert.equal(o2.calls.filter((c) => c[1] === 'send').length, 1, 'no answer and no --now steer sent')
    await b2.close()
  } finally {
    await b.close()
  }
})

test('orca adapter home: launches a chat in the folder, remembers it, relaunches when it died', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'glass-'))
  const file = join(dir, 'session')
  writeFileSync(file, 'orca_session_id:99999999-0000-0000-0000-000000000000\n')
  const o = fakeOrca(['목록: a, b', '두 번째 답'], { deadSession: 'orca_session_id:99999999-0000-0000-0000-000000000000' })
  const adapter = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: file, run: o.run, pollMs: 2, waitTimeoutS: 1 })
  const b = await startBridge(adapter)
  try {
    const t1 = (await b.api('POST', '/turn', { text: '파일 목록' })).json.turnId
    const evs = await b.events(t1)
    assert.equal((evs.at(-1) as any).text, '목록: a, b')
    const launch = o.calls.find((c) => c[1] === 'launch')!
    assert.deepEqual(launch.slice(0, 8), ['agent', 'launch', '--agent', 'claude', '--worktree', 'path:/srv/glass-home', '--surface', 'chat'])
    assert.equal(readFileSync(file, 'utf8').trim(), 'orca_session_id:22222222-0000-0000-0000-000000000001')
    const t2 = (await b.api('POST', '/turn', { text: '또' })).json.turnId
    await b.events(t2)
    assert.equal(o.launches(), 1, 'a live session is reused, not relaunched')
  } finally {
    await b.close()
  }
})

test('orca adapter: replies outside bridge turns (worker reports) become notice turns, once', async () => {
  const o = fakeOrca(['워커를 시작했습니다.'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1, watchMs: 5 }))
  try {
    const t1 = (await b.api('POST', '/turn', { text: '워커로 해줘' })).json.turnId
    await b.events(t1)
    o.push('워커가 끝났습니다: 012cba5')
    let turns: any[] = []
    for (let i = 0; i < 200 && turns.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 5))
      turns = (await b.api('GET', '/turns')).json.turns
    }
    assert.equal(turns.length, 2)
    assert.equal(turns[1].prompt, '(Glass 알림)')
    assert.match((await b.api('GET', `/summary?turn=${turns[1].turnId}`)).json.headline, /012cba5/)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal((await b.api('GET', '/turns')).json.turns.length, 2, 'the same message is not published twice, and the turn reply is never a notice')
  } finally {
    await b.close()
  }
})

test('orca adapter: a free-form numbered question becomes buttons; the option text goes back plain', async () => {
  const free = '테스트 58개가 통과했습니다.\n\n어떻게 진행할까요?\n1. main에 바로 머지 (추천)\n2. PR만 만들기\n3. 보류'
  const o = fakeOrca([free, 'PR을 만들었습니다.'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1 }))
  try {
    const t = (await b.api('POST', '/turn', { text: '정리해' })).json.turnId
    const evs = await b.events(t, async (ev: any) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, option: 'PR만 만들기' })
    })
    const asked = evs.find((e) => e.type === 'approval_request') as any
    assert.deepEqual([asked.summary, asked.options, asked.recommended, asked.soft], ['어떻게 진행할까요?', ['main에 바로 머지', 'PR만 만들기', '보류'], 0, true])
    assert.ok(o.calls.some((c) => c[1] === 'send' && c[3] === 'PR만 만들기'), 'plain option text, no "확인 응답:"')
    assert.match((evs.at(-1) as any).text, /PR을 만들었습니다/)
  } finally {
    await b.close()
  }
})

test('orca adapter: an unanswered free-form question ends the turn quietly (nothing sent)', async () => {
  const o = fakeOrca(['빌드가 끝났습니다. 바로 배포할까요?'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1 }), { approvalTimeoutMs: 30 })
  try {
    const t = (await b.api('POST', '/turn', { text: '빌드해' })).json.turnId
    const evs = await b.events(t)
    assert.deepEqual((evs.find((e) => e.type === 'approval_request') as any).options, ['네', '아니요'])
    assert.equal((evs.find((e) => e.type === 'approval_resolved') as any).by, 'timeout')
    assert.equal((evs.at(-1) as any).status, 'completed')
    assert.equal(o.calls.filter((c) => c[1] === 'send').length, 1, 'no answer sent for the owner')
  } finally {
    await b.close()
  }
})

test('notice question: Glass asks outside a turn -> buttons; the answer starts a new turn', async () => {
  const o = fakeOrca(['워커를 시작했습니다.', '합쳤습니다.'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1, watchMs: 5 }))
  try {
    await b.events((await b.api('POST', '/turn', { text: '워커로 해줘' })).json.turnId)
    o.push('두 기능을 한 브랜치로 합쳤습니다.\n\n확인 필요: main에 반영할까요?\n- 진행 (추천)\n- main 합치기만\n- 취소/보류\n명령: git merge x')
    let st: any = {}
    for (let i = 0; i < 200 && !st.activeTurn; i++) {
      await new Promise((r) => setTimeout(r, 5))
      st = (await b.api('GET', '/state')).json
    }
    assert.ok(st.activeTurn, 'the notice question stays open')
    const ask = st.pendingApprovals[0]
    assert.deepEqual([ask.summary, ask.options, ask.recommended], ['main에 반영할까요?', ['진행', 'main 합치기만', '취소/보류'], 0])
    const main = (await b.api('GET', '/sessions')).json.sessions.find((s: any) => s.main)
    assert.deepEqual([main.state, main.summary], ['answer', 'main에 반영할까요?'])
    const r = (await b.api('POST', '/approve', { id: ask.id, option: 'main 합치기만' })).json
    assert.notEqual(r.turnId, st.activeTurn, 'the answer runs as a new turn')
    const evs = await b.events(r.turnId)
    assert.match((evs.at(-1) as any).text, /합쳤습니다/)
    assert.ok(o.calls.some((c) => c[1] === 'send' && c[3] === '확인 응답: main 합치기만'))
    const notice = await b.events(st.activeTurn)
    assert.equal((notice.at(-1) as any).type, 'done', 'the notice itself is closed')
    // A new request instead of an answer dismisses an open notice question.
    o.push('끝났습니다. 바로 커밋할까요?')
    for (let i = 0; i < 200 && !(await b.api('GET', '/state')).json.activeTurn; i++) await new Promise((r) => setTimeout(r, 5))
    assert.equal((await b.api('POST', '/turn', { text: '다른 일' })).status, 202)
  } finally {
    await b.close()
  }
})

test('bridge restart: an unanswered "확인 필요:" at the end of the chat is shown again; an answered one is not', async () => {
  const ask = '정리했습니다.\n\n확인 필요: main에 반영할까요?\n- 진행 (추천)\n- 취소/보류'
  for (const [entries, open] of [
    [[{ kind: 'message', role: 'assistant', text: ask }, { kind: 'tool', name: 'Bash', state: 'completed' }], true],
    [[{ kind: 'message', role: 'assistant', text: ask }, { kind: 'message', role: 'user', text: '확인 응답: 진행' }], false],
    [[{ kind: 'message', role: 'assistant', text: '끝났습니다.' }], false],
  ] as const) {
    const run: OrcaRunner = async (args) => ({
      code: 0, stderr: '',
      stdout: JSON.stringify({ ok: true, result: args[1] === 'read' ? { entries } : { places: [{ state: 'done' }], agents: [] } }),
    })
    const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run, watchMs: 5 }))
    try {
      await new Promise((r) => setTimeout(r, 60))
      const st = (await b.api('GET', '/state')).json
      assert.equal(!!st.activeTurn, open)
      if (open) assert.deepEqual(st.pendingApprovals[0].options, ['진행', '취소/보류'])
      assert.equal((await b.api('GET', '/turns')).json.turns.length, open ? 1 : 0, 'nothing older is replayed')
    } finally {
      await b.close()
    }
  }
})

test('a finished turn that ends on an unanswered question stays 답변 필요 with its buttons (not a result)', async () => {
  const o = fakeOrca(['빌드가 끝났습니다. 바로 배포할까요?', '배포했습니다.'])
  const b = await startBridge(new OrcaAdapter({ target: 'session:11111111-2222-3333-4444-555555555555', run: o.run, pollMs: 2, waitTimeoutS: 1 }), { approvalTimeoutMs: 300 })
  try {
    const t = (await b.api('POST', '/turn', { text: '빌드해' })).json.turnId
    assert.equal((await b.events(t)).at(-1)!.type, 'done')
    let st: any = {}
    st = (await b.api('GET', '/state')).json
    assert.ok(st.activeTurn && st.activeTurn !== t, 'reopened as an open Glass question')
    assert.deepEqual(st.pendingApprovals[0].options, ['네', '아니요'])
    const main = (await b.api('GET', '/sessions')).json.sessions.find((s: any) => s.main)
    assert.deepEqual([main.state, main.summary], ['answer', '바로 배포할까요?'])
    const r = (await b.api('POST', '/approve', { id: st.pendingApprovals[0].id, option: '네' })).json
    assert.match(((await b.events(r.turnId)).at(-1) as any).text, /배포했습니다/)
    assert.ok(o.calls.some((c) => c[1] === 'send' && c[3] === '네'))
  } finally {
    await b.close()
  }
})

test('orca adapter sessions: Glass workers from worker-list (not the MacBook\'s), stop = worker-stop / worker-release of that Dispatch only', async () => {
  const calls: string[][] = []
  const now = Date.now()
  const agents = [
    { orcaSessionId: 'g1', kind: 'chat', agent: 'claude', state: 'done', repo: 'glass-home', worktreeId: 'r::/srv/glass-home', title: 'Glass' },
    { orcaSessionId: 'w1', kind: 'terminal', state: 'working', repo: 'app', worktreeId: 'r::/ws/app/a', title: '결제 리팩터링', updatedAt: String(now - 1000), lastAssistantMessage: '시작\n[2/5] 테스트 작성 중' },
    { orcaSessionId: 'w2', kind: 'terminal', state: 'done', repo: 'app', worktreeId: 'r::/ws/app/b', title: 'README', updatedAt: String(now - 5000), lastAssistantMessage: '- README 고침\n끝' },
    { orcaSessionId: 'm1', kind: 'terminal', state: 'working', repo: 'app', worktreeId: 'r::/ws/app/mac', title: 'Mac 워커', updatedAt: String(now) },
  ]
  const workers = [
    { dispatchId: 'ctx_a1', taskId: 'task_1', state: 'ready', outcome: 'in_progress', liveness: 'live', terminalState: 'active', workspace: 'r::/ws/app/a' },
    { dispatchId: 'ctx_b2', taskId: 'task_2', state: 'succeeded', outcome: 'succeeded', liveness: 'unverifiable', terminalState: 'reclaimable', workspace: 'r::/ws/app/b' },
    { dispatchId: 'ctx_c3', taskId: 'task_3', state: 'succeeded', liveness: 'exited', terminalState: 'released', workspace: 'r::/ws/app/c' },
    { dispatchId: 'ctx_m9', taskId: 'task_9', state: 'ready', outcome: 'in_progress', liveness: 'live', terminalState: 'active', workspace: 'r::/ws/app/mac', coordinatedFrom: '홍길동의 MacBook Pro' },
  ]
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'show') return ok({ places: [{ state: 'done' }] })
    if (args[0] === 'agent' && args[1] === 'list') return ok({ agents })
    if (args[1] === 'worker-list') return ok({ workers })
    if (args[1] === 'worker-stop' || args[1] === 'worker-release') return ok({ dispatchId: args[3], processAction: 'closed_agent_terminal' })
    return { code: 1, stdout: '{"ok":false,"error":{"message":"unexpected"}}', stderr: '' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'glass-'))
  writeFileSync(join(dir, 'session'), 'orca_session_id:g1\n')
  const adapter = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: join(dir, 'session'), run })
  const list = await adapter.sessions()
  assert.deepEqual(list.map((s) => [s.name, s.state, s.dispatchId, s.canStop]), [
    ['결제 리팩터링', 'working', 'ctx_a1', true],
    ['README', 'done', 'ctx_b2', true],
  ], 'Glass itself, the MacBook\'s worker and long-gone ones are not listed')
  assert.equal(list[0].summary, '[2/5] 테스트 작성 중')
  assert.equal(list[1].summary, 'README 고침')
  assert.deepEqual(await adapter.stopSession('orca_session_id:w1'), { action: 'stopped' })
  assert.deepEqual(calls.find((c) => c[1] === 'worker-stop'), ['orchestration', 'worker-stop', '--dispatch', 'ctx_a1', '--json'])
  assert.deepEqual(await adapter.stopSession('ctx_b2'), { action: 'released' })
  assert.deepEqual(calls.find((c) => c[1] === 'worker-release'), ['orchestration', 'worker-release', '--dispatch', 'ctx_b2', '--json'])
  await assert.rejects(adapter.stopSession('orca_session_id:m1'), /no worker session/, 'never the MacBook\'s worker')
  assert.equal(calls.filter((c) => c[1] === 'worker-stop' || c[1] === 'worker-release').length, 2)
})

test('orca adapter 0.6.0: direct instruction = typed into the worker terminal (chat: agent send), never Glass; released = glass', async () => {
  const calls: string[][] = []
  const now = Date.now()
  const agents = [
    { orcaSessionId: 'w1', kind: 'terminal', state: 'working', repo: 'app', worktreeId: 'r::/ws/a', title: '결제', updatedAt: String(now) },
    { orcaSessionId: 'w2', kind: 'chat', state: 'done', repo: 'app', worktreeId: 'r::/ws/b', title: '문서', updatedAt: String(now - 1000) },
    { orcaSessionId: 'w3', kind: 'terminal', state: 'done', repo: 'app', worktreeId: 'r::/ws/c', title: '로그', updatedAt: String(now - 2000) },
    { orcaSessionId: 'x9', kind: 'chat', state: 'done', repo: 'glass-home', worktreeId: 'r::/srv/glass-home', title: '옛 채팅', updatedAt: String(now) },
  ]
  const workers = [
    { dispatchId: 'ctx_a1', state: 'ready', outcome: 'in_progress', liveness: 'live', terminal: 'term_a', terminalState: 'active', workspace: 'r::/ws/a' },
    { dispatchId: 'ctx_b2', state: 'succeeded', liveness: 'exited', terminalState: 'released', workspace: 'r::/ws/b' },
    { dispatchId: 'ctx_c3', state: 'succeeded', liveness: 'exited', terminal: 'term_c', terminalState: 'released', workspace: 'r::/ws/c' },
  ]
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'list') return ok({ agents })
    if (args[1] === 'worker-list') return ok({ workers })
    if (args[0] === 'terminal' || (args[0] === 'agent' && args[1] === 'send')) return ok({ accepted: true })
    return { code: 1, stdout: '{"ok":false,"error":{"message":"unexpected"}}', stderr: '' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'glass-'))
  writeFileSync(join(dir, 'session'), 'orca_session_id:g1\n')
  const adapter = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: join(dir, 'session'), run, rpc: async () => ({}) })
  const list = await adapter.sessions()
  assert.deepEqual(list.map((s) => s.name), ['결제', '문서', '로그'], 'a chat Glass did not start (same repo) is not listed')
  assert.deepEqual(await adapter.direct('ctx_a1', '테스트 먼저'), { via: 'terminal' })
  assert.deepEqual(calls.at(-1), ['terminal', 'send', '--terminal', 'term_a', '--text', '테스트 먼저', '--enter', '--json'])
  assert.deepEqual(await adapter.direct('orca_session_id:w2', '요약해 줘'), { via: 'chat' })
  assert.deepEqual(calls.at(-1), ['agent', 'send', 'orca_session_id:w2', '요약해 줘', '--json'])
  const n = calls.length
  assert.deepEqual(await adapter.direct('ctx_c3', '다시'), { via: 'glass' }, 'released terminal: nothing typed anywhere')
  assert.equal(calls.filter((c, i) => i >= n && (c[0] === 'terminal' || c[1] === 'send')).length, 0)
  await assert.rejects(adapter.direct('orca_session_id:x9', 'x'), /no worker session/)
})

test('orca adapter 0.6.0: model / effort through the runtime (agentSession.options / setOption), read back', async () => {
  const state = { model: 'claude-opus-5-5', effort: 'medium' }
  const rpcCalls: Array<[string, any]> = []
  const rpc = async (method: string, params: any) => {
    rpcCalls.push([method, params])
    if (method === 'agentSession.options') {
      return {
        models: [
          { id: 'opus', label: 'Opus', efforts: [{ value: 'low' }, { value: 'high' }] },
          { id: 'haiku', label: 'Haiku', efforts: [] },
          { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [], effortsKnown: false },
        ],
        current: { ...state },
      }
    }
    if (method === 'agentSession.setOption') return void ((state as any)[params.key] = params.value)
    throw new Error('unexpected')
  }
  const dir = mkdtempSync(join(tmpdir(), 'glass-'))
  writeFileSync(join(dir, 'session'), 'orca_session_id:g1\n')
  const adapter = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: join(dir, 'session'), run: async (args) => ({ code: 0, stdout: JSON.stringify({ ok: true, result: args[1] === 'list' ? { agents: [{ orcaSessionId: 'g1', kind: 'chat', state: 'done' }] } : { places: [{ state: 'done' }] } }), stderr: '' }), rpc })
  const st = await adapter.agentSettings()
  assert.deepEqual([st.model, st.effort, st.efforts], ['claude-opus-5-5', 'medium', ['low', 'medium', 'high', 'xhigh', 'max']], 'unknown levels: the usual five')
  const after = await adapter.setAgentSettings({ model: 'opus', effort: 'high' })
  assert.deepEqual([after.model, after.effort, after.efforts], ['opus', 'high', ['low', 'high']])
  const set = rpcCalls.filter(([m]) => m === 'agentSession.setOption').map(([, p]) => p)
  assert.deepEqual(set.map((p) => [p.key, p.value]), [['model', 'opus'], ['effort', 'high']])
  assert.equal(set[0].envelope.sessionId, 'g1')
  assert.match(set[0].envelope.clientOperationId, /^\d{13}-[0-9a-f]{32}$/)
  assert.match(set[0].envelope.payloadFingerprint, /^[0-9a-f]{64}$/)
  await assert.rejects(adapter.setAgentSettings({ model: 'haiku', effort: 'high' }), /지원하지 않아요/)
  await assert.rejects(adapter.setAgentSettings({ model: 'nope' }), /unknown model/)
})
