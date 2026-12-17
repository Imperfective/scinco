// Claude Code and Codex providers through the whole bridge, against fake CLIs that speak the real
// wire formats (test/fixtures/fake-claude.mjs, fake-codex.mjs). The real CLIs are exercised by
// scripts/try-integrations.ts (manual, uses the signed-in accounts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClaudeCodeProvider } from '../src/integrations/claude-code.ts'
import { CodexProvider } from '../src/integrations/codex.ts'
import { ACP_AGENTS, AcpProvider } from '../src/integrations/acp.ts'
import { SessionAdapter } from '../src/integrations/session-adapter.ts'
import { startBridge } from './helpers.ts'

const fixture = (f: string) => fileURLToPath(new URL(`./fixtures/${f}`, import.meta.url))
const logOf = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'scinco-int-'))
  return { dir, log: join(dir, 'log.jsonl'), sessionFile: join(dir, 'session') }
}

test('claude code: stream, Bash approval denied, AskUserQuestion answered by option, resume after a settings change', async () => {
  const { dir, log, sessionFile } = setup()
  process.env.ORCA_FAKE_PANE = 'x' // must not reach the CLI
  const provider = new ClaudeCodeProvider({ bin: fixture('fake-claude.mjs'), env: { FAKE_LOG: log } })
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir, sessionFile }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'clean and pick a db' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (ev.options) await b.api('POST', '/approve', { id: ev.id, choice: 'once', option: 'SQLite' })
      else await b.api('POST', '/approve', { id: ev.id, choice: 'deny' })
    })
    const asks = evs.filter((e) => e.type === 'approval_request') as any[]
    assert.equal(asks.length, 2)
    assert.equal(asks[0].command, 'rm -rf build')
    assert.deepEqual(asks[1].options, ['Postgres', 'SQLite'])
    assert.equal(asks[1].summary, 'Which DB?')
    assert.ok(evs.some((e) => e.type === 'delta' && e.text.includes('Looking at the project.')))
    assert.ok(evs.some((e) => e.type === 'tool' && e.name === 'Bash' && e.phase === 'start'))
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.equal(done.text, 'Bash deny, DB SQLite.')
    assert.equal(readFileSync(sessionFile, 'utf8').trim(), '11111111-2222-3333-4444-555555555555')

    const first = logOf(log)
    assert.ok(first[0].argv.includes('--permission-prompt-tool'))
    assert.equal(first[0].cwd, dir)
    assert.deepEqual(first[0].orca, [])
    const responses = first.filter((m) => m.type === 'control_response').map((m) => m.response.response)
    assert.equal(responses[0].behavior, 'deny')
    assert.deepEqual(responses[1].updatedInput.answers, { 'Which DB?': 'SQLite' })

    // Model change: the next turn restarts claude with --resume and --model.
    const s = (await b.api('POST', '/agent-settings', { model: 'sonnet', effort: 'high' })).json
    assert.equal(s.model, 'sonnet')
    assert.equal(s.modelLabel, 'Sonnet 5.5')
    const t2 = (await b.api('POST', '/turn', { text: 'again' })).json.turnId
    await b.events(t2, async (ev) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: ev.options ? 'once' : 'session' })
    })
    const starts = logOf(log).filter((m) => m.argv)
    assert.equal(starts.length, 2)
    const argv = starts[1].argv.join(' ')
    assert.match(argv, /--resume 11111111-2222-3333-4444-555555555555/)
    assert.match(argv, /--model sonnet/)
    assert.match(argv, /--effort high/)
    const last = logOf(log).filter((m) => m.type === 'control_response').at(-2).response.response
    assert.equal(last.behavior, 'allow')
    assert.equal(last.updatedPermissions[0].destination, 'session')
  } finally {
    delete process.env.ORCA_FAKE_PANE
    await b.close()
    await provider.dispose()
  }
})

