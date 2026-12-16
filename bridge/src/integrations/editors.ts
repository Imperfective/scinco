// Editors registered with the bridge (spike): a VS Code-family extension (vscode/ in this repo)
// connects OUT to the bridge with a paired-device token, says which workspace / file it has open,
// and executes a fixed set of commands the glasses send. No editor ever opens a port.
//
//   POST /editors/hello {id?, name, app, version, workspace[], activeFile?} -> {id}
//   GET  /editors/stream?id=<id>          SSE: `command` events {commandId, action, args} (editor side)
//   POST /editors/result {id, commandId, ok, result?, error?}
//   POST /editors/state {id, workspace?, activeFile?}
//   GET  /editors                          -> {editors: EditorInfo[]}            (glasses / phone side)
//   POST /editors/command {editor?, action, args} -> {ok, result?, error?}  waits up to 20 s
//
// Actions: open {path, line?} · task {name} · tasks {} · terminal {command} · notify {text}
//          diagnostics {} -> {errors, warnings, items[{path, line, severity, message}]} · files {} -> {files[{path, active}]}

import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { HttpError } from '../types.ts'

export const EDITOR_ACTIONS = ['open', 'task', 'tasks', 'terminal', 'notify', 'diagnostics', 'files'] as const
export type EditorAction = (typeof EDITOR_ACTIONS)[number]

export interface EditorInfo {
  id: string
  name: string
  /** vscode | cursor | antigravity | devin | vscodium ... (from vscode.env.appName) */
  app: string
  version?: string
  workspace: string[]
  activeFile?: string
  /** Problems in the editor (errors / warnings), pushed by the extension. */
  diagnostics?: { errors: number; warnings: number }
  connected: boolean
  lastSeen: number
}

interface Editor extends EditorInfo {
  stream: ServerResponse | null
  heartbeat?: NodeJS.Timeout
}

type Body = () => Promise<Record<string, unknown>>

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : undefined)
const diag = (v: any) => (v && typeof v === 'object' ? { errors: Number(v.errors) || 0, warnings: Number(v.warnings) || 0 } : undefined)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 300)) : [])

export class EditorHub {
  private editors = new Map<string, Editor>()
  private waiting = new Map<string, { resolve: (r: { ok: boolean; result?: unknown; error?: string }) => void; timer: NodeJS.Timeout }>()
  private timeoutMs: number

  constructor(opts: { timeoutMs?: number } = {}) {
    this.timeoutMs = opts.timeoutMs ?? 20_000
  }

  list(): EditorInfo[] {
    return [...this.editors.values()]
      .map(({ stream: _s, heartbeat: _h, ...info }) => info)
      .sort((a, b) => Number(b.connected) - Number(a.connected) || b.lastSeen - a.lastSeen)
  }

  /** Handles /editors routes (after the bridge checked the bearer token). False: not ours. */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL, body: Body, send: (res: ServerResponse, status: number, body: unknown) => void): Promise<boolean> {
    const route = `${req.method} ${url.pathname}`
    switch (route) {
      case 'GET /editors':
        send(res, 200, { editors: this.list() })
        return true
      case 'POST /editors/hello': {
        const b = await body()
        // The extension keeps its id across bridge restarts, so the glasses find the same editor again.
        const want = str(b.id, 64)
        const id = want && /^[\w-]{6,64}$/.test(want) ? want : randomUUID()
        const old = this.editors.get(id)
        this.editors.set(id, {
          id, name: str(b.name, 80) ?? 'editor', app: str(b.app, 40) ?? 'vscode', version: str(b.version, 40),
          workspace: strs(b.workspace), activeFile: str(b.activeFile), diagnostics: diag(b.diagnostics), connected: !!old?.stream, lastSeen: Date.now(),
          stream: old?.stream ?? null, heartbeat: old?.heartbeat,
        })
        send(res, 200, { id })
        return true
      }
      case 'POST /editors/state': {
        const b = await body()
        const e = this.editors.get(str(b.id, 64) ?? '')
        if (!e) throw new HttpError(404, 'unknown editor: say hello first')
        if (b.workspace !== undefined) e.workspace = strs(b.workspace)
        if (b.activeFile !== undefined) e.activeFile = str(b.activeFile)
        if (b.diagnostics !== undefined) e.diagnostics = diag(b.diagnostics)
        e.lastSeen = Date.now()
        send(res, 200, { ok: true })
        return true
      }
      case 'GET /editors/stream': {
        const e = this.editors.get(url.searchParams.get('id') ?? '')
        if (!e) throw new HttpError(404, 'unknown editor: say hello first')
        e.stream?.end()
        clearInterval(e.heartbeat)
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no', connection: 'keep-alive' })
        res.write(': open\n\n')
        e.stream = res
        e.connected = true
        e.lastSeen = Date.now()
        e.heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000)
        const gone = () => {
          if (e.stream !== res) return
          clearInterval(e.heartbeat)
          e.stream = null
          e.connected = false
          e.lastSeen = Date.now()
        }
        res.on('close', gone)
        return true
      }
      case 'POST /editors/result': {
        const b = await body()
        const w = this.waiting.get(str(b.commandId, 64) ?? '')
        if (w) {
          clearTimeout(w.timer)
          this.waiting.delete(str(b.commandId, 64)!)
          w.resolve({ ok: b.ok === true, ...(b.result !== undefined ? { result: b.result } : {}), ...(typeof b.error === 'string' ? { error: b.error.slice(0, 500) } : {}) })
        }
        send(res, 200, { ok: true })
        return true
      }
      case 'POST /editors/command': {
        const b = await body()
        send(res, 200, await this.command(str(b.editor, 64), str(b.action, 20) as EditorAction, (b.args && typeof b.args === 'object' ? b.args : {}) as Record<string, unknown>))
        return true
      }
    }
    return false
  }

  /** Sends one command to an editor (default: the most recently seen connected one) and waits. */
  command(editorId: string | undefined, action: EditorAction, args: Record<string, unknown>): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    if (!EDITOR_ACTIONS.includes(action)) throw new HttpError(400, `action must be one of ${EDITOR_ACTIONS.join(', ')}`)
    const e = editorId ? this.editors.get(editorId) : this.list().map((x) => this.editors.get(x.id)!).find((x) => x.stream)
    if (!e) throw new HttpError(404, editorId ? `no editor ${editorId}` : '연결된 에디터가 없어요')
    if (!e.stream) throw new HttpError(409, `${e.name} 에디터가 연결되어 있지 않아요`)
    const commandId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(commandId)
        resolve({ ok: false, error: '에디터가 답하지 않아요 (시간 초과)' })
      }, this.timeoutMs)
      this.waiting.set(commandId, { resolve, timer })
      e.stream!.write(`event: command\ndata: ${JSON.stringify({ commandId, action, args })}\n\n`)
    })
  }

  dispose(): void {
    for (const e of this.editors.values()) {
      clearInterval(e.heartbeat)
      e.stream?.end()
    }
    for (const w of this.waiting.values()) clearTimeout(w.timer)
  }
}
