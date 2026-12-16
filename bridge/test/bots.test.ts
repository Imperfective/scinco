// 0.7.0: several bots (registry + HTTP), each bot's own workers (Run tags), model names with
// versions, and the Orca bot backend's home folder.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { OrcaAdapter, OrcaDirectory, type OrcaRunner } from '../src/adapters/orca.ts'
import { BotRegistry, botId, type BotSpec } from '../src/bots.ts'
import { labelFromId, modelLabel } from '../src/models.ts'
import { botRules, orcaBotBackend } from '../src/orca-bots.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { readSse } from '../src/adapters/sse.ts'
import { botStatus } from '../src/status.ts'
import { TOKEN } from './helpers.ts'

function registry(dir: string) {
  return new BotRegistry({
    backend: { name: 'fake', prepare: async (b) => b, firstMessage: (b) => `새 봇 ${b.name} 시작: ${b.purpose}` },
    defaultBot: { id: 'glass', name: 'Glass', purpose: '기본 봇' },
    file: join(dir, 'bots.json'),
    make: (bot: BotSpec) => new TurnManager({
      adapter: new FakeAdapter({ stepMs: 2, workers: !!bot.isDefault, botName: bot.name }),
      botName: bot.name, allowlist: DEFAULT_ALLOWLIST,
      stateFile: join(dir, bot.isDefault ? 'turns.json' : `turns-${bot.id}.json`),
      dismissedFile: bot.isDefault ? undefined : join(dir, `dismissed-${bot.id}.json`),
    }),
  })
}

async function serve(reg: BotRegistry) {
  const server = createBridgeServer({ registry: reg, token: TOKEN, heartbeatMs: 60_000 })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method, headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, json: (await res.json()) as any }
  }
  const drain = async (turnId: string) => {
    const res = await fetch(`${base}/events?turn=${turnId}`, { headers: { authorization: `Bearer ${TOKEN}` } })
    const got: any[] = []
    for await (const m of readSse(res.body!)) {
      const ev = JSON.parse(m.data)
      got.push(ev)
      if (ev.type === 'approval_request') await api('POST', '/approve', ev.options ? { id: ev.id, option: ev.options.at(-1) } : { id: ev.id, choice: 'deny' })
    }
    return got
  }
  return { api, drain, close: () => new Promise((r) => server.close(r)) }
}

