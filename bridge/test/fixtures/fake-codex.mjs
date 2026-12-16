#!/usr/bin/env node
// Stand-in for `codex app-server` (JSON-RPC over stdio, v2 methods). One turn: a command that needs
// approval, a file change that needs approval, a request_user_input question, the final answer.
// "slow" in the input: waits for turn/interrupt. Writes everything it receives to FAKE_LOG.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const log = (o) => process.env.FAKE_LOG && appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\n')
log({ argv: process.argv.slice(2), orca: Object.keys(process.env).filter((k) => k.startsWith('ORCA_')) })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const note = (method, params) => out({ jsonrpc: '2.0', method, params })
const waiting = new Map()
let sid = 100
const request = (method, params) => new Promise((res) => { const id = sid++; waiting.set(id, res); out({ jsonrpc: '2.0', id, method, params }) })
let threads = 0, turns = 0
let interrupt = null
async function runTurn(threadId, turnId, text) {
  note('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [] } })
  if (/slow/.test(text)) {
    note('item/agentMessage/delta', { threadId, turnId, itemId: 'm0', delta: 'Working slowly' })
    await new Promise((r) => (interrupt = r))
    note('turn/completed', { threadId, turn: { id: turnId, status: 'interrupted', items: [], error: null } })
    return
  }
  note('item/started', { threadId, turnId, item: { type: 'agentMessage', id: 'm1', text: '', phase: 'commentary' } })
  note('item/agentMessage/delta', { threadId, turnId, itemId: 'm1', delta: 'Checking the tests.' })
  note('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: 'm1', text: 'Checking the tests.', phase: 'commentary' } })
  note('item/started', { threadId, turnId, item: { type: 'commandExecution', id: 'c1', command: "/bin/bash -lc 'git status'", status: 'inProgress' } })
  const a1 = await request('item/commandExecution/requestApproval', { threadId, turnId, itemId: 'c1', command: "/bin/bash -lc 'git status'", startedAtMs: 1 })
  note('item/completed', { threadId, turnId, item: { type: 'commandExecution', id: 'c1', command: 'git status', status: a1.decision === 'decline' ? 'declined' : 'completed', exitCode: 0, aggregatedOutput: '3 passed, 0 failed' } })
  note('item/started', { threadId, turnId, item: { type: 'fileChange', id: 'f1', changes: [{ path: 'src/a.ts', kind: 'update', diff: '' }], status: 'inProgress' } })
  const a2 = await request('item/fileChange/requestApproval', { threadId, turnId, itemId: 'f1', startedAtMs: 1 })
  note('item/completed', { threadId, turnId, item: { type: 'fileChange', id: 'f1', changes: [], status: a2.decision === 'decline' ? 'declined' : 'completed' } })
  const a3 = await request('item/tool/requestUserInput', { threadId, turnId, itemId: 'q1', autoResolutionMs: null, questions: [{ id: 'q', header: 'Plan', question: 'Ship it now?', isOther: false, isSecret: false, options: [{ label: 'Ship', description: '' }, { label: 'Wait', description: '' }] }] })
  const final = `cmd ${a1.decision}, edit ${a2.decision}, answer ${a3.answers.q.answers[0] ?? 'none'}`
  note('item/started', { threadId, turnId, item: { type: 'agentMessage', id: 'm2', text: '', phase: 'final_answer' } })
  note('item/agentMessage/delta', { threadId, turnId, itemId: 'm2', delta: final })
  note('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: 'm2', text: final, phase: 'final_answer' } })
  note('turn/completed', { threadId, turn: { id: turnId, status: 'completed', items: [], error: null } })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line)
  log(m)
  if (m.id !== undefined && !m.method) { const w = waiting.get(m.id); waiting.delete(m.id); return w?.(m.result) }
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result })
  switch (m.method) {
    case 'initialize': return reply({ userAgent: 'fake' })
    case 'thread/start': return reply({ thread: { id: `thr-${++threads}` }, model: 'gpt-fake', reasoningEffort: 'medium' })
    case 'thread/resume': return reply({ thread: { id: m.params.threadId }, model: 'gpt-fake', reasoningEffort: 'medium' })
    case 'turn/start': { const id = `turn-${++turns}`; reply({ turn: { id, status: 'inProgress', items: [] } }); void runTurn(m.params.threadId, id, m.params.input[0].text); return }
    case 'turn/steer': return reply({ turnId: m.params.expectedTurnId })
    case 'turn/interrupt': reply({}); interrupt?.(); return
    case 'model/list': return reply({ data: [{ id: 'gpt-fake', model: 'gpt-fake', displayName: 'GPT Fake', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }], nextCursor: null })
    case 'thread/unsubscribe': return reply({})
    default: if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
  }
})
