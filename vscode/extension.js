// Scinco Link (spike): registers this editor with the Scinco bridge and runs a fixed set of
// commands from the glasses. Works in VS Code and its forks (Cursor, Antigravity, Devin Desktop /
// Windsurf, VSCodium): only stable `vscode` APIs, Node's global fetch, no dependencies.
//
// Pairing: "Scinco: Connect" asks for the bridge URL and a 6-digit code from the phone / glasses
// (POST /pair/claim), and keeps the device token in SecretStorage. The extension then connects
// OUT to the bridge: POST /editors/hello, GET /editors/stream (SSE), POST /editors/result.
'use strict'
const vscode = require('vscode')

const TOKEN_KEY = 'scinco.token'
let ctx = null
let conn = null // { abort: AbortController, id }
let status = null
let editorId = null
/** Notifications shown from the glasses (newest last), for `scinco.notifications`. */
const notices = []

const cfg = () => vscode.workspace.getConfiguration('scinco')
const base = () => String(cfg().get('bridgeUrl') || '').replace(/\/+$/, '')

function appKind() {
  const n = (vscode.env.appName || '').toLowerCase()
  for (const k of ['cursor', 'antigravity', 'windsurf', 'devin', 'vscodium', 'trae', 'kiro']) if (n.includes(k)) return k
  return 'vscode'
}

function diagnostics() {
  let errors = 0
  let warnings = 0
  for (const [, list] of vscode.languages.getDiagnostics()) {
    for (const d of list) {
      if (d.severity === vscode.DiagnosticSeverity.Error) errors++
      else if (d.severity === vscode.DiagnosticSeverity.Warning) warnings++
    }
  }
  return { errors, warnings }
}

function snapshot() {
  return {
    workspace: (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath),
    activeFile: vscode.window.activeTextEditor?.document.uri.fsPath ?? '',
    diagnostics: diagnostics(),
  }
}

async function api(method, path, body) {
  const token = await ctx.secrets.get(TOKEN_KEY)
  const res = await fetch(base() + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-glass-client': `scinco-link/${appKind()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

function setStatus(text, tip) {
  if (!status) return
  status.text = text
  status.tooltip = tip
  status.show()
}

function resolvePath(p) {
  if (!p) throw new Error('path is required')
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) return vscode.Uri.file(p)
  const root = vscode.workspace.workspaceFolders?.[0]
  if (!root) throw new Error('no workspace folder for a relative path')
  return vscode.Uri.joinPath(root.uri, p)
}

/** The fixed set of things the glasses may ask. Each returns a JSON-able result or throws. */
const ACTIONS = {
  async open({ path, line }) {
    const doc = await vscode.workspace.openTextDocument(resolvePath(String(path || '')))
    const ed = await vscode.window.showTextDocument(doc, { preview: false })
    if (Number.isInteger(line) && line > 0) {
      const pos = new vscode.Position(line - 1, 0)
      ed.selection = new vscode.Selection(pos, pos)
      ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter)
    }
    return { opened: doc.uri.fsPath }
  },
  async tasks() {
    return { tasks: (await vscode.tasks.fetchTasks()).map((t) => t.name) }
  },
  async task({ name }) {
    const t = (await vscode.tasks.fetchTasks()).find((x) => x.name === name)
    if (!t) throw new Error(`no task "${name}"`)
    await vscode.tasks.executeTask(t)
    return { started: t.name }
  },
  async terminal({ command }) {
    command = String(command || '').trim()
    if (!command) throw new Error('command is required')
    if (!cfg().get('runTerminalWithoutAsking')) {
      const ok = await vscode.window.showWarningMessage(`Scinco: run "${command}" from the glasses?`, { modal: false }, 'Run', 'Cancel')
      if (ok !== 'Run') throw new Error('declined in the editor')
    }
    const term = vscode.window.terminals.find((t) => t.name === 'Scinco') || vscode.window.createTerminal('Scinco')
    term.show(true)
    term.sendText(command, true)
    return { sent: command }
  },
  /** Problems (errors first), for the glasses' "문제" list: tap one to open it at its line. */
  async diagnostics() {
    const out = []
    for (const [uri, list] of vscode.languages.getDiagnostics()) {
      for (const d of list) {
        if (d.severity > vscode.DiagnosticSeverity.Warning) continue
        out.push({ path: uri.fsPath, line: d.range.start.line + 1, severity: d.severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warning', message: String(d.message).slice(0, 200) })
      }
    }
    out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
    return { ...diagnostics(), items: out.slice(0, 30) }
  },
  /** Files open in editor tabs (most recent group first). */
  async files() {
    const seen = new Set()
    const files = []
    for (const g of vscode.window.tabGroups?.all ?? []) {
      for (const t of g.tabs) {
        const p = t.input && t.input.uri && t.input.uri.fsPath
        if (p && !seen.has(p)) (seen.add(p), files.push({ path: p, active: !!t.isActive }))
      }
    }
    return { files: files.slice(0, 30) }
  },
  async notify({ text }) {
    const shown = `Scinco: ${String(text || '').slice(0, 300)}`
    notices.push({ text: shown, at: Date.now() })
    if (notices.length > 20) notices.shift()
    void vscode.window.showInformationMessage(shown)
    return { shown: true }
  },
}

async function runCommand(msg) {
  let out
  try {
    const fn = ACTIONS[msg.action]
    if (!fn) throw new Error(`unknown action ${msg.action}`)
    out = { ok: true, result: await fn(msg.args || {}) }
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err) }
  }
  await api('POST', '/editors/result', { id: editorId, commandId: msg.commandId, ...out }).catch(() => {})
}

