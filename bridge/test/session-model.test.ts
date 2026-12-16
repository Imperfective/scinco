// 0.8.5: a session's model / effort from the glasses. Chats go through Orca's chat options; a
// Claude Code terminal gets /model and /effort typed in (a fake terminal here that answers like
// Claude Code 2.1 and, like it, saves the choice as the user's default, which the bridge puts back).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, statSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaAdapter, type OrcaRunner } from '../src/adapters/orca.ts'
import { parseClaudeTerminal, restoreDefaults, snapshotDefaults } from '../src/session-model.ts'
import { startBridge } from './helpers.ts'
import { FakeAdapter } from '../src/adapters/fake.ts'

const CATALOG = [
  { id: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }, { value: 'max' }] },
  { id: 'claude-sonnet-5-5', resolvedModel: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] },
  { id: 'claude-haiku-5-5', resolvedModel: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: [] },
]
const LABEL: Record<string, string> = { 'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5' }

/** A Claude Code TUI behind `orca terminal send/read`: handles /model and /effort like 2.1.318. */
class FakeClaudeTerminal {
  lines = [' ▐▛███▛█   Claude Code v2.1.318', '▝▜██████▀  Sonnet 5.5 · Claude Ultra', ' ▝▝   ▝▝   ~/ws/a', '                ◐ medium · /effort', '❯ ']
  typed: string[] = []
  model = 'claude-sonnet-5-5'
  effort = 'medium'
  settingsFile: string
  silent: boolean
  constructor(settingsFile: string, silent = false) {
    this.settingsFile = settingsFile
    this.silent = silent
  }
  /** Saves as the default for new sessions, as Claude Code does. */
  private saveDefault(key: string, value: unknown) {
    const j = JSON.parse(readFileSync(this.settingsFile, 'utf8'))
    if (key === 'model') j.model = value
    else j.modelSettings = { ...(j.modelSettings ?? {}), [this.model]: { effortLevel: value } }
    writeFileSync(this.settingsFile, JSON.stringify(j, null, 2))
  }
  /** Typed but not sent (Orca's `draft`). */
  draft = ''
  /** Enters the slash-command menu swallows (as Claude Code 2.1.348 did once). */
  swallow = 0
  send(raw: string) {
    if (raw !== '\r') return void (this.draft += raw)
    if (this.swallow > 0) return void this.swallow--
    const text = this.draft
    this.draft = ''
    this.typed.push(text)
    this.lines.push(`❯ ${text}`)
    if (this.silent) return
    let m = /^\/model (\S+)$/.exec(text)
    if (m) {
      this.model = m[1]
      this.lines.push(`  ⎿  Set model to ${LABEL[m[1]] ?? m[1]} and saved as your default for new sessions`)
      this.saveDefault('model', m[1])
    }
    m = /^\/effort (\w+)$/.exec(text)
    if (m) {
      this.effort = m[1]
      this.lines.push(`  ⎿  Set effort level to ${m[1]} (saved as your default for new sessions): …`)
      this.saveDefault('effort', m[1])
    }
  }
}

