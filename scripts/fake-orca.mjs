#!/usr/bin/env node
// A stand-in `orca` CLI for install tests (no Orca, no Claude): enough of the commands the
// installer and the bridge's orca adapter use. State lives in $FAKE_ORCA_STATE (default
// ~/.fake-orca.json). A chat answers every message at once: "(fake Orca) <bot dir>: got <text>",
// and a message containing "confirm"/"확인" gets a decision block.
//
// A state file with `bots: [{id, name}]` and `items: [...]` (rows of `bot item list`, plus `bot`) also
// has Orca bots with a Home Chat and their Items. A chat told the owner's answer to an item
// ("항목 답변 (#12 …): …" / "Item answer (#12 …): …") takes the item out of Needs you, like a real
// bot would with `bot item set`. `oldOrca: true` refuses the item commands, like an Orca without them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'

const file = process.env.FAKE_ORCA_STATE ?? join(homedir(), '.fake-orca.json')
const st = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { repos: [], chats: {}, n: 0, req: 0 }
const was = JSON.stringify(st)
// Only when something changed: commands run side by side, and a reader must not undo a writer.
const save = () => JSON.stringify(st) !== was && writeFileSync(file, JSON.stringify(st))
const args = process.argv.slice(2).filter((a) => a !== '--json')
const ok = (result) => (console.log(JSON.stringify({ id: 'fake', ok: true, result })), save(), process.exit(0))
const fail = (message, code = 1) => (console.log(JSON.stringify({ ok: false, error: { message } })), save(), process.exit(code))
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const bare = (id) => String(id ?? '').replace(/^orca_session_id:/, '')
const [a, b] = args

if (a === 'status') ok({ app: { running: false }, runtime: { state: 'ready', reachable: true, appVersion: 'fake-1.0' } })
if (a === 'agent' && b === 'installed') ok({ agents: [{ id: 'claude', name: 'Claude', default: true }] })
if (a === 'repo' && b === 'add') {
  const path = opt('--path')
  if (st.repos.includes(path)) fail('repo already exists')
  st.repos.push(path)
  ok({ repo: { path } })
}
if (a === 'repo' && b === 'hide') ok({ hidden: true })
if (a === 'agent' && b === 'models') ok({ models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }] })
if (a === 'agent' && b === 'list') {
  ok({ agents: Object.entries(st.chats).filter(([, c]) => !c.closed).map(([id, c]) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', worktreeId: `r::${c.dir}`, title: basename(c.dir) })) })
}
if (a === 'agent' && b === 'launch') {
  const dir = String(opt('--worktree') ?? '').replace(/^path:/, '')
  if (!st.repos.includes(dir)) fail(`not a repo: ${dir}`)
  const id = `fake-${++st.n}`
  st.chats[id] = { dir, entries: [] }
  ok({ outcome: { kind: 'chat', orcaSessionId: id } })
}
if (a === 'agent' && b === 'show') {
  const c = st.chats[bare(args[2])]
  ok({ places: c && !c.closed ? [{ state: 'done' }] : [] })
}
if (a === 'agent' && b === 'send') {
  const c = st.chats[bare(args[2])]
  if (!c || c.closed) fail('chat not found')
  const text = args[3]
  const req = `req-${++st.req}`
  const answered = /^(?:항목 답변|Item answer) \(#(\d+)/.exec(text)?.[1]
  for (const i of st.items ?? []) if (c.bot && i.bot === c.bot && String(i.number) === answered) Object.assign(i, { status: 'in_progress', question: null, version: (i.version ?? 1) + 1 })
  if (args.includes('--now')) ok({ requestId: req })
  c.entries.push({ kind: 'message', role: 'user', text })
  const reply = answered ? `(fake Orca) ${basename(c.dir)}: item #${answered} goes on: ${text.split('\n')[0].slice(0, 120)}` : /confirm|확인 필요|확인해/i.test(text) && !/^(확인 응답|Decision):/.test(text)
    ? `(fake Orca) ${basename(c.dir)}: got it.\n\n확인 필요: Go ahead?\n- Yes (추천)\n- No`
    : `(fake Orca) ${basename(c.dir)}: got "${text.slice(0, 80)}"`
  c.entries.push({ kind: 'message', role: 'assistant', text: reply })
  ok({ requestId: req, status: 'accepted' })
}
if (a === 'agent' && b === 'read') ok({ entries: (st.chats[bare(args[2])]?.entries ?? []).slice(-100) })
if (a === 'agent' && b === 'wait') ok({ status: 'done', outcome: 'success' })
if (a === 'orchestration' && b === 'worker-list') ok({ workers: [] })
if (a === 'orchestration' && b === 'run-list') ok({ runs: [] })
const named = (x) => (st.bots ?? []).find((y) => y.id === x || y.name === x)
if (a === 'bot' && b === 'list') ok({ bots: st.bots ?? [] })
if (a === 'bot' && b === 'chats') {
  const bot = named(opt('--bot'))
  if (!bot) ok({ chats: [] })
  let [id] = Object.entries(st.chats).find(([, c]) => c.bot === bot.id && !c.closed) ?? []
  if (!id) st.chats[(id = `fake-home-${bot.id}`)] = { dir: `/${bot.id}`, bot: bot.id, entries: [] }
  ok({ chats: [{ id, home: true, closed: false }] })
}
if (a === 'bot' && b === 'item' && args[2] === 'list' && !st.oldOrca) {
  const bot = named(opt('--bot'))
  if (!bot) fail(`No bot named ${opt('--bot')}`)
  const status = opt('--status')?.replace('-', '_')
  ok({ items: (st.items ?? []).filter((i) => i.bot === bot.id && (!status || i.status === status)).map(({ bot: botId, ...i }) => ({ ...i, owner: { botId, name: bot.name } })) })
}
if (a === 'bot' && b === 'item' && st.oldOrca) fail(`Unknown command: ${args.slice(0, 3).join(' ')}`)
fail(`fake orca: unsupported ${args.join(' ')}`, 2)
