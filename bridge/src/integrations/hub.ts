// "+ 새 세션" with agents: sessions the owner starts from the glasses in a chosen folder, with a
// chosen agent (Claude Code, Codex, an ACP agent). They belong to the bot whose list they were
// started from and appear on it next to that bot's own sessions (Orca workers, ...).
//
//   GET  /agents                       -> {agents: AgentChoice[]}  what this PC can run
//   GET  /folders[?path=<dir>]         -> {path, parent, dirs[], recent[], roots[]}  browse (home and
//                                         AGENT_ROOTS only, no hidden dirs) / recent project folders
//   POST /sessions/start {agent, cwd, text, name?}   (?bot=)  -> {ok, id}
//
// The bot's adapter is wrapped (`wrap`) so its sessions(), stopSession() and direct() also cover
// these sessions; nothing in TurnManager changes. A question / approval of such a session shows as
// a "확인 필요:" block in its text (the convention the glasses already render), and the owner's
// answer through 직접 지시 picks the matching option.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { replaceFile, WIN } from '../platform.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { LANG, W } from '../lang.ts'
import { classify } from '../policy.ts'
import { HttpError, type Adapter, type SessionInfo } from '../types.ts'
import { agentChoices, isIntegration, providerFor } from './index.ts'
import type { AgentSession, Answer } from './types.ts'

interface Owned {
  bot: string
  session: AgentSession
  agent: string
  label: string
  /** The open question (approval_request) shown on the list, with what each spoken answer means. */
  ask?: { id: string; summary: string; options: string[]; choices: string[] }
  updatedAt: number
}

export interface Recent {
  path: string
  agent?: string
  at: number
}

type Body = () => Promise<Record<string, unknown>>
type Send = (res: ServerResponse, status: number, body: unknown) => void

const CHOICE_LABEL: Record<string, string> = LANG === 'en'
  ? { once: 'Allow', session: 'Allow for this session', always: 'Always allow', deny: 'Deny' }
  : { once: '허용', session: '이 세션 동안 허용', always: '항상 허용', deny: '거부' }

/**
 * Words given to a permission request. Only a whole answer allows ("허용", "1. 허용", "네", "yes"): a sentence that merely
 * contains such a word ("네트워크부터 고쳐", "허용하지 마") does not. Anything that refuses denies; '' is neither.
 */
export function permissionWord(text: string): Answer['choice'] | '' {
  const t = text.trim().replace(/^\d+[.)]\s*/, '').replace(/[\s.!。]+$/, '')
  const label = Object.entries(CHOICE_LABEL).find(([, l]) => t === l)
  if (label) return label[0] as Answer['choice']
  if (/거부|아니|안\s?돼|하지\s?마|\bno\b|\bnot\b|n't\b|deny|reject/i.test(t)) return 'deny'
  return /^(허용(해|해요|해 ?줘|할게요?)?|좋아요?|네|예|응|yes|ok|okay|allow|approve)$/i.test(t) ? 'once' : ''
}

export class AgentHub {
  private owned = new Map<string, Owned>()
  private recent: Recent[] = []
  private file?: string
  private roots: string[]
  private env: NodeJS.ProcessEnv
  private allowlist: readonly string[]

  constructor(opts: { recentFile?: string; roots?: string[]; env?: NodeJS.ProcessEnv; allowlist?: readonly string[] } = {}) {
    this.file = opts.recentFile
    this.allowlist = opts.allowlist ?? []
    this.env = opts.env ?? process.env
    this.roots = (opts.roots ?? [homedir()]).map((r) => resolve(r))
    if (this.file && existsSync(this.file)) {
      try {
        this.recent = JSON.parse(readFileSync(this.file, 'utf8')).filter((r: Recent) => r && typeof r.path === 'string')
      } catch {}
    }
  }

  /** Adds a folder to the recent list (newest first, 12 kept). */
  remember(path: string, agent?: string): void {
    this.recent = [{ path, ...(agent ? { agent } : {}), at: Date.now() }, ...this.recent.filter((r) => r.path !== path)].slice(0, 12)
    if (!this.file) return
    try {
      writeFileSync(this.file + '.tmp', JSON.stringify(this.recent), { mode: 0o600 })
      replaceFile(this.file + '.tmp', this.file)
    } catch {}
  }

  private inRoots(p: string): boolean {
    const at = (x: string) => (WIN ? x.toLowerCase() : x)
    return this.roots.some((r) => at(p) === at(r) || at(p).startsWith(at(r.endsWith(sep) ? r : r + sep)))
  }