test('model labels: versions from the full id Orca reports, the table as fallback', () => {
  assert.equal(labelFromId('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(labelFromId('claude-fable-5-2'), 'Fable 5.2')
  assert.equal(labelFromId('claude-haiku-4-5-20251001'), 'Haiku 4.5')
  assert.equal(labelFromId('claude-opus-5-5[1m]'), 'Opus 5.5 (1M)')
  assert.equal(labelFromId('opus'), null)
  // Aliases: the catalog's full id wins (a newer version shows correctly), then the table.
  assert.equal(modelLabel('opus', [{ id: 'claude-opus-5-7', label: 'Opus 5.7' }]), 'Opus 5.7')
  assert.equal(modelLabel('fable'), 'Fable 5.2')
  assert.equal(modelLabel('sonnet'), 'Sonnet 5.5')
  assert.equal(modelLabel('haiku'), 'Haiku 5.5')
  assert.equal(modelLabel('mystery', [], 'Mystery'), 'Mystery')
})

test('bot ids: ascii slug from the name, a short random id for Hangul names, unique', () => {
  assert.equal(botId('Research Bot', new Set()), 'research-bot')
  assert.equal(botId('Research Bot', new Set(['research-bot'])), 'research-bot-2')
  assert.match(botId('리서치', new Set()), /^bot-[0-9a-f]{1,4}$/)
})

test('several bots over HTTP: list, + 새 봇, per-bot turns and sessions, last bot, 봇 끄기, made again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bots-'))
  const reg = registry(dir)
  reg.startAll()
  const b = await serve(reg)
  try {
    let list = await b.api('GET', '/bots')
    assert.equal(list.status, 200)
    assert.deepEqual(list.json.bots.map((x: any) => [x.id, x.name, x.default]), [['glass', 'Glass', true]])
    assert.equal(list.json.last, 'glass')
    assert.equal(list.json.canCreate, true)
    assert.equal(list.json.bots[0].live, 1, 'Glass\'s demo worker is live')
    assert.equal(list.json.bots[0].state, 'working')

    // + 새 봇: made, its first message runs, it becomes the last bot.
    const made = await b.api('POST', '/bots', { name: 'Research', purpose: '논문 찾아 요약' })
    assert.equal(made.status, 201)
    assert.equal(made.json.bot.id, 'research')
    const first = await b.drain(made.json.turnId)
    assert.match(first.at(-1).text, /Research 입니다. 할 일: 논문 찾아 요약/)
    list = await b.api('GET', '/bots')
    assert.deepEqual(list.json.bots.map((x: any) => x.id), ['glass', 'research'])
    assert.equal(list.json.last, 'research')
    const card = list.json.bots[1]
    assert.deepEqual([card.name, card.purpose, card.state, card.live], ['Research', '논문 찾아 요약', 'idle', 0])
    assert.match(card.last, /Research 입니다/)
    assert.equal((await b.api('POST', '/bots', { name: 'research', purpose: 'x' })).status, 409, 'same name twice')

    // Each bot has its own turn: Research works while Glass works.
    const g = await b.api('POST', '/turn', { text: '결제 고쳐줘' })
    const r = await b.api('POST', '/turn?bot=research', { text: '새 세션으로 시작: 논문 3편 요약' })
    assert.equal(g.status, 202)
    assert.equal(r.status, 202, 'not blocked by Glass\'s running turn')
    await b.drain(r.json.turnId)
    const rs = (await b.api('GET', '/sessions?bot=research')).json.sessions
    assert.equal(rs.find((s: any) => s.main).name, 'Research')
    assert.deepEqual(rs.filter((s: any) => !s.main).map((s: any) => s.name), ['논문 3편 요약'], 'only the sessions Research started')
    const gs = (await b.api('GET', '/sessions')).json.sessions
    assert.ok(!gs.some((s: any) => s.name === '논문 3편 요약'), 'not on Glass\'s list')
    assert.equal((await b.api('GET', `/summary?turn=${r.json.turnId}`)).json.prompt, '새 세션으로 시작: 논문 3편 요약', 'turn ids find their bot')
    assert.equal((await b.api('POST', '/stop')).status, 200)
    await b.drain(g.json.turnId)
    const st = await b.api('GET', '/agent-settings?bot=research')
    assert.equal(st.json.modelLabel, 'Opus 5.5')
    assert.equal((await b.api('GET', '/sessions?bot=nope')).status, 404)

    // Opening a bot is remembered; it survives a restart (bots.json).
    assert.equal((await b.api('POST', '/bots/open', { id: 'glass' })).json.last, 'glass')
    assert.equal((await b.api('POST', '/bots/open', { id: 'research' })).json.last, 'research')
    const again = registry(dir)
    assert.deepEqual(again.list().map((x) => x.id), ['glass', 'research'])
    assert.equal(again.last, 'research')

    // 작업 현황 정리 (0.7.3): short lines built in the bridge, the bot first, then its sessions.
    const status = await b.api('GET', '/bots/status?bot=glass')
    assert.equal(status.status, 200)
    assert.equal(status.json.bot, 'glass')
    assert.ok(status.json.lines.length >= 2 && status.json.lines.length <= 6, status.json.lines.join(' / '))
    assert.match(status.json.lines[0], /^■ Glass: 쉬는 중/)
    assert.match(status.json.lines.join('\n'), /○ 작업 중 1:/)
    assert.equal(status.json.counts.working, 1)
    const rstatus = (await b.api('GET', '/bots/status?bot=research')).json
    assert.match(rstatus.lines.join('\n'), /논문 3편 요약/)
    assert.equal((await b.api('GET', '/bots/status?bot=nope')).status, 404)

    // 봇 끄기 (0.7.3): Glass stops its live sessions and stays on the list; Research also closes
    // its chat and goes off the list, its turns stay on disk.
    const goff = await b.api('POST', '/bots/off', { id: 'glass' })
    assert.equal(goff.status, 200)
    assert.deepEqual([goff.json.kept, goff.json.stopped], [true, 1])
    assert.equal((await b.api('GET', '/bots/status?bot=glass')).json.counts.working, 0, 'its worker was stopped')
    const off = await b.api('POST', '/bots/off', { id: 'research' })
    assert.equal(off.status, 200)
    assert.equal(off.json.kept, false)
    list = await b.api('GET', '/bots')
    assert.deepEqual(list.json.bots.map((x: any) => x.id), ['glass'])
    assert.equal(list.json.last, 'glass')
    assert.equal((await b.api('GET', '/sessions?bot=research')).status, 404)
    assert.ok(existsSync(join(dir, 'turns-research.json')))
    // Made again with the same name: the same bot (id, folder) comes back.
    const back = await b.api('POST', '/bots', { name: 'Research', purpose: '논문과 특허 요약' })
    assert.equal(back.status, 201)
    assert.deepEqual([back.json.bot.id, back.json.revived], ['research', true])
    await b.drain(back.json.turnId)
  } finally {
    await b.close()
  }
})