test('claude code: steer while working, taken in the same turn or answered in a second round', async () => {
  const { dir, log } = setup()
  const provider = new ClaudeCodeProvider({ bin: fixture('fake-claude.mjs'), env: { FAKE_LOG: log } })
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir }))
  try {
    const t = (await b.api('POST', '/turn', { text: 'clean' })).json.turnId
    let n = 0
    const evs = await b.events(t, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (n++ === 0) {
        const r = (await b.api('POST', '/steer', { text: 'use tabs' })).json
        assert.deepEqual([r.turnId, r.steered], [t, true])
        assert.equal((await b.api('POST', '/steer', { text: 'and a late note' })).json.steered, true)
      }
      await b.api('POST', '/approve', ev.options ? { id: ev.id, option: 'SQLite' } : { id: ev.id, choice: 'once' })
    })
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.equal(done.text, 'Bash allow, DB SQLite. Also: use tabs.\n\nLate: and a late note')
    assert.equal(evs.filter((e) => e.type === 'done').length, 1)
    assert.ok(logOf(log)[0].argv.includes('--replay-user-messages'))
  } finally {
    await b.close()
    await provider.dispose()
  }
})

test('claude code: stop interrupts the running turn', async () => {
  const { dir, log } = setup()
  const provider = new ClaudeCodeProvider({ bin: fixture('fake-claude.mjs'), env: { FAKE_LOG: log } })
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'go slow' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type === 'delta') await b.api('POST', '/stop')
    })
    assert.equal((evs.at(-1) as any).status, 'cancelled')
    assert.ok(logOf(log).some((m) => m.request?.subtype === 'interrupt'))
  } finally {
    await b.close()
    await provider.dispose()
  }
})

test('codex: app-server turn with allowlisted command, file change for the session, question answered', async () => {
  const { dir, log, sessionFile } = setup()
  const provider = new CodexProvider({ bin: fixture('fake-codex.mjs'), env: { FAKE_LOG: log } })
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir, sessionFile }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'run tests and fix' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (ev.options) await b.api('POST', '/approve', { id: ev.id, choice: 'once', option: 'Wait' })
      else await b.api('POST', '/approve', { id: ev.id, choice: 'session' })
    })
    const asks = evs.filter((e) => e.type === 'approval_request') as any[]
    // git status only reads: answered by policy, the owner only sees the edit + question.
    assert.deepEqual(asks.map((a) => a.summary), ['파일 변경: src/a.ts', 'Ship it now?'])
    assert.ok(evs.some((e) => e.type === 'approval_resolved' && e.by === 'policy'))
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.equal(done.text, 'cmd accept, edit acceptForSession, answer Wait')
    assert.equal(readFileSync(sessionFile, 'utf8').trim(), 'thr-1')
    const sent = logOf(log)
    assert.deepEqual(sent[0].orca, [])
    const start = sent.find((m) => m.method === 'thread/start')
    assert.equal(start.params.cwd, dir)
    assert.equal(start.params.approvalPolicy, 'untrusted')
    assert.deepEqual((await b.api('GET', '/summary')).json.tests, { passed: 3, failed: 0 })

    const s = (await b.api('POST', '/agent-settings', { effort: 'high' })).json
    assert.equal(s.effort, 'high')
    assert.deepEqual(s.efforts, ['low', 'high'])
    assert.equal(s.modelLabel, 'GPT Fake')
  } finally {
    await b.close()
    await provider.dispose()
  }
  // A new bridge resumes the same thread from the session file.
  const provider2 = new CodexProvider({ bin: fixture('fake-codex.mjs'), env: { FAKE_LOG: log } })
  const b2 = await startBridge(new SessionAdapter({ provider: provider2, cwd: dir, sessionFile }))
  try {
    const t = (await b2.api('POST', '/turn', { text: 'go slow' })).json.turnId
    let steered = false
    const evs = await b2.events(t, async (ev) => {
      if (ev.type === 'delta' && !steered) {
        steered = true
        assert.equal((await b2.api('POST', '/steer', { text: 'also update docs' })).json.steered, true)
        await b2.api('POST', '/stop')
      }
    })
    assert.equal((evs.at(-1) as any).status, 'cancelled')
    const sent = logOf(log)
    const { cwd, approvalPolicy, sandbox } = sent.find((m) => m.method === 'thread/start').params
    assert.deepEqual(sent.find((m) => m.method === 'thread/resume')?.params, { threadId: 'thr-1', cwd, approvalPolicy, sandbox }, 'a resumed thread keeps the rules it was started with')
    assert.equal(sandbox, 'workspace-write')
    assert.equal(sent.find((m) => m.method === 'turn/steer')?.params.input[0].text, 'also update docs')
    assert.ok(sent.some((m) => m.method === 'turn/interrupt'))
  } finally {
    await b2.close()
    await provider2.dispose()
  }
})

