#!/usr/bin/env node
// Stand-in for the Scinco Link extension (screenshots / demos): registers "demo-app" with a bridge
// and answers its commands with canned problems, files and tasks.
//   node fake-editor.mjs <bridge-url> <token>
const [base, token] = process.argv.slice(2)
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
const ws = '/home/me/projects/demo-app'
const hello = await fetch(`${base}/editors/hello`, { method: 'POST', headers: H, body: JSON.stringify({ id: 'demo-editor', name: 'demo-app', app: 'vscode', version: '1.107.0', workspace: [ws], activeFile: `${ws}/src/server.ts`, diagnostics: { errors: 2, warnings: 3 } }) }).then((r) => r.json())
const answers = {
  diagnostics: { errors: 2, warnings: 3, items: [
    { path: `${ws}/src/server.ts`, line: 212, severity: 'error', message: "Property 'agents' does not exist on type 'ServerOptions'." },
    { path: `${ws}/src/hub.ts`, line: 88, severity: 'error', message: "Cannot find name 'realpath'." },
    { path: `${ws}/src/main.ts`, line: 40, severity: 'warning', message: "'run' is declared but its value is never read." },
  ] },
  files: { files: [{ path: `${ws}/src/server.ts`, active: true }, { path: `${ws}/README.md`, active: false }] },
  tasks: { tasks: ['build', 'test', 'lint'] },
}
const res = await fetch(`${base}/editors/stream?id=${hello.id}`, { headers: H })
let buf = ''
for await (const chunk of res.body) {
  buf += new TextDecoder().decode(chunk)
  let i
  while ((i = buf.indexOf('\n\n')) >= 0) {
    const block = buf.slice(0, i)
    buf = buf.slice(i + 2)
    const data = block.split('\n').find((l) => l.startsWith('data: '))
    if (!/^event: command/m.test(block) || !data) continue
    const m = JSON.parse(data.slice(6))
    const result = answers[m.action] ?? { done: m.action, args: m.args }
    await fetch(`${base}/editors/result`, { method: 'POST', headers: H, body: JSON.stringify({ id: hello.id, commandId: m.commandId, ok: true, result }) })
  }
}
