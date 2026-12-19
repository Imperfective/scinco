// Every PC in one place (pcs.ts): fake paired computers behind a fake `orca` CLI. A paired server
// (env) gives its bots and sessions, a paired computer (client) only the bots it exposes, by mail;
// a PC that is off keeps its last known state, read-only.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { OrcaDirectory, type OrcaRunner } from '../src/adapters/orca.ts'
import { BotRegistry } from '../src/bots.ts'
import { OtherSessions, groupId, orcaGroups } from '../src/others.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { Mailbox, PcHub, continuityPcs, orcaPcs, pcId, type PcCard } from '../src/pcs.ts'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { TOKEN } from './helpers.ts'
import { PcLimits, parseReport, type PcReport } from '../src/pc-limits.ts'

const CHAT = '11111111-1111-1111-1111-111111111111'
const TERM = '22222222-2222-2222-2222-222222222222'
const WORK = '33333333-3333-3333-3333-333333333333'
const HOME = '99999999-9999-9999-9999-999999999999'
const MAC = '홍길동의 MacBook Pro'

/** A hub Orca with a home PC saved as a server, and a Mac that paired itself to the hub. */
function fakeOrca() {
  const st = {
    calls: [] as string[][],
    homeUp: true,
    macUp: true,
    macBots: [{ id: 'b-even2', name: 'Even2' }] as Array<{ id: string; name: string }>,
    entries: [] as Array<{ kind: string; role: string; text: string }>,
    reply: (text: string) => `집사: "${text}" 했어요`,
    mail: [] as Array<{ id: string; body: string }>,
    terms: 0,
    deadTerms: new Set<string>(),
    agents: [
      { orcaSessionId: HOME, kind: 'chat', agent: 'claude', state: 'done', title: '집사', lastAssistantMessage: '안녕하세요', updatedAt: Date.now() - 1000, hostId: 'local' },
      { orcaSessionId: CHAT, kind: 'chat', agent: 'claude', state: 'working', title: '사진 정리', lastAssistantMessage: '중복 찾는 중', updatedAt: Date.now() - 2000, hostId: 'local' },
      { orcaSessionId: TERM, kind: 'terminal', agent: 'codex', state: 'waiting', title: '배포', lastAssistantMessage: 'rm -rf build 실행할까요?', updatedAt: Date.now() - 3000, paneKey: 'tabA:leafA', hostId: 'local' },
      { orcaSessionId: WORK, kind: 'terminal', agent: 'claude', state: 'working', title: '워커', lastAssistantMessage: '작업 중', updatedAt: Date.now() - 4000, paneKey: 'tabB:leafB', hostId: 'local' },
    ] as any[],
  }
  const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
  const no = (message: string, code = 'x') => ({ code: 1, stdout: JSON.stringify({ ok: false, error: { code, message } }), stderr: `error: ${code}: ${message}` })
  const run: OrcaRunner = async (args) => {
    st.calls.push(args)
    const at = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)
    const cmd = `${args[0]} ${args[1]}`
    const env = at('--environment')
    if (env) {
      assert.equal(env, 'env-home')
      if (!st.homeUp) return no('connect ECONNREFUSED', 'remote_runtime_unavailable')
      switch (cmd) {
        case 'bot list': return ok({ bots: [{ id: 'homebot', name: '집사', purpose: '집 PC 관리', agent: 'claude' }, { id: 'w', name: 'Writer', agent: 'codex' }] })
        case 'bot chats': return ok({ chats: at('--bot') === 'homebot' ? [{ id: 'old', home: false, closed: true }, { id: HOME, home: true, closed: false, lastSaid: '백업 끝', lastActivityAt: Date.now() - 5000 }] : [] })
        case 'agent list': return ok({ agents: st.agents })
        case 'orchestration worker-list': return ok({ workers: [{ dispatchId: 'ctx_home1', workerState: 'ready', resource: { endpointIncarnation: `structured:${WORK}` }, projection: { outcome: 'in_progress', liveness: { verdict: 'live' } } }] })
        case 'orchestration worker-stop': return ok({})
        case 'terminal list': return ok({ terminals: [{ handle: 'term_a', tabId: 'tabA', leafId: 'leafA' }, { handle: 'term_b', tabId: 'tabB', leafId: 'leafB' }] })
        case 'terminal send': return ok({})
        case 'agent show': return ok({ places: [{ state: 'done' }] })
        case 'agent send': {
          if (args[2].includes(HOME)) st.entries.push({ kind: 'message', role: 'user', text: args[3] }, { kind: 'message', role: 'assistant', text: st.reply(args[3]) })
          return ok({ requestId: 'r1' })
        }
        case 'agent wait': return ok({ status: 'done' })
        case 'agent read': return ok({ entries: st.entries })
      }
      return no(`unexpected ${cmd}`)
    }
    switch (cmd) {
      case 'host list': return ok({ hosts: [{ kind: 'local', name: 'this machine', id: 'local' }, { kind: 'environment', name: '집 PC', id: 'env-home', selector: '--environment' }, { kind: 'ssh', name: 'NAS', id: 'nas', connected: false }] })
      case 'bot list': return ok({ bots: [], clients: st.macUp ? [{ name: '홍길동의 MacBook Pro', onClient: 'c-mac', bots: st.macBots }] : [] })
      case 'terminal create': return ok({ terminal: { handle: `term_mail${++st.terms}` } })
      case 'orchestration send': {
        const from = at('--from')
        if (!from || st.deadTerms.has(from)) return no('Could not determine the calling terminal', 'no_active_sender_terminal')
        return ok({ message: { id: 'msg_1', to: at('--to') } })
      }
      case 'orchestration check': return ok({ messages: st.mail.splice(0) })
      case 'agent list': return ok({ agents: [] })
      case 'orchestration worker-list': return ok({ workers: [{ dispatchId: 'ctx_m', runId: 'run_m', workerState: 'ready', coordinatedFrom: MAC, projection: { outcome: 'in_progress', liveness: { verdict: 'live' } } }] })
      case 'orchestration run-list': return ok({ runs: [] })
      case 'orchestration task-list': return ok({ tasks: [] })
    }
    return no(`unexpected ${cmd}`)
  }
  return { st, run }
}

