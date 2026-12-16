#!/usr/bin/env node
// Stand-in ACP agent (protocol v1 over stdio). One prompt: a message chunk, a tool call that needs
// permission (standard allow/reject options), a question-like permission with free labels, then
// end_turn. "slow": waits for session/cancel. Writes everything it receives to FAKE_LOG.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const log = (o) => process.env.FAKE_LOG && appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\n')
log({ argv: process.argv.slice(2), cwd: process.cwd(), orca: Object.keys(process.env).filter((k) => k.startsWith('ORCA_')) })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const waiting = new Map()
let rid = 1000, sessions = 0
const cancels = new Map()
const config = () => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [{ value: 'fast', name: 'Fast 1' }, { value: 'smart', name: 'Smart 2' }] },
  { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: effort, options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
]
let model = 'fast', effort = 'low'
const request = (method, params) => new Promise((res) => { const id = rid++; waiting.set(id, res); out({ jsonrpc: '2.0', id, method, params }) })
const update = (sessionId, update) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } })
async function prompt(id, p) {
  const sid = p.sessionId
  const text = p.prompt[0].text
  if (/slow/.test(text)) {
    update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Slowly…' } })
    await new Promise((r) => cancels.set(sid, r))
    return out({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } })
  }
  update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Working in ${process.cwd()}. ` } })
  update(sid, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Run make deploy', kind: 'execute', status: 'pending', rawInput: { command: 'make deploy' } })
  const r1 = await request('session/request_permission', { sessionId: sid, toolCall: { toolCallId: 't1', title: 'Run make deploy', kind: 'execute', rawInput: { command: 'make deploy' } }, options: [
    { optionId: 'a1', name: 'Allow', kind: 'allow_once' }, { optionId: 'a2', name: 'Always', kind: 'allow_always' }, { optionId: 'r1', name: 'Reject', kind: 'reject_once' }] })
  update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: r1.outcome.optionId === 'r1' ? 'failed' : 'completed', content: [{ type: 'content', content: { type: 'text', text: 'deployed' } }] })
  const r2 = await request('session/request_permission', { sessionId: sid, toolCall: { toolCallId: 't2', title: 'Which plan?', kind: 'think' }, options: [
    { optionId: 'p1', name: 'Plan A', kind: 'allow_once' }, { optionId: 'p2', name: 'Plan B', kind: 'allow_once' }, { optionId: 'p3', name: 'Neither', kind: 'reject_once' }] })
  update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `deploy=${r1.outcome.optionId ?? r1.outcome.outcome} plan=${r2.outcome.optionId ?? r2.outcome.outcome} model=${model}/${effort}` } })
  out({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line)
  log(m)
  if (m.id !== undefined && !m.method) { const w = waiting.get(m.id); waiting.delete(m.id); return w?.(m.result) }
  const reply = (result) => out({ jsonrpc: '2.0', id: m.id, result })
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] })
    case 'session/new': return reply({ sessionId: `fs-${++sessions}`, configOptions: config() })
    case 'session/load': return reply({ configOptions: config() })
    case 'session/set_config_option': if (m.params.configId === 'model') model = m.params.value; else effort = m.params.value; return reply({ configOptions: config() })
    case 'session/prompt': return void prompt(m.id, m.params)
    case 'session/cancel': cancels.get(m.params.sessionId)?.(); return
    default: if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
  }
})