test('codex: request_user_input as numbered options; "기타 · 말로 답하기" sends the spoken words', async () => {
  const { dir, log } = setup()
  const provider = new CodexProvider({ bin: fixture('fake-codex.mjs'), env: { FAKE_LOG: log } })
  const b = await startBridge(new SessionAdapter({ provider, cwd: dir }))
  try {
    const t = (await b.api('POST', '/turn', { text: 'ship?' })).json.turnId
    const evs = await b.events(t, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (ev.options) await b.api('POST', '/approve', { id: ev.id, text: 'after the demo on Friday' })
      else await b.api('POST', '/approve', { id: ev.id, choice: 'once' })
    })
    const q = evs.find((e) => e.type === 'approval_request' && (e as any).options) as any
    assert.deepEqual([q.summary, q.options, q.choices], ['Ship it now?', ['Ship', 'Wait'], ['once', 'deny']])
    assert.equal((evs.at(-1) as any).text, 'cmd accept, edit accept, answer after the demo on Friday')
    assert.ok(logOf(log)[0].argv.join(' ').includes('--enable default_mode_request_user_input'))
  } finally {
    await b.close()
    await provider.dispose()
  }
})

test('codex: every resume carries the configured rules and its own folder, also after the app-server died', async () => {
  const main = setup()
  const other = setup()
  const provider = new CodexProvider({ bin: fixture('fake-codex.mjs'), env: { FAKE_LOG: main.log }, approvalPolicy: 'on-request', sandbox: 'read-only' })
  const resumes = () => logOf(main.log).filter((m) => m.method === 'thread/resume').map((m) => m.params)
  const rules = { approvalPolicy: 'on-request', sandbox: 'read-only' }
  try {
    const a = await provider.start({ cwd: main.dir, resume: 'thr-a' })
    await provider.start({ cwd: other.dir, resume: 'thr-b' })
    const expected = [{ threadId: 'thr-a', cwd: main.dir, ...rules }, { threadId: 'thr-b', cwd: other.dir, ...rules }]
    assert.deepEqual(resumes(), expected)
    const server = (provider as any).server
    await server.proc.kill()
    await new Promise((r) => setTimeout(r, 20))
    await a.send('go slow')
    assert.deepEqual(resumes(), [...expected, expected[0]])
  } finally {
    await provider.dispose()
  }
})

for (const [name, make, sent] of [
  ['claude code', (log: string) => new ClaudeCodeProvider({ bin: fixture('fake-claude.mjs'), env: { FAKE_LOG: log } }), true],
  ['codex', (log: string) => new CodexProvider({ bin: fixture('fake-codex.mjs'), env: { FAKE_LOG: log } }), true],
  ['acp', (log: string) => new AcpProvider({ ...ACP_AGENTS.find((a) => a.id === 'opencode')!, prepare: undefined, command: fixture('fake-acp.mjs'), args: [], env: { FAKE_LOG: log } }), false], // takes nothing while it works
] as const) {
  test(`${name}: words given to a permission request deny it, whatever they say`, async () => {
    const { dir, log } = setup()
    const provider = make(log)
    const b = await startBridge(new SessionAdapter({ provider, cwd: dir }))
    try {
      const turnId = (await b.api('POST', '/turn', { text: 'go' })).json.turnId
      const replies: any[] = []
      const evs = await b.events(turnId, async (ev) => {
        if (ev.type !== 'approval_request') return
        if (ev.options) return void (await b.api('POST', '/approve', { id: ev.id, choice: 'once', option: ev.options[0] }))
        replies.push((await b.api('POST', '/approve', { id: ev.id, text: 'yes, allow it' })).json)
      }) as any[]
      assert.ok(replies.length > 0)
      for (const r of replies) assert.deepEqual([r.denied, r.sent], [true, sent])
      assert.ok(evs.filter((e) => e.type === 'approval_resolved' && e.by === 'user' && !e.option).every((e) => e.choice === 'deny'))
    } finally {
      await b.close()
      await provider.dispose()
    }
  })
}