function setup(opts: { agentState?: string; silent?: boolean; codex?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'scinco-model-'))
  const settingsFile = join(dir, 'settings.json')
  writeFileSync(settingsFile, JSON.stringify({ model: 'opus[1m]', theme: 'dark' }, null, 2))
  chmodSync(settingsFile, 0o600)
  writeFileSync(join(dir, 'session'), 'orca_session_id:g1\n')
  const term = new FakeClaudeTerminal(settingsFile, opts.silent)
  const now = Date.now()
  const agents = [
    { orcaSessionId: 'w1', kind: 'terminal', agent: opts.codex ? 'codex' : 'claude', state: opts.agentState ?? 'done', worktreeId: 'r::/ws/a', title: '결제', updatedAt: String(now) },
    { orcaSessionId: 'w2', kind: 'chat', agent: 'codex', state: 'working', worktreeId: 'r::/ws/b', title: '문서', updatedAt: String(now - 1000) },
    { orcaSessionId: 'w3', kind: 'terminal', agent: 'claude', state: 'done', worktreeId: 'r::/ws/c', title: '로그', updatedAt: String(now - 2000) },
  ]
  const workers = [
    { dispatchId: 'ctx_a1', state: 'ready', outcome: opts.agentState === 'working' ? 'in_progress' : 'succeeded', liveness: 'live', terminal: 'term_a', terminalState: 'active', workspace: 'r::/ws/a' },
    { dispatchId: 'ctx_b2', state: 'ready', outcome: 'in_progress', liveness: 'live', workspace: 'r::/ws/b' },
    { dispatchId: 'ctx_c3', state: 'succeeded', liveness: 'exited', terminal: 'term_c', terminalState: 'released', workspace: 'r::/ws/c' },
  ]
  const calls: string[][] = []
  const run: OrcaRunner = async (args) => {
    calls.push(args)
    const ok = (result: unknown) => ({ code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '' })
    if (args[0] === 'agent' && args[1] === 'list') return ok({ agents })
    if (args[0] === 'agent' && args[1] === 'models') return ok({ agent: args[3], models: args[3] === 'claude' ? CATALOG : [{ id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', efforts: [{ value: 'low' }, { value: 'high' }] }] })
    if (args[1] === 'worker-list') return ok({ workers })
    if (args[0] === 'agent' && args[1] === 'show') return ok({ places: [{ state: 'done' }] })
    if (args[0] === 'terminal' && args[1] === 'read') return ok({ terminal: { handle: 'term_a', tail: [...term.lines], ...(term.draft ? { draft: term.draft } : {}) } })
    if (args[0] === 'terminal' && args[1] === 'send') {
      assert.ok(!args.includes('--enter'), 'Enter goes on its own')
      term.send(args[args.indexOf('--text') + 1])
      return ok({ accepted: true })
    }
    return { code: 1, stdout: '{"ok":false,"error":{"message":"unexpected"}}', stderr: '' }
  }
  // The Codex chat's options, as Orca's runtime answers them.
  const chat = { model: 'gpt-5.6-luna', effort: 'low' }
  const rpcCalls: Array<[string, any]> = []
  const rpc = async (method: string, params: any) => {
    rpcCalls.push([method, params])
    if (method === 'agentSession.options' && params.sessionId === 'w2') {
      return { models: [{ id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', efforts: [{ value: 'low' }, { value: 'high' }] }, { id: 'gpt-6-astra', label: 'GPT-6-Astra', efforts: [{ value: 'medium' }, { value: 'high' }] }], current: { ...chat } }
    }
    if (method === 'agentSession.setOption' && params.envelope.sessionId === 'w2') return void ((chat as any)[params.key] = params.value)
    throw new Error(`unexpected ${method}`)
  }
  const adapter = new OrcaAdapter({
    target: 'home:/srv/glass-home', sessionFile: join(dir, 'session'), run, rpc,
    claudeSettingsFile: settingsFile, terminalPollMs: 5, terminalWaitMs: 200,
  })
  return { adapter, term, calls, rpcCalls, settingsFile, chat }
}

test('session model 0.8.5: which sessions offer it (chat any agent, Claude terminal open; not Codex terminal, not a closed one)', async () => {
  const { adapter } = setup()
  const list = await adapter.sessions()
  assert.deepEqual(list.map((s) => [s.name, s.agent, s.settings ?? null]), [['결제', 'claude', 'terminal'], ['문서', 'codex', 'chat'], ['로그', 'claude', null]])
  const codex = setup({ codex: true })
  assert.equal((await codex.adapter.sessions())[0].settings, undefined, 'a Codex terminal: /model has no argument form, hidden')
  await assert.rejects(adapter.sessionSettings('ctx_c3'), /바꿀 수 없어요/)
})

test('session model 0.8.5: Claude Code terminal, /model then /effort typed in, read back, user default put back', async () => {
  const { adapter, term, settingsFile } = setup()
  const st = await adapter.sessionSettings('ctx_a1')
  assert.deepEqual([st.model, st.modelLabel, st.effort, st.busy], ['claude-sonnet-5-5', 'Sonnet 5.5', 'medium', undefined], 'read off the banner and the effort badge')
  assert.deepEqual(st.models.map((m) => m.label), ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'])
  assert.deepEqual(st.efforts, ['low', 'medium', 'high'])
  const mode = statSync(settingsFile).mode & 0o777
  const after = await adapter.setSessionSettings('ctx_a1', { model: 'claude-opus-5-5', effort: 'xhigh' })
  assert.deepEqual(term.typed, ['/model claude-opus-5-5', '/effort xhigh'])
  assert.deepEqual([term.model, term.effort], ['claude-opus-5-5', 'xhigh'], 'the same running session switched (conversation kept)')
  assert.deepEqual([after.model, after.modelLabel, after.effort], ['claude-opus-5-5', 'Opus 5.5', 'xhigh'])
  assert.deepEqual(after.efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), { model: 'opus[1m]', theme: 'dark' }, 'only this session changed, not the default for new sessions')
  assert.equal(statSync(settingsFile).mode & 0o777, mode)
  // The menu swallows the first Enter: sent again while the text still sits in the prompt.
  term.swallow = 1
  await adapter.setSessionSettings('ctx_a1', { model: 'claude-sonnet-5-5' })
  assert.deepEqual(term.typed.slice(2), ['/model claude-sonnet-5-5'])
  term.typed.splice(2)
  // Something typed by hand and not sent: left alone.
  term.draft = '이거 하다 말았'
  await assert.rejects(adapter.setSessionSettings('ctx_a1', { effort: 'low' }), (err: any) => err.status === 409)
  assert.equal(term.draft, '이거 하다 말았')
  term.draft = ''
  // Effort only: no /model typed.
  await adapter.setSessionSettings('ctx_a1', { effort: 'low' })
  assert.deepEqual(term.typed.slice(2), ['/effort low'])
  // Settings file still the user's own after all of it.
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), { model: 'opus[1m]', theme: 'dark' })
  // Haiku has no levels: refused before typing anything.
  await assert.rejects(adapter.setSessionSettings('ctx_a1', { effort: 'max', model: 'claude-haiku-5-5' }), /지원하지 않아요/)
  await assert.rejects(adapter.setSessionSettings('ctx_a1', { model: 'gpt-x' }), /unknown model/)
})

test('session model 0.8.5: a Claude terminal that is working or asking is not typed into', async () => {
  const { adapter, term } = setup({ agentState: 'working' })
  const st = await adapter.sessionSettings('ctx_a1')
  assert.match(st.busy ?? '', /지금은 바꿀 수 없어요/)
  await assert.rejects(adapter.setSessionSettings('ctx_a1', { model: 'claude-opus-5-5' }), (err: any) => err.status === 409)
  assert.deepEqual(term.typed, [])
})

test('session model 0.8.5: no confirmation from the terminal = an error, and the default is still put back', async () => {
  const { adapter, settingsFile } = setup({ silent: true })
  // Something else changes the file meanwhile: kept; only the model keys are restored.
  const j = JSON.parse(readFileSync(settingsFile, 'utf8'))
  writeFileSync(settingsFile, JSON.stringify({ ...j, model: 'sonnet', modelSettings: { x: 1 } }))
  const snap = snapshotDefaults(settingsFile)
  writeFileSync(settingsFile, JSON.stringify({ model: 'haiku', theme: 'light' }))
  assert.equal(restoreDefaults(settingsFile, snap), true)
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')), { model: 'sonnet', theme: 'light', modelSettings: { x: 1 } })
  await assert.rejects(adapter.setSessionSettings('ctx_a1', { model: 'claude-opus-5-5' }), (err: any) => err.status === 504 && /확인 줄이 안 보여요/.test(err.message))
})

test('session model 0.8.5: a Codex chat through Orca chat options, labels from the catalog', async () => {
  const { adapter, rpcCalls, chat } = setup()
  const st = await adapter.sessionSettings('ctx_b2')
  assert.deepEqual([st.model, st.modelLabel, st.effort, st.efforts], ['gpt-5.6-luna', 'GPT-5.6-Luna', 'low', ['low', 'high']])
  const after = await adapter.setSessionSettings('orca_session_id:w2', { model: 'gpt-6-astra', effort: 'high' })
  assert.deepEqual(chat, { model: 'gpt-6-astra', effort: 'high' })
  assert.deepEqual([after.modelLabel, after.effort], ['GPT-6-Astra', 'high'])
  assert.deepEqual(rpcCalls.filter(([m]) => m === 'agentSession.setOption').map(([, p]) => [p.envelope.sessionId, p.key, p.value]), [['w2', 'model', 'gpt-6-astra'], ['w2', 'effort', 'high']])
})

test('session model 0.8.5: the terminal parser (banner with effort, Set model, badge, 1M)', () => {
  assert.deepEqual(parseClaudeTerminal(['▝▜██████▀  Opus 5.5 with high effort · Claude Ultra']), { label: 'Opus 5.5', effort: 'high' })
  assert.deepEqual(parseClaudeTerminal(['▝▜██████▀  Opus 5.5 (1M context) · Claude Max', '  ⎿  Set model to Sonnet 5.5 and saved as your default', '  ◐ low · /effort']), { label: 'Sonnet 5.5', effort: 'low' })
  assert.deepEqual(parseClaudeTerminal(['▝▜██████▀  Opus 5.5 (1M context) · Claude Max']), { label: 'Opus 5.5 (1M)' })
  assert.deepEqual(parseClaudeTerminal(['hello']), {})
})

test('session model 0.8.5: HTTP GET/POST /sessions/settings (fake backend), terminal busy while working', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1, workers: true }))
  try {
    const list = (await b.api('GET', '/sessions')).json.sessions as any[]
    assert.equal(list.find((s) => s.id === 'fake-w1').settings, 'chat')
    assert.equal(list.find((s) => s.id === 'fake-w2').settings, 'terminal')
    assert.equal(list.find((s) => s.id === 'fake-w3').settings, undefined)
    const st = await b.api('GET', '/sessions/settings?id=fake-w2')
    assert.equal(st.json.modelLabel, 'Sonnet 5.5')
    const after = await b.api('POST', '/sessions/settings', { id: 'fake-w2', model: 'claude-opus-5-5', effort: 'high' })
    assert.deepEqual([after.status, after.json.modelLabel, after.json.effort], [200, 'Opus 5.5', 'high'])
    assert.equal((await b.api('GET', '/sessions/settings?id=fake-w1')).json.busy, undefined, 'a chat can change any time')
    assert.equal((await b.api('POST', '/sessions/settings', { id: 'fake-w3', model: 'opus' })).status, 409)
    assert.equal((await b.api('POST', '/sessions/settings', { id: 'fake-w2', model: 'a b' })).status, 400, 'nothing with spaces goes into a terminal')
    assert.equal((await b.api('GET', '/sessions/settings')).status, 400)
  } finally {
    await b.close()
  }
})