test('orca adapter: each bot lists only the workers of its own Run ([bot:<id>]); Glass keeps the untagged', async () => {
  const now = Date.now()
  const agents = [
    { orcaSessionId: 'g1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'r::/srv/glass-home', title: 'Glass' },
    { orcaSessionId: 'r1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'f::/srv/bots/research', title: 'Research' },
    { orcaSessionId: 'w1', kind: 'terminal', state: 'working', worktreeId: 'r::/ws/a', title: 'Glass 워커', updatedAt: String(now - 1000) },
    { orcaSessionId: 'w2', kind: 'terminal', state: 'working', worktreeId: 'r::/ws/b', title: '논문 요약', updatedAt: String(now - 2000) },
    { orcaSessionId: 'w3', kind: 'terminal', state: 'working', worktreeId: 'r::/ws/c', title: '지운 봇 워커', updatedAt: String(now - 3000) },
  ]
  // --full rows (runId, workerState, projection), as worker-list --full prints them.
  const full = (id: string, run: string, ws: string) => ({
    dispatchId: id, runId: run, workerState: 'ready', agentTerminalHandle: `term_${id}`, terminalState: 'active', coordinatedFrom: null,
    resource: { worktreeId: ws }, projection: { outcome: 'in_progress', liveness: { verdict: 'live' } },
  })
  const workers = [full('ctx_g', 'run_glass', 'r::/ws/a'), full('ctx_r', 'run_res', 'r::/ws/b'), full('ctx_x', 'run_gone', 'r::/ws/c')]
  const calls: string[][] = []
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'show') return ok({ places: [{ state: 'done' }] })
    if (args[0] === 'agent' && args[1] === 'list') return ok({ agents })
    if (args[1] === 'worker-list') return ok({ workers })
    if (args[1] === 'run-list') return ok({ runs: [{ id: 'run_glass', objective: 'git log test' }, { id: 'run_res', objective: '[bot:research] Research' }, { id: 'run_gone', objective: '[bot:old] Old' }] })
    return { code: 1, stdout: '{"ok":false,"error":{"message":"unexpected"}}', stderr: '' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'bots-'))
  writeFileSync(join(dir, 'g'), 'orca_session_id:g1\n')
  writeFileSync(join(dir, 'r'), 'orca_session_id:r1\n')
  const directory = new OrcaDirectory(run)
  const known = () => new Set(['glass', 'research'])
  const glass = new OrcaAdapter({ target: 'home:/srv/glass-home', sessionFile: join(dir, 'g'), run, directory, owner: { bot: 'glass', isDefault: true, known } })
  const research = new OrcaAdapter({ target: 'home:/srv/bots/research', sessionFile: join(dir, 'r'), run, directory, owner: { bot: 'research', isDefault: false, known } })
  assert.deepEqual((await glass.sessions()).map((s) => [s.name, s.dispatchId, s.state]), [['Glass 워커', 'ctx_g', 'working'], ['지운 봇 워커', 'ctx_x', 'working']],
    'untagged Runs and Runs of bots that no longer exist stay with Glass')
  assert.deepEqual((await research.sessions()).map((s) => [s.name, s.dispatchId]), [['논문 요약', 'ctx_r']])
  assert.equal(calls.filter((c) => c[1] === 'worker-list').length, 1, 'both bots read one shared worker-list')
  assert.ok(calls.find((c) => c[1] === 'worker-list')!.includes('--full'), '--full carries the Run id')
  await assert.rejects(research.stopSession('ctx_g'), /no worker session/, 'a bot cannot stop another bot\'s worker')
})