  /** An existing directory inside the allowed roots (symlinks resolved), else an HTTP error. */
  folder(p: unknown): string {
    if (typeof p !== 'string' || !p.trim()) throw new HttpError(400, 'folder is required')
    const raw = p.trim().replace(WIN ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/, () => homedir())
    if (!isAbsolute(raw)) throw new HttpError(400, 'folder must be an absolute path')
    let real: string
    try {
      real = realpathSync(raw)
    } catch {
      throw new HttpError(404, `폴더가 없어요: ${raw}`)
    }
    if (!statSync(real).isDirectory()) throw new HttpError(400, `폴더가 아니에요: ${raw}`)
    if (!this.inRoots(real)) throw new HttpError(403, '이 폴더는 열 수 없어요 (홈 폴더 밖)')
    return real
  }

  browse(path?: string | null): { path: string | null; parent: string | null; dirs: Array<{ name: string; path: string }>; recent: Recent[]; roots: string[] } {
    const recent = this.recent.filter((r) => existsSync(r.path))
    if (!path) return { path: null, parent: null, dirs: [], recent, roots: this.roots }
    const dir = this.folder(path)
    let names: string[] = []
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith('.') && d.name !== 'node_modules')
        .map((d) => d.name)
    } catch {}
    const dirs = names
      .filter((n) => {
        try {
          return statSync(join(dir, n)).isDirectory()
        } catch {
          return false
        }
      })
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 200)
      .map((name) => ({ name, path: join(dir, name) }))
    const up = dirname(dir)
    return { path: dir, parent: up !== dir && this.inRoots(up) ? up : null, dirs, recent, roots: this.roots }
  }

  /** Starts an agent session for `bot` in `cwd` and sends the first message. */
  async start(bot: string, agent: string, cwd: string, text: string, name?: string): Promise<{ id: string }> {
    if (!isIntegration(agent)) throw new HttpError(400, `unknown agent ${agent}`)
    const folder = this.folder(cwd)
    const provider = providerFor(agent, this.env)
    let session: AgentSession
    try {
      session = await provider.start({ cwd: folder, title: name || basename(folder) })
    } catch (err) {
      throw new HttpError(502, `${provider.label} 를 시작하지 못했어요: ${String(err instanceof Error ? err.message : err).slice(0, 300)}`)
    }
    const o: Owned = { bot, session, agent, label: provider.label, updatedAt: Date.now() }
    this.track(o)
    this.remember(folder, agent)
    // Claude Code names its session only once the first message runs: wait a moment for it, so
    // the id the glasses get is the one the list will show.
    const named = session.id.startsWith('local-')
      ? new Promise<void>((r) => {
          const off = session.on((ev) => ev.type === 'session_id' && (off(), r()))
          setTimeout(() => (off(), r()), 8000)
        })
      : Promise.resolve()
    await session.send(text)
    await named
    return { id: session.id }
  }

  private track(o: Owned): void {
    let key = o.session.id
    this.owned.set(key, o)
    o.session.on((ev) => {
      o.updatedAt = Date.now()
      if (ev.type === 'session_id') {
        this.owned.delete(key)
        key = ev.id
        this.owned.set(key, o)
      }
      if (ev.type === 'approval_request' && !ev.options && classify(ev.command, this.allowlist) === 'auto-approve') {
        // Same rule as the bot conversations: commands that only read (git status) or that the owner listed just run.
        void o.session.answer(ev.id, { choice: 'once' }).catch(() => {})
        return
      }
      if (ev.type === 'approval_request') {
        o.ask = { id: ev.id, summary: ev.summary, options: ev.options ?? [], choices: ev.options ? [] : ev.choices }
      }
      if (ev.type === 'approval_resolved' || ev.type === 'done' || (ev.type === 'state' && ev.state !== 'answer')) o.ask = undefined
    })
  }

  private row(o: Owned): SessionInfo {
    const s = o.session
    const folder = basename(s.cwd)
    const labels = o.ask ? (o.ask.options.length ? o.ask.options : o.ask.choices.map((c) => CHOICE_LABEL[c] ?? c)) : []
    const text = o.ask
      ? `${s.lastReply() ? s.lastReply() + '\n\n' : ''}${W.confirm} ${o.ask.summary}\n${labels.map((l) => `- ${l}`).join('\n')}`
      : s.lastReply() || s.summary()
    return {
      id: s.id, name: `${s.title} · ${o.label}`, state: s.state === 'idle' ? 'done' : s.state,
      summary: o.ask ? o.ask.summary : s.summary() || folder, text, updatedAt: o.updatedAt,
      // dispatchId lets the glasses offer 직접 지시 (the owner talks to the session itself).
      dispatchId: s.id, canStop: true,
    }
  }

  sessions(bot: string): SessionInfo[] {
    return [...this.owned.values()].filter((o) => o.bot === bot).map((o) => this.row(o))
  }

  get(id: string): Owned | undefined {
    return this.owned.get(id)
  }

  /** The owner's words to a session: the answer to its open question, else a new message. */
  async direct(id: string, text: string): Promise<{ via: 'chat' }> {
    const o = this.owned.get(id)
    if (!o) throw new HttpError(404, `no session ${id}`)
    if (o.ask) {
      const ask = o.ask
      const t = text.trim().replace(/^(확인 응답|Decision):\s*/, '')
      let a: Answer
      const opt = ask.options.find((x) => x === t) ?? ask.options.find((x) => t.includes(x))
      if (ask.options.length) a = opt ? { choice: 'once', option: opt } : { choice: 'once', option: t }
      else {
        const choice = permissionWord(t)
        if (!choice) throw new HttpError(409, `"${ask.summary}" 에는 ${ask.choices.map((c) => CHOICE_LABEL[c] ?? c).join(' / ')} 중 하나로 답해 주세요`)
        a = { choice }
      }
      o.ask = undefined
      await o.session.answer(ask.id, a)
      return { via: 'chat' }
    }
    try {
      await o.session.send(text)
    } catch (err) {
      throw new HttpError(409, String(err instanceof Error ? err.message : err))
    }
    return { via: 'chat' }
  }

  async stop(id: string): Promise<{ action: 'stopped' | 'released' }> {
    const o = this.owned.get(id)
    if (!o) throw new HttpError(404, `no session ${id}`)
    const live = o.session.state === 'working' || o.session.state === 'answer'
    await o.session.close()
    this.owned.delete(id)
    return { action: live ? 'stopped' : 'released' }
  }

  /** The bot's adapter plus this bot's agent sessions (list, stop, 직접 지시). */
  wrap(bot: string, inner: Adapter): Adapter {
    const hub = this
    const w: Adapter = Object.create(inner)
    w.sessions = async () => [...(inner.sessions ? await inner.sessions().catch(() => []) : []), ...hub.sessions(bot)]
    w.stopSession = async (id) => (hub.get(id) ? hub.stop(id) : inner.stopSession ? inner.stopSession(id) : Promise.reject(new HttpError(409, 'cannot stop')))
    w.direct = async (id, text) => (hub.get(id) ? hub.direct(id, text) : inner.direct ? inner.direct(id, text) : Promise.reject(new HttpError(501, 'no direct')))
    // Methods that read `this` must run on the inner adapter.
    for (const k of ['start', 'approve', 'stop', 'watch', 'steer', 'agentSettings', 'setAgentSettings', 'closeBot', 'dispose'] as const) {
      const f = (inner as any)[k]
      if (typeof f === 'function') (w as any)[k] = f.bind(inner)
    }
    Object.defineProperty(w, 'name', { value: inner.name })
    return w
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL, body: Body, send: Send, botOf: () => string): Promise<boolean> {
    switch (`${req.method} ${url.pathname}`) {
      case 'GET /agents':
        send(res, 200, { agents: await agentChoices(this.env) })
        return true
      case 'GET /folders':
        send(res, 200, this.browse(url.searchParams.get('path')))
        return true
      case 'POST /sessions/start': {
        const b = await body()
        if (typeof b.text !== 'string' || !b.text.trim()) throw new HttpError(400, 'text is required')
        const r = await this.start(botOf(), String(b.agent ?? ''), String(b.cwd ?? ''), b.text.trim(), typeof b.name === 'string' ? b.name.slice(0, 60) : undefined)
        send(res, 202, { ok: true, ...r })
        return true
      }
    }
    return false
  }

  /** POST /bots {agent, folder}: checked extra fields of a bot that runs on an agent. */
  botExtra(agent: unknown, folder: unknown): { provider?: string; folder?: string } {
    if (agent === undefined || agent === null || agent === '' || agent === 'orca') return {}
    if (typeof agent !== 'string' || !isIntegration(agent)) throw new HttpError(400, `unknown agent ${String(agent)}`)
    if (folder === undefined || folder === null || folder === '') return { provider: agent }
    const f = this.folder(folder)
    this.remember(f, agent)
    return { provider: agent, folder: f }
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.owned.values()].map((o) => o.session.close().catch(() => {})))
    this.owned.clear()
  }
}
