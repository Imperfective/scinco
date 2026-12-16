// The VS Code extension spike (vscode/extension.js) against a real bridge, with a stubbed `vscode`
// module that records what the extension does in the editor.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager } from '../src/turns.ts'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { EditorHub } from '../src/integrations/editors.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'

const TOKEN = 'editor-test-token'

function fakeVscode(bridgeUrl: string) {
  const did: any[] = []
  const secrets = new Map<string, string>([['scinco.token', TOKEN]])
  const state = new Map<string, unknown>()
  const config: Record<string, unknown> = { bridgeUrl, editorName: 'demo', runTerminalWithoutAsking: false }
  let warnAnswer: string | undefined = 'Run'
  const terminal = { name: 'Scinco', show: () => {}, sendText: (t: string) => did.push(['terminal', t]) }
  const vscode = {
    env: { appName: 'Cursor' }, version: '1.99.0',
    workspace: {
      name: 'demo', workspaceFolders: [{ uri: { fsPath: '/work/demo' } }],
      getConfiguration: () => ({ get: (k: string) => config[k], update: async (k: string, v: unknown) => (config[k] = v) }),
      openTextDocument: async (uri: any) => ({ uri }),
      onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
    },
    Uri: { file: (p: string) => ({ fsPath: p }), joinPath: (u: any, p: string) => ({ fsPath: `${u.fsPath}/${p}` }) },
    window: {
      activeTextEditor: { document: { uri: { fsPath: '/work/demo/a.ts' } } },
      terminals: [] as any[],
      tabGroups: { all: [{ tabs: [{ input: { uri: { fsPath: '/work/demo/a.ts' } }, isActive: true }, { input: { uri: { fsPath: '/work/demo/c.md' } }, isActive: false }, { input: {} }] }] },
      createTerminal: () => terminal,
      showTextDocument: async (doc: any) => (did.push(['open', doc.uri.fsPath]), { revealRange: (r: any) => did.push(['line', r.line]), set selection(_s: any) {} }),
      showInformationMessage: (m: string) => (did.push(['notify', m]), Promise.resolve(undefined)),
      showWarningMessage: async () => warnAnswer,
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      onDidChangeActiveTextEditor: () => ({ dispose() {} }),
      showInputBox: async () => undefined,
      showErrorMessage: () => {},
    },
    languages: {
      getDiagnostics: () => [
        [{ fsPath: '/work/demo/a.ts' }, [{ severity: 0, message: 'Type error', range: { start: { line: 4 } } }, { severity: 1, message: 'unused', range: { start: { line: 9 } } }]],
        [{ fsPath: '/work/demo/b.ts' }, [{ severity: 2, message: 'info', range: { start: { line: 0 } } }]],
      ],
      onDidChangeDiagnostics: () => ({ dispose() {} }),
    },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
    tasks: {
      fetchTasks: async () => [{ name: 'build' }, { name: 'test' }],
      executeTask: async (t: any) => did.push(['task', t.name]),
    },
    commands: { registerCommand: () => ({ dispose() {} }) },
    Position: class { line: number; constructor(l: number) { this.line = l } },
    Selection: class { constructor(..._a: unknown[]) {} },
    Range: class { line: number; constructor(a: any) { this.line = a.line } },
    TextEditorRevealType: { InCenter: 2 },
    StatusBarAlignment: { Right: 2 },
    ConfigurationTarget: { Global: 1 },
  }
  const context = {
    subscriptions: [] as unknown[],
    secrets: { get: async (k: string) => secrets.get(k), store: async (k: string, v: string) => void secrets.set(k, v), delete: async (k: string) => void secrets.delete(k) },
    globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => void state.set(k, v) },
  }
  return { vscode, context, did, setWarn: (a: string | undefined) => (warnAnswer = a) }
}

test('vscode extension spike: registers, opens a file, runs a task, asks before a terminal command, notifies', async () => {
  const editors = new EditorHub({ timeoutMs: 3000 })
  const manager = new TurnManager({ adapter: new FakeAdapter({ stepMs: 1, workers: false }), allowlist: DEFAULT_ALLOWLIST })
  const server = createBridgeServer({ manager, token: TOKEN, heartbeatMs: 60_000, editors })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json()) as any }
  }
  const fake = fakeVscode(base)
  const load = (Module as any)._load
  ;(Module as any)._load = function (req: string, ...rest: unknown[]) {
    return req === 'vscode' ? fake.vscode : load.call(this, req, ...rest)
  }
  const ext = createRequire(import.meta.url)('../../vscode/extension.js')
  try {
    ext.activate(fake.context)
    let list: any[] = []
    for (let i = 0; i < 50 && !list.some((e) => e.connected); i++) {
      await new Promise((r) => setTimeout(r, 20))
      list = (await api('GET', '/editors')).json.editors
    }
    assert.equal(list.length, 1)
    assert.deepEqual({ name: list[0].name, app: list[0].app, ws: list[0].workspace, file: list[0].activeFile, d: list[0].diagnostics },
      { name: 'demo', app: 'cursor', ws: ['/work/demo'], file: '/work/demo/a.ts', d: { errors: 1, warnings: 1 } })
    const probs = (await api('POST', '/editors/command', { action: 'diagnostics' })).json.result
    assert.deepEqual(probs.items.map((d: any) => [d.path, d.line, d.severity]), [['/work/demo/a.ts', 5, 'error'], ['/work/demo/a.ts', 10, 'warning']])
    assert.deepEqual((await api('POST', '/editors/command', { action: 'files' })).json.result.files, [{ path: '/work/demo/a.ts', active: true }, { path: '/work/demo/c.md', active: false }])

    const open = await api('POST', '/editors/command', { action: 'open', args: { path: 'src/x.ts', line: 3 } })
    assert.deepEqual(open.json, { ok: true, result: { opened: '/work/demo/src/x.ts' } })
    assert.deepEqual((await api('POST', '/editors/command', { action: 'tasks' })).json.result, { tasks: ['build', 'test'] })
    assert.equal((await api('POST', '/editors/command', { action: 'task', args: { name: 'test' } })).json.ok, true)
    assert.equal((await api('POST', '/editors/command', { action: 'task', args: { name: 'nope' } })).json.error, 'no task "nope"')
    assert.equal((await api('POST', '/editors/command', { action: 'terminal', args: { command: 'npm test' } })).json.ok, true)
    fake.setWarn('Cancel')
    assert.deepEqual((await api('POST', '/editors/command', { action: 'terminal', args: { command: 'rm -rf /' } })).json, { ok: false, error: 'declined in the editor' })
    assert.equal((await api('POST', '/editors/command', { action: 'notify', args: { text: 'hi from glasses' } })).json.ok, true)
    assert.equal((await api('POST', '/editors/command', { action: 'format-disk' })).status, 400)
    assert.deepEqual(fake.did, [
      ['open', '/work/demo/src/x.ts'], ['line', 2], ['task', 'test'], ['terminal', 'npm test'], ['notify', 'Scinco: hi from glasses'],
    ])
    // No token, no editors.
    assert.equal((await fetch(base + '/editors')).status, 401)
  } finally {
    ext.deactivate()
    ;(Module as any)._load = load
    editors.dispose()
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  }
})
