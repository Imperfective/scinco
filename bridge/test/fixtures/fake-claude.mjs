#!/usr/bin/env node
// Stand-in for `claude -p --input-format stream-json --output-format stream-json --permission-prompt-tool stdio`.
// Script per user message: init, Bash tool_use + can_use_tool, AskUserQuestion, final text, result.
// "slow" in the message: waits for an interrupt instead. Writes everything it receives to FAKE_LOG.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const log = (o) => process.env.FAKE_LOG && appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\n')
log({ argv: process.argv.slice(2), cwd: process.cwd(), orca: Object.keys(process.env).filter((k) => k.startsWith('ORCA_')) })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const resume = process.argv.indexOf('--resume')
const sid = resume > 0 ? process.argv[resume + 1] : '11111111-2222-3333-4444-555555555555'
const waiting = new Map()
let rq = 0
const askTool = (tool_name, input) => new Promise((res) => {
  const id = `req-${rq++}`
  waiting.set(id, res)
  out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name, input, permission_suggestions: [{ type: 'addRules', rules: [{ toolName: tool_name }], behavior: 'allow', destination: 'session' }] } })
})
let interrupt = null
let busy = false
const steered = []
const late = []
const replay = process.argv.includes('--replay-user-messages')
async function turn(text) {
  busy = true
  try {
    await turnBody(text)
  } finally {
    busy = false
  }
  // A steer that came too late for the turn gets its own round (and its own result), like the CLI.
  while (late.length) {
    const t = late.shift()
    if (replay) out({ type: 'user', message: { role: 'user', content: t }, isReplay: true })
    out({ type: 'assistant', message: { content: [{ type: 'text', text: `Late: ${t}` }] } })
    out({ type: 'result', subtype: 'success', is_error: false, result: `Late: ${t}`, session_id: sid })
  }
}
async function turnBody(text) {
  out({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-opus-5-5', cwd: process.cwd() })
  if (/slow/.test(text)) {
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Thinking slowly...' }] } })
    await new Promise((r) => (interrupt = r))
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sid })
    return
  }
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Looking at the project.' }, { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'rm -rf build', description: 'Clean build' } }] } })
  const r1 = await askTool('Bash', { command: 'rm -rf build', description: 'Clean build' })
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: r1.behavior === 'allow' ? 'removed' : r1.message, is_error: r1.behavior !== 'allow' } ] } })
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'AskUserQuestion', input: { questions: [{ question: 'Which DB?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] } }] } })
  const r2 = await askTool('AskUserQuestion', { questions: [{ question: 'Which DB?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: '' }, { label: 'SQLite', description: '' }] }] })
  const pick = r2.behavior === 'allow' ? r2.updatedInput.answers['Which DB?'] : 'none'
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu2', content: `answered ${pick}` }] } })
  const final = `Bash ${r1.behavior}, DB ${pick}.${steered.length ? ` Also: ${steered.splice(0).join('; ')}.` : ''}`
  out({ type: 'assistant', message: { content: [{ type: 'text', text: final }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: final, session_id: sid })
}
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line)
  log(m)
  if (m.type === 'control_request' && m.request.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
  else if (m.type === 'control_request' && m.request.subtype === 'interrupt') { out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); interrupt?.() }
  else if (m.type === 'control_response') { const w = waiting.get(m.response.request_id); waiting.delete(m.response.request_id); w?.(m.response.response) }
  else if (m.type === 'user' && busy) {
    const t = String(m.message.content)
    // Taken in at the next tool boundary (replayed), unless it says "late".
    if (/late/.test(t)) late.push(t)
    else { steered.push(t); if (replay) out({ type: 'user', message: { role: 'user', content: t }, isReplay: true }) }
  }
  else if (m.type === 'user') void turn(String(m.message.content))
})