async function start(opts: { dir?: string; orca?: ReturnType<typeof fakeOrca>; hub?: boolean; limits?: (id: string) => PcReport | undefined; pcLimits?: PcLimits } = {}) {
  const orca = opts.orca ?? fakeOrca()
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), 'pcs-'))
  const directory = new OrcaDirectory(orca.run)
  const make = (ref: string, name: string, adapter: any) => new TurnManager({ adapter, botName: name, allowlist: DEFAULT_ALLOWLIST, stateFile: join(dir, `turns-${ref}.json`), dismissedFile: join(dir, `dismissed-${ref}.json`) })
  const pcs = opts.hub === false ? undefined : new PcHub({
    source: orcaPcs({ run: orca.run, directory, mailbox: new Mailbox({ run: orca.run, dir: '/srv/glass', file: join(dir, 'pc-mail.json') }), watchMs: 0 }),
    file: join(dir, 'pcs.json'), dismissedFile: join(dir, 'pcs-dismissed.json'), make, saved: () => continuityPcs(dir, () => '서버'), ttlMs: 3_600_000,
    ...(opts.limits ? { limits: opts.limits } : {}),
  })
  const registry: BotRegistry = new BotRegistry({
    backend: { name: 'fake' }, defaultBot: { id: 'glass', name: 'Glass', purpose: '' },
    make: (b) => new TurnManager({ adapter: new FakeAdapter({ stepMs: 1, workers: false }), allowlist: DEFAULT_ALLOWLIST, botName: b.name }),
    others: new OtherSessions(orcaGroups({ directory, run: orca.run, reach: pcs ? (n) => pcs.reach(n) : undefined, bots: () => ({ on: new Set(['glass']), known: new Set(['glass']) }) })),
  })
  const server = createBridgeServer({ registry, token: TOKEN, pcs, pcName: () => '서버', ...(opts.pcLimits ? { pcLimits: opts.pcLimits } : {}) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown, token: string | null = TOKEN) => {
    const res = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  const list = async () => (await api('GET', '/pcs')).json.pcs as PcCard[]
  const done = async (turnId: string) => {
    for (let i = 0; i < 400; i++) {
      const r = (await api('GET', `/events?turn=${turnId}&since=0&wait=1`)).json
      if (r.closed || r.events.some((e: any) => e.type === 'approval_request')) return r.events as any[]
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('turn never ended')
  }
  return { ...orca, dir, pcs: pcs!, api, list, done, close: () => (pcs?.dispose(), new Promise((r) => server.close(r))) }
}

const home = pcId('집 PC')
const mac = pcId(MAC)

test('the PC list: this PC first, a paired server with bots and sessions, a paired computer limited, an SSH host off', async () => {
  const b = await start()
  try {
    const pcs = await b.list()
    assert.deepEqual(pcs.map((p) => [p.name, p.kind, p.state]), [['서버', 'here', 'on'], ['집 PC', 'env', 'on'], [MAC, 'client', 'limited'], ['NAS', 'ssh', 'off']])
    const [here, h, m] = pcs
    assert.ok(here.bots.some((x) => x.id === 'glass') && here.lastBot === 'glass')
    assert.deepEqual(h.bots.map((x) => [x.id, x.name]), [[`${home}.homebot`, '집사'], [`${home}.w`, 'Writer'], [home, '집 PC 세션']])
    assert.equal(h.bots[0].last, '백업 끝', 'the latest words come from its Home Chat, not a closed one')
    assert.equal(h.live, 3)
    assert.equal(h.asks, 1)
    assert.deepEqual(m.bots.map((x) => x.name), ['Even2'])
    assert.equal((await b.api('GET', '/pcs', undefined, null)).status, 401, 'never without a token')
    assert.doesNotMatch(JSON.stringify(pcs), /env-home|c-mac|orca:\/\//, 'no pairing ids leave the bridge')
  } finally {
    await b.close()
  }
})

test('a bot on a paired server is a normal conversation: turn, numbered question, answer, saved turns', async () => {
  const b = await start()
  try {
    const q = `?bot=${home}.homebot`
    const t1 = await b.api('POST', `/turn${q}`, { text: '백업해' })
    assert.equal(t1.status, 202)
    assert.equal((await b.done(t1.json.turnId)).at(-1).text, '집사: "백업해" 했어요')
    b.st.reply = (t) => (t.startsWith('확인 응답') ? `처리: ${t}` : '다 했어요.\n\n확인 필요: 오래된 백업을 삭제할까요?\n- 삭제\n- 그대로 두기')
    const t2 = await b.api('POST', `/turn${q}`, { text: '정리해' })
    const ask = (await b.done(t2.json.turnId)).at(-1)
    assert.equal(ask.type, 'approval_request')
    assert.deepEqual(ask.options, ['삭제', '그대로 두기'])
    assert.equal((await b.api('GET', `/state${q}`)).json.pendingApprovals.length, 1, 'nothing is answered by itself')
    assert.equal((await b.list())[1].asks, 2)
    assert.equal((await b.api('POST', `/approve${q}`, { id: ask.id, option: '그대로 두기' })).status, 200)
    for (let i = 0; i < 100 && (await b.api('GET', `/state${q}`)).json.activeTurn; i++) await new Promise((r) => setTimeout(r, 10))
    assert.match((await b.api('GET', `/summary${q}`)).json.text, /처리: 확인 응답: 그대로 두기/)
    assert.equal((await b.api('GET', '/turns')).json.turns.length, 0, 'the local bot is untouched')
    assert.ok(JSON.parse(readFileSync(join(b.dir, `turns-${home}.homebot.json`), 'utf8')).length >= 2)
    const none = await b.api('POST', `/turn?bot=${home}.w`, { text: '안녕' })
    assert.match((await b.done(none.json.turnId)).at(-1).text, /열린 대화가 없어요/)
  } finally {
    await b.close()
  }
})

test('sessions on a paired server: list, direct, stop; a terminal waiting at a prompt is never typed into', async () => {
  const b = await start()
  try {
    const q = `?bot=${home}`
    const rows = (await b.api('GET', `/sessions${q}`)).json.sessions as any[]
    assert.deepEqual(rows.map((s) => [s.name, s.state]), [['배포', 'answer'], ['사진 정리', 'working'], ['워커', 'working'], ['집사', 'done']])
    assert.equal((await b.api('POST', `/sessions/direct${q}`, { id: `orca_session_id:${CHAT}`, text: '흐린 것도' })).json.via, 'chat')
    const typed = await b.api('POST', `/sessions/direct${q}`, { id: `orca_session_id:${TERM}`, text: 'y' })
    assert.equal(typed.status, 409)
    assert.match(typed.json.error, /그 PC 에서 답하세요/)
    assert.ok(!b.st.calls.some((c) => c[0] === 'terminal' && c[1] === 'send'))
    assert.equal((await b.api('POST', `/sessions/direct${q}`, { id: 'ctx_home1', text: '계속' })).json.via, 'terminal')
    assert.ok(b.st.calls.some((c) => c[0] === 'terminal' && c[1] === 'send' && c.includes('term_b') && c.includes('env-home')))
    assert.equal((await b.api('POST', `/sessions/close${q}`, { id: 'ctx_home1' })).json.action, 'stopped')
    assert.equal((await b.api('POST', `/sessions/close${q}`, { id: `orca_session_id:${CHAT}` })).status, 409, 'not a worker: not ours to stop')
    assert.equal((await b.api('POST', '/bots/off', { id: `${home}.homebot` })).status, 409)
    assert.equal((await b.api('POST', '/bots/delete', { id: `${home}.homebot` })).status, 409)
    assert.ok((await b.api('GET', `/bots/status?bot=${home}`)).json.lines.length)
  } finally {
    await b.close()
  }
})

test('off: last known bots and sessions, read-only; it comes back by itself; forget only while off', async () => {
  const b = await start()
  try {
    await b.list()
    const t = await b.api('POST', `/turn?bot=${home}.homebot`, { text: '하나' })
    await b.done(t.json.turnId)
    assert.equal((await b.api('POST', '/pcs/forget', { id: home })).status, 409)
    b.st.homeUp = false
    await b.pcs.refresh()
    const h = (await b.list()).find((p) => p.id === home)!
    assert.equal(h.state, 'off')
    assert.ok(h.lastSeen)
    assert.equal(h.live, 0)
    assert.deepEqual(h.bots.map((x) => x.name), ['집사', 'Writer', '집 PC 세션'])
    const rows = (await b.api('GET', `/sessions?bot=${home}`)).json.sessions as any[]
    assert.ok(rows.every((s) => s.state === 'done' && !s.canStop))
    assert.match(rows.find((s) => s.name === '사진 정리').summary, /^마지막 상태 작업 중/)
    const sends = b.st.calls.filter((c) => c[1] === 'send').length
    for (const [path, body] of [[`/turn?bot=${home}.homebot`, { text: 'x' }], [`/sessions/direct?bot=${home}`, { id: 'ctx_home1', text: 'x' }], [`/sessions/close?bot=${home}`, { id: 'ctx_home1' }]] as const) {
      const r = await b.api('POST', path, body)
      assert.equal(r.status, 409)
      assert.match(r.json.error, /꺼져 있어요/)
    }
    assert.equal(b.st.calls.filter((c) => c[1] === 'send').length, sends, 'nothing was sent or queued')
    assert.match((await b.api('GET', `/summary?bot=${home}.homebot`)).json.text, /하나/, 'the conversation stays readable')

    // A restarted bridge still knows it.
    const again = await start({ dir: b.dir, orca: { st: b.st, run: b.run } })
    assert.equal((await again.list()).find((p) => p.id === home)!.bots.length, 3)
    assert.match((await again.api('GET', `/summary?bot=${home}.homebot`)).json.text, /하나/)
    await again.close()

    b.st.homeUp = true
    await b.pcs.refresh()
    assert.equal((await b.list()).find((p) => p.id === home)!.state, 'on')
    b.st.macUp = false
    await b.pcs.refresh()
    assert.equal((await b.list()).find((p) => p.id === mac)!.state, 'off')
    assert.equal((await b.api('POST', '/pcs/forget', { id: mac })).status, 200)
    assert.ok(!(await b.list()).some((p) => p.id === mac))
    b.st.macUp = true
    await b.pcs.refresh()
    assert.equal((await b.list()).find((p) => p.id === mac)!.state, 'limited', 'it returns when it connects')
  } finally {
    await b.close()
  }
})

test('a paired computer: mail with a sender of our own, its answer in the same turn, a new terminal after a restart', async () => {
  const b = await start()
  try {
    const q = `?bot=${mac}.b-even2`
    await b.list()
    b.st.mail.push({ id: 'm1', body: '확인 필요: 배포할까요?\n- 아니요 (추천)\n- 배포' })
    const t = await b.api('POST', `/turn${q}`, { text: '상태 알려줘' })
    const ask = (await b.done(t.json.turnId)).at(-1)
    assert.equal(ask.type, 'approval_request')
    const create = b.st.calls.find((c) => c[0] === 'terminal' && c[1] === 'create')!
    assert.ok(create.some((a: string) => a === 'exec cat >/dev/null' || /^powershell .*while\(1\)\{\[void\]\[Console\]::ReadKey/.test(a)), 'mail announced in that terminal can never run')
    const sent = b.st.calls.find((c) => c[0] === 'orchestration' && c[1] === 'send')!
    assert.deepEqual([sent[sent.indexOf('--to') + 1], sent[sent.indexOf('--on-client') + 1], sent[sent.indexOf('--from') + 1]], ['bot:b-even2', 'c-mac', 'term_mail1'])
    b.st.deadTerms.add('term_mail1')
    b.st.mail.push({ id: 'm2', body: '알겠어요, 안 할게요' })
    await b.api('POST', `/approve${q}`, { id: ask.id, option: '아니요' })
    for (let i = 0; i < 100 && (await b.api('GET', `/state${q}`)).json.activeTurn; i++) await new Promise((r) => setTimeout(r, 10))
    assert.equal((await b.api('GET', `/summary${q}`)).json.text, '알겠어요, 안 할게요')
    assert.equal(b.st.terms, 2, 'the dead terminal was replaced once')
    assert.equal((await b.api('GET', `/sessions?bot=${mac}`)).status, 409, 'its sessions are not visible')
  } finally {
    await b.close()
  }
})

test('no fixed bot: each PC shows what it exposes, the last choice is remembered, "직접 말하기" follows it', async () => {
  const b = await start()
  try {
    const g = groupId(MAC)
    b.st.macBots = []
    await b.pcs.refresh()
    const card = (await b.list()).find((p) => p.id === mac)!
    assert.match(card.note!, /Messages from other computers/)
    const no = await b.api('POST', `/turn?bot=${g}`, { text: '안녕' })
    assert.equal(no.status, 409)
    assert.match(no.json.error, /내보인 봇이 없어요/)

    b.st.macBots = [{ id: 'b-even2', name: 'Even2' }, { id: 'b-two', name: 'Two' }]
    await b.pcs.refresh()
    assert.match((await b.api('POST', `/turn?bot=${g}`, { text: '안녕' })).json.error, /봇을 고르세요/)
    assert.equal((await b.api('GET', '/bots')).json.bots.find((x: any) => x.id === g).reach.open, mac)
    assert.equal((await b.api('POST', '/bots/open', { id: `${mac}.b-two` })).json.last, 'glass', 'the app still opens on a local bot')
    assert.equal((await b.list()).find((p) => p.id === mac)!.lastBot, `${mac}.b-two`)
    b.st.mail.push({ id: 'm', body: '네' })
    const r = await b.api('POST', `/turn?bot=${g}`, { text: '안녕' })
    assert.equal(r.json.open, `${mac}.b-two`)
    assert.equal((await b.done(r.json.turnId)).at(-1).text, '네')

    // always-allow turned off again: the bots seen before can still be asked, marked as needing a tap there.
    b.st.macBots = []
    await b.pcs.refresh()
    const later = (await b.list()).find((p) => p.id === mac)!
    assert.deepEqual(later.bots.map((x) => x.name), ['Even2', 'Two'])
    assert.match(later.bots[0].purpose, /허용을 물어요/)
  } finally {
    await b.close()
  }
})

test('a shared Orca (no hub) lists only this PC and reaches no other', async () => {
  const b = await start({ hub: false })
  try {
    assert.deepEqual((await b.list()).map((p) => p.kind), ['here'])
    assert.equal((await b.api('GET', `/sessions?bot=${home}`)).status, 404)
    assert.ok(!b.st.calls.some((c) => c.includes('--environment') || (c[0] === 'bot' && c[1] === 'list')))
  } finally {
    await b.close()
  }
})

test('PCs known only from the memory repo show as off with their last sessions; a live PC replaces them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pcs-'))
  mkdirSync(join(dir, 'continuity'))
  writeFileSync(join(dir, 'continuity', 'pcs-elsewhere.json'), JSON.stringify([
    { name: '회사 PC', lastSeen: 5, bots: [{ id: 'x', name: 'X' }], sessions: [{ id: 's', name: '보고서', state: 'working', summary: '쓰는 중' }] },
    { name: '집 PC', bots: [], sessions: [] }, { name: '서버', bots: [], sessions: [] },
  ]))
  const b = await start({ dir })
  try {
    const pcs = await b.list()
    assert.deepEqual(pcs.filter((p) => p.state === 'off').map((p) => p.name).sort(), ['NAS', '회사 PC'])
    assert.equal(pcs.find((p) => p.name === '집 PC')!.state, 'on')
    assert.equal((await b.api('GET', `/sessions?bot=${pcId('회사 PC')}`)).json.sessions[0].summary, '마지막 상태 작업 중 · 쓰는 중')
  } finally {
    await b.close()
  }
})

test('a paired PC\'s limit: its bots and sessions get their own provider\'s, from what that PC sent; off or silent: nothing (1.0.7)', async () => {
  const now = Date.now()
  const reports = new Map<string, string>()
  const pc = await start({ limits: (id) => parseReport(reports.get(id) ?? '') })
  const limit = async (bot: string, session?: string) => (await pc.api('GET', `/limit?bot=${encodeURIComponent(bot)}${session ? `&session=${encodeURIComponent(session)}` : ''}`)).json
  try {
    await pc.list()
    assert.deepEqual(await limit(`${home}.homebot`), {}, 'it has not sent anything (no new add-pc there)')
    reports.set(home, JSON.stringify({ v: 1, sent: now, limits: {
      claude: { at: now - 60_000, windows: [{ kind: 'weekly', left: 41, minutes: 10080, resetsAt: now + 86_400_000 }] },
      codex: { at: now - 60_000, windows: [{ kind: 'session', left: 12, minutes: 300, resetsAt: now + 3600_000 }, { kind: 'weekly', left: 70, minutes: 10080, resetsAt: null }] },
    } }))
    const claude = (await limit(`${home}.homebot`)).usage
    assert.deepEqual(claude.windows.map((w: any) => [w.kind, w.left, w.applies]), [['weekly', 41, true]], 'a claude bot: the claude account')
    assert.deepEqual((await limit(`${home}.w`)).usage.windows.map((w: any) => w.left), [12, 70], 'a codex bot: the codex account')
    // Sessions of that PC, by their own tool: in the PC's group and under one of its bots.
    assert.equal((await limit(home, `orca_session_id:${TERM}`)).usage.windows[0].left, 12)
    assert.equal((await limit(`${home}.homebot`, `orca_session_id:${CHAT}`)).usage.windows[0].left, 41)
    assert.deepEqual(await limit(home, 'orca_session_id:nope'), {})
    assert.deepEqual(await limit(home), {}, 'the group itself runs on no account')
    // Mail-only PCs never send one; this PC's own bots have theirs in their settings.
    assert.deepEqual(await limit(`${mac}.b-even2`), {})
    assert.deepEqual(await limit('glass'), {})

    // The Widget: the accounts in use there (claude and codex agents work) and the lowest, named.
    const w = await pc.pcs.widgetLimits()
    assert.deepEqual(w.map((x) => [x.pc, x.kind, x.left]), [['집 PC', 'session', 12]])
    // Its agents all quiet for hours: its account is not in use.
    const quiet = fakeOrca()
    for (const a of quiet.st.agents) Object.assign(a, { state: 'done', updatedAt: now - 6 * 3600_000 })
    const idle = await start({ orca: quiet, limits: (id) => parseReport(reports.get(id) ?? '') })
    try {
      assert.deepEqual(await idle.pcs.widgetLimits(), [])
      assert.equal((await idle.api('GET', `/limit?bot=${home}.homebot`)).json.usage.windows[0].left, 41, 'its bot screen still shows its account')
    } finally {
      await idle.close()
    }

    // Off: nothing, whatever it sent before.
    pc.st.homeUp = false
    await pc.pcs.refresh()
    assert.deepEqual(await limit(`${home}.homebot`), {})
    assert.deepEqual(await pc.pcs.widgetLimits(), [])
  } finally {
    await pc.close()
  }
})

test('the switch for a paired PC\'s limits: listed for a PC that sent them, off hides them everywhere and keeps none, on again (1.0.8)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pcs-limits-'))
  const store = new PcLimits(dir, 0)
  const pc = await start({ limits: (id) => store.read(id), pcLimits: store })
  const report = join(dir, `${home}.json`)
  const omitSince = ({ since, ...rest }: any) => (assert.ok(Number.isInteger(since), 'off since when, whole ms'), rest)
  const send = () => {
    const now = Date.now()
    writeFileSync(report, JSON.stringify({ v: 1, sent: now, limits: { codex: { at: now - 60_000, windows: [{ kind: 'session', left: 12, minutes: 300, resetsAt: now + 3600_000 }] } } }))
  }
  const limit = async () => (await pc.api('GET', `/limit?bot=${home}.w`)).json
  try {
    await pc.list()
    assert.deepEqual((await pc.api('GET', '/pcs/limits')).json, { pcs: [] }, 'no PC sent its limits: no switch')
    assert.equal((await pc.api('POST', '/pcs/limits', { id: home, on: false })).status, 404, 'nothing to switch off')
    send()
    assert.deepEqual((await pc.api('GET', '/pcs/limits')).json, { pcs: [{ id: home, on: true }] })
    assert.equal((await limit()).usage.windows[0].left, 12)
    assert.deepEqual((await pc.pcs.widgetLimits()).map((x) => x.pc), ['집 PC'])
    for (const bad of [{ id: home }, { id: home, on: 'no' }, { id: '../etc', on: false }, { id: `${home}.w`, on: false }]) {
      assert.equal((await pc.api('POST', '/pcs/limits', bad)).status, 400, JSON.stringify(bad))
    }
    assert.equal((await pc.api('POST', '/pcs/limits', { id: home, on: false }, null)).status, 401)

    // Off: the glasses' header, 설정 and the Widget show nothing of it, and the hub keeps no report.
    assert.deepEqual(omitSince((await pc.api('POST', '/pcs/limits', { id: home, on: false })).json), { id: home, on: false })
    assert.ok(!existsSync(report))
    assert.deepEqual(await limit(), {})
    assert.deepEqual(await pc.pcs.widgetLimits(), [])
    send()
    assert.deepEqual(await limit(), {}, 'one that still arrives is not shown')
    assert.ok(!existsSync(report), 'and not kept')
    assert.deepEqual((await pc.api('GET', '/pcs/limits')).json.pcs.map((x: any) => [x.id, x.on]), [[home, false]])
    // Kept where the reports are: a new bridge (restart, update) finds it off.
    assert.deepEqual(new PcLimits(dir).switches().map((x) => x.on), [false])

    // On again: the switch stays listed before the next report comes, and off again works (review 29, F2).
    assert.deepEqual((await pc.api('POST', '/pcs/limits', { id: home, on: true })).json, { id: home, on: true })
    assert.deepEqual((await pc.api('GET', '/pcs/limits')).json, { pcs: [{ id: home, on: true }] })
    const again = await pc.api('POST', '/pcs/limits', { id: home, on: false })
    assert.equal(again.status, 200, JSON.stringify(again.json))
    assert.equal(again.json.on, false)
    assert.deepEqual((await pc.api('POST', '/pcs/limits', { id: home, on: true })).json, { id: home, on: true })
    // One the hub cannot turn on (its off mark made by hand as a folder): said, not a 500.
    rmSync(join(dir, `${home}.on`))
    mkdirSync(join(dir, `${home}.off`))
    const odd = await pc.api('POST', '/pcs/limits', { id: home, on: true })
    assert.equal(odd.status, 409, JSON.stringify(odd.json))
    assert.match(odd.json.error, /켤 수 없어요/)
    rmSync(join(dir, `${home}.off`), { recursive: true })
    send()
    assert.equal((await limit()).usage.windows[0].left, 12)

    // A PC taken off the list loses its switch.
    await pc.api('POST', '/pcs/limits', { id: home, on: false })
    pc.st.homeUp = false
    await pc.pcs.refresh()
    assert.equal((await pc.api('POST', '/pcs/forget', { id: home })).status, 200)
    assert.ok(!existsSync(join(dir, `${home}.off`)))
  } finally {
    await pc.close()
  }
  // A bridge without paired PCs' limits: no switch (the app shows none).
  const plain = await start()
  try {
    assert.equal((await plain.api('GET', '/pcs/limits')).status, 404)
    assert.equal((await plain.api('POST', '/pcs/limits', { id: home, on: false })).status, 404)
  } finally {
    await plain.close()
  }
})