test('orca adapter: model labels with versions from orca agent models; 봇 끄기 closes the chat (agentSession.close)', async () => {
  const rpcCalls: Array<[string, any]> = []
  const rpc = async (method: string, params: any) => {
    rpcCalls.push([method, params])
    if (method === 'agentSession.options') {
      return { models: [{ id: 'fable', label: 'Fable' }, { id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku', efforts: [] }], current: { model: 'opus', effort: 'high' } }
    }
    if (method === 'agentSession.close') return { ok: true }
    throw new Error('unexpected')
  }
  const run: OrcaRunner = async (args) => {
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'models') return ok({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }] })
    if (args[0] === 'agent' && args[1] === 'show') return ok({ places: [{ state: 'done' }] })
    return { code: 1, stdout: '{"ok":false}', stderr: '' }
  }
  const dir = mkdtempSync(join(tmpdir(), 'bots-'))
  writeFileSync(join(dir, 's'), 'orca_session_id:r1\n')
  const a = new OrcaAdapter({ target: 'home:/srv/bots/research', sessionFile: join(dir, 's'), run, rpc })
  const st = await a.agentSettings()
  assert.deepEqual(st.models.map((m) => m.label), ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'], 'Haiku: not in the catalog, from the table')
  assert.equal(st.modelLabel, 'Opus 5.5')
  assert.deepEqual(await a.closeBot(), {})
  assert.deepEqual(rpcCalls.at(-1), ['agentSession.close', { sessionId: 'r1' }])
  assert.equal(readFileSync(join(dir, 's'), 'utf8'), '', 'the next start launches a fresh chat')
})

test('orca bot backend: home folder with Glass\'s rules renamed, NOTES.md, registered in Orca', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bots-'))
  const glassHome = join(root, 'glass-home')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(glassHome)
  writeFileSync(join(glassHome, 'CLAUDE.md'), '# Glass\n\n너는 **Glass** 다. HANDOVER.md 를 읽어라.\n\n## 세션 관리 (Orca Glass 0.6.0)\n\n1단계는 너(Glass, 봇)와의 대화. "Glass에게 묻기". (Glass 알림) 은 그대로. `~/.config/orca-glass/dismissed.json`\n')
  const calls: string[][] = []
  const run: OrcaRunner = async (args) => (calls.push(args), { code: 0, stdout: '{"ok":true,"result":{}}', stderr: '' })
  const be = orcaBotBackend({ botsDir: join(root, 'bots'), glassHome, run, today: () => '2026-12-16' })
  const bot = await be.prepare!({ id: 'research', name: 'Research', purpose: '논문 찾아 요약', createdAt: 1 })
  assert.equal(bot.home, join(root, 'bots', 'research'))
  const rules = readFileSync(join(bot.home!, 'CLAUDE.md'), 'utf8')
  assert.match(rules, /^# Research\n/)
  assert.match(rules, /\*\*할 일: 논문 찾아 요약\*\*/)
  assert.match(rules, /run-create --objective "\[bot:research\] Research"/)
  assert.match(rules, /너\(Research, 봇\)/)
  assert.match(rules, /"Research에게 묻기"/)
  assert.match(rules, /Orca Glass 0\.6\.0/, 'the app name stays')
  assert.match(rules, /\(Glass 알림\)/)
  assert.match(rules, /dismissed-research\.json/)
  assert.doesNotMatch(rules, /HANDOVER/, 'Glass\'s own introduction is not copied')
  assert.equal(readFileSync(join(bot.home!, 'NOTES.md'), 'utf8'), '# Research 메모\n\n- 2026-12-16: 소유자가 안경에서 만듦. 할 일: 논문 찾아 요약\n')
  assert.deepEqual(calls[0], ['repo', 'add', '--path', bot.home!, '--kind', 'folder', '--json'])
  assert.match(be.firstMessage!(bot), /\[bot:research\] Research/)
  // Made again after 봇 끄기: rules kept, a line in its notes.
  await be.prepare!({ ...bot, purpose: '특허도' })
  assert.match(readFileSync(join(bot.home!, 'NOTES.md'), 'utf8'), /다시 켬. 할 일: 특허도/)
  assert.match(botRules(null, bot), /확인 필요:/, 'fallback rules still carry the confirm convention')
  // 0.7.3: every bot decides itself where a request goes, and starts workers that show in 전체 보기.
  assert.match(botRules(null, bot), /요청 나누기[\s\S]*worker-start[\s\S]*전체 보기/)
  const glassRules = '# Glass\n\n소개\n\n## 요청 나누기 (0.7.3)\n\nGlass 는 `orca orchestration worker-start` 로 띄운다.\n'
  assert.match(botRules(glassRules, bot), /## 요청 나누기[\s\S]*Research 는 `orca orchestration worker-start`/)
})

test('봇 삭제: stops only that bot\'s live sessions, closes it, moves its folder and files to the trash; Glass cannot be deleted', async () => {
  const { mkdirSync } = await import('node:fs')
  const { purgeTrash } = await import('../src/trash.ts')
  const dir = mkdtempSync(join(tmpdir(), 'bots-del-'))
  const trashDir = join(dir, 'trash')
  const forgot: string[] = []
  const reg = new BotRegistry({
    backend: {
      name: 'fake',
      prepare: async (b) => {
        const home = join(dir, 'homes', b.id)
        mkdirSync(home, { recursive: true })
        writeFileSync(join(home, 'CLAUDE.md'), `# ${b.name}`)
        writeFileSync(join(home, 'NOTES.md'), '메모')
        return { ...b, home }
      },
      forget: async (b) => (forgot.push(b.id), {}),
      firstMessage: (b) => `새 봇 ${b.name} 시작: ${b.purpose}`,
    },
    defaultBot: { id: 'glass', name: 'Glass', purpose: '기본 봇' },
    file: join(dir, 'bots.json'),
    trashDir,
    stateFiles: (bot) => [join(dir, `turns-${bot.id}.json`), join(dir, `dismissed-${bot.id}.json`), join(dir, `session-${bot.id}`)],
    make: (bot: BotSpec) => new TurnManager({
      adapter: new FakeAdapter({ stepMs: 2, workers: !!bot.isDefault, botName: bot.name }),
      botName: bot.name, allowlist: DEFAULT_ALLOWLIST,
      stateFile: join(dir, bot.isDefault ? 'turns.json' : `turns-${bot.id}.json`),
      dismissedFile: bot.isDefault ? undefined : join(dir, `dismissed-${bot.id}.json`),
    }),
  })
  reg.startAll()
  const b = await serve(reg)
  try {
    const made = await b.api('POST', '/bots', { name: 'Scratch', purpose: '지울 봇' })
    await b.drain(made.json.turnId)
    const r = await b.api('POST', '/turn?bot=scratch', { text: '새 세션으로 시작: 시험 작업' })
    await b.drain(r.json.turnId)
    const live = (await b.api('GET', '/sessions?bot=scratch')).json.sessions.filter((s: any) => !s.main && s.state !== 'done')
    assert.equal(live.length, 1)
    const glassLive = (await b.api('GET', '/sessions')).json.sessions.filter((s: any) => !s.main && s.state !== 'done').length
    assert.ok(existsSync(join(dir, 'turns-scratch.json')))

    assert.equal((await b.api('POST', '/bots/delete', { id: 'glass' })).status, 409)
    assert.equal((await b.api('POST', '/bots/delete', { id: 'nope' })).status, 404)
    const del = await b.api('POST', '/bots/delete', { id: 'scratch' })
    assert.equal(del.status, 200)
    assert.equal(del.json.stopped, 1, 'its one live session was stopped')
    assert.deepEqual(del.json.warnings, [])
    assert.deepEqual(forgot, ['scratch'], 'unregistered in the backend')
    assert.equal((await b.api('GET', '/sessions')).json.sessions.filter((s: any) => !s.main && s.state !== 'done').length, glassLive, 'Glass\'s sessions untouched')
    // Gone from the list and from bots.json; the files are in the trash with a restore note.
    assert.deepEqual((await b.api('GET', '/bots')).json.bots.map((x: any) => x.id), ['glass'])
    assert.equal((await b.api('GET', '/sessions?bot=scratch')).status, 404)
    assert.ok(!existsSync(join(dir, 'homes', 'scratch')))
    assert.ok(!existsSync(join(dir, 'turns-scratch.json')))
    assert.ok(del.json.trash.startsWith(join(trashDir, 'scratch-')))
    assert.equal(readFileSync(join(del.json.trash, 'scratch', 'NOTES.md'), 'utf8'), '메모')
    assert.ok(existsSync(join(del.json.trash, 'turns-scratch.json')))
    assert.match(readFileSync(join(del.json.trash, 'RESTORE.txt'), 'utf8'), /Scratch[\s\S]*되돌리기/)
    const saved = JSON.parse(readFileSync(join(dir, 'bots.json'), 'utf8'))
    assert.deepEqual([saved.bots.length, saved.deleted], [0, ['scratch']])
    // Its id is never reused (its old Runs stay its own), and a new bot of that name is a new bot.
    assert.ok(reg.known().has('scratch'))
    const again = await b.api('POST', '/bots', { name: 'Scratch', purpose: '새로' })
    assert.deepEqual([again.json.bot.id, again.json.revived], ['scratch-2', false])
    await b.drain(again.json.turnId)
    // The trash keeps 7 days.
    assert.deepEqual(purgeTrash(trashDir), [])
    assert.equal(purgeTrash(trashDir, 7 * 24 * 3600_000, Date.now() + 8 * 24 * 3600_000).length, 1)
  } finally {
    await b.close()
  }
})

test('작업 현황 정리: waiting first, at most 6 lines, a group has no line of its own', () => {
  const now = Date.now()
  const w = (id: string, state: 'answer' | 'working' | 'done', summary = '', extra = {}) => ({ id, name: id, state, summary, updatedAt: now - 1000, ...extra })
  const rows = [
    { id: 'main', name: 'Glass', main: true, state: 'working' as const, summary: '결제 모듈 고치는 중' },
    w('결제', 'answer', '재시도는 몇 번?'), w('로그인', 'answer', '토큰 만료 시간?'), w('검색', 'answer', '정렬?'),
    w('입력 검증', 'working'), w('README', 'working'), w('문서', 'working'), w('빌드', 'working'),
    w('옛 일', 'done', '', { old: true, updatedAt: now - 86400_000 }), w('배포 준비', 'done'),
  ]
  const s = botStatus('Glass', rows, 6, now)
  assert.ok(s.lines.length <= 6)
  assert.match(s.lines[0], /^○ Glass: 작업 중 — 결제 모듈/)
  assert.match(s.lines[1], /^● 결제: 재시도는 몇 번\?/)
  assert.ok(s.lines.some((l) => /답변 기다림 \d개 더/.test(l)) || s.lines.filter((l) => l.startsWith('● ')).length >= 3)
  assert.ok(s.lines.some((l) => /^○ 작업 중 4: 입력 검증, README, 문서 외 1$/.test(l)), s.lines.join(' / '))
  assert.ok(s.lines.some((l) => /^■ 완료 2 \(최근: 배포 준비\)$/.test(l)), s.lines.join(' / '))
  assert.deepEqual(s.counts, { answer: 3, working: 4, done: 2 })
  const g = botStatus('Even2 (Mac)', [w('a', 'working')], 6, now)
  assert.deepEqual(g.lines, ['○ 작업 중 1: a'])
  assert.deepEqual(botStatus('Glass', [{ id: 'main', name: 'Glass', main: true, state: 'done', summary: '' }]).lines, ['■ Glass: 쉬는 중', '세션 없음 · 시킬 일을 말하면 세션을 띄워요'])
})