/** Reads the SSE stream and runs `command` events until aborted or the stream ends. */
async function stream(signal) {
  const token = await ctx.secrets.get(TOKEN_KEY)
  const res = await fetch(`${base()}/editors/stream?id=${encodeURIComponent(editorId)}`, { headers: { authorization: `Bearer ${token}` }, signal })
  if (!res.ok || !res.body) throw new Error(`stream: ${res.status}`)
  setStatus('$(glasses) Scinco', `Connected to ${base()}`)
  const dec = new TextDecoder()
  let buf = ''
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true })
    let i
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const ev = /^event: (.+)$/m.exec(block)?.[1]
      const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n')
      if (ev === 'command' && data) void runCommand(JSON.parse(data))
    }
  }
}

async function connectLoop() {
  if (conn) conn.abort.abort()
  const abort = new AbortController()
  conn = { abort }
  let wait = 1000
  while (!abort.signal.aborted) {
    try {
      if (!base() || !(await ctx.secrets.get(TOKEN_KEY))) return setStatus('$(glasses) Scinco: off', 'Run "Scinco: Connect"')
      const r = await api('POST', '/editors/hello', {
        id: editorId, name: cfg().get('editorName') || vscode.workspace.name || 'editor', app: appKind(), version: vscode.version, ...snapshot(),
      })
      editorId = r.id
      await ctx.globalState.update('scinco.editorId', editorId)
      wait = 1000
      await stream(abort.signal)
    } catch (err) {
      if (abort.signal.aborted) return
      setStatus('$(glasses) Scinco: retrying', String(err && err.message ? err.message : err))
    }
    await new Promise((r) => setTimeout(r, wait))
    wait = Math.min(wait * 2, 30_000)
  }
}

async function pair() {
  const url = await vscode.window.showInputBox({ prompt: 'Scinco bridge URL', value: base() || 'http://127.0.0.1:8787', ignoreFocusOut: true })
  if (!url) return
  const code = await vscode.window.showInputBox({ prompt: '6-digit pairing code (phone: 설정 → 기기 연결)', ignoreFocusOut: true })
  if (!code) return
  return claim(url, code)
}

/** Trades a one-time pairing code for this editor's own device token (also `scinco.connectWith`). */
async function claim(url, code) {
  const res = await fetch(url.replace(/\/+$/, '') + '/pair/claim', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.trim(), name: `${vscode.env.appName} · ${vscode.workspace.name || 'editor'}` }),
  })
  if (!res.ok) return void vscode.window.showErrorMessage(`Scinco: pairing failed (${res.status})`) || false
  const { token } = await res.json()
  await cfg().update('bridgeUrl', url.replace(/\/+$/, ''), vscode.ConfigurationTarget.Global)
  await ctx.secrets.store(TOKEN_KEY, token)
  void connectLoop()
  void vscode.window.showInformationMessage('Scinco: connected')
  return true
}

function activate(context) {
  ctx = context
  editorId = context.globalState.get('scinco.editorId') || null
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50)
  status.command = 'scinco.connect'
  context.subscriptions.push(status)
  context.subscriptions.push(vscode.commands.registerCommand('scinco.connect', pair))
  // For scripts and tests (no input boxes): executeCommand('scinco.connectWith', { url, code }).
  context.subscriptions.push(vscode.commands.registerCommand('scinco.connectWith', (a) => claim(String(a?.url || ''), String(a?.code || ''))))
  context.subscriptions.push(vscode.commands.registerCommand('scinco.notifications', () => notices.slice()))
  context.subscriptions.push(vscode.commands.registerCommand('scinco.status', () =>
    vscode.window.showInformationMessage(`Scinco: ${status?.tooltip || 'not connected'}${editorId ? ` (editor ${editorId.slice(0, 8)})` : ''}`)))
  context.subscriptions.push(vscode.commands.registerCommand('scinco.disconnect', async () => {
    conn?.abort.abort()
    await ctx.secrets.delete(TOKEN_KEY)
    setStatus('$(glasses) Scinco: off', 'Run "Scinco: Connect"')
  }))
  const push = () => editorId && api('POST', '/editors/state', { id: editorId, ...snapshot() }).catch(() => {})
  let pending = null
  const later = () => (clearTimeout(pending), (pending = setTimeout(push, 1500)))
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(push), vscode.workspace.onDidChangeWorkspaceFolders(push), vscode.languages.onDidChangeDiagnostics(later))
  void connectLoop()
}

function deactivate() {
  conn?.abort.abort()
}

module.exports = { activate, deactivate, ACTIONS }
