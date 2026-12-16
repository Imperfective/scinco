// Runs inside the real VS Code (extensionTestsPath). The INSTALLED Scinco Link (.vsix) does the
// work; this only pairs it, opens two files and keeps the window up while run.mjs drives it from
// the glasses' side, then reports what the editor saw (notifications, the active file).
'use strict'
const vscode = require('vscode')
const fs = require('node:fs')
const path = require('node:path')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

exports.run = async function run() {
  const env = process.env
  const report = (o) => fs.writeFileSync(env.SCINCO_REPORT, JSON.stringify(o, null, 1))
  const ext = vscode.extensions.getExtension('scinco.scinco-link')
  if (!ext) {
    report({ error: 'scinco.scinco-link is not installed', installed: vscode.extensions.all.map((e) => e.id).filter((x) => !x.startsWith('vscode.')) })
    throw new Error('scinco-link not installed')
  }
  await ext.activate()
  const ws = vscode.workspace.workspaceFolders[0].uri.fsPath
  // Two open files; bad.ts has a type error the built-in TypeScript reports.
  await vscode.window.showTextDocument(vscode.Uri.file(path.join(ws, 'README.md')), { preview: false })
  await vscode.window.showTextDocument(vscode.Uri.file(path.join(ws, 'src', 'bad.ts')), { preview: false })
  const ok = await vscode.commands.executeCommand('scinco.connectWith', { url: env.SCINCO_URL, code: env.SCINCO_CODE })
  fs.writeFileSync(env.SCINCO_READY, JSON.stringify({ paired: ok, version: ext.packageJSON.version, app: vscode.env.appName }))
  for (let i = 0; i < 1800 && !fs.existsSync(env.SCINCO_DONE); i++) await sleep(100)
  report({
    paired: ok,
    version: ext.packageJSON.version,
    notifications: await vscode.commands.executeCommand('scinco.notifications'),
    activeFile: vscode.window.activeTextEditor?.document.uri.fsPath ?? null,
    activeLine: vscode.window.activeTextEditor ? vscode.window.activeTextEditor.selection.active.line + 1 : null,
  })
}
