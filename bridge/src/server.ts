// HTTP surface the glasses plugin talks to. Backend-independent: everything goes through TurnManager.
//
//   POST /turn {text}                 -> {turnId}
//   GET  /events?turn=<id>&since=<n>  -> text/event-stream (delta, tool, approval_request, approval_resolved, error, done)
//   GET  /events?turn=<id>&since=<n>&wait=20 -> {events, closed}  long poll (public edition, through Cloudflare)
//   POST /approve {id, choice, option?}  -> {ok, turnId}   (option: a label from a bot confirm question)
//   POST /stop                        -> {ok, turnId}
//   GET  /summary[?turn=<id>]         -> TurnSummary (last finished turn by default)
//   GET  /turns                       -> recent turns (for "previous turn" on the glasses)
//   GET  /state                       -> active turn + pending approvals (reconnect after the WebView sleeps)
//   POST /pair                        -> {code, expiresIn} one-time 6-digit code (needs a paired device's
//                                        token, or the master token from the server itself)
//   POST /pair/claim {code, name?}    -> {token, id} that device's OWN token (no auth; single use, 5 min;
//                                        5 wrong codes lock the IP out 15 min, 20 burn the code)
//   GET  /devices                     -> {devices: DeviceView[], self}  "연결된 기기" (0.7.1)
//   POST /devices/revoke {id}         -> {ok}  "연결 끊기": that device's token stops working now
//   POST /devices/upgrade {name?}     -> {token, id}  a device still on the shared (master) token gets its own
//   GET  /chat/app                    -> the web chat itself (the /chat page is only a lock screen without it)
//   GET  /clients                     -> who connected lately (x-glass-client version + Origin)
//   POST /sessions/close {id}        -> {ok, id, action: stopped|released|dismissed}  live: stop that worker;
//                                       finished: release it in Orca if held, and drop it from the list for good
//   POST /sessions/stop {id}         -> same as /sessions/close (0.5.0 clients)
//   POST /sessions/close-past        -> {ok, closed, released, warnings}  every finished session
//   POST /sessions/direct {id, text} -> {ok, id, via: chat|terminal|glass}  straight to that worker (not Glass)
//                                       id `item:…` (a row with `item`, items.ts): the owner's answer to that Orca Item,
//                                       sent to the bot that owns it (via glass); 409 when its question changed or is answered
//   POST /sessions/new {text}        -> {turnId, steered}  "새 세션으로 시작: <text>" to Glass
//   POST /sessions/tell {id, text, ask?} -> {turnId, steered}  "세션 지시|세션 문의 (<name>, <dispatch>): <text>" to Glass
//   GET  /sessions/settings?id=<id>  -> AgentSettings of one session (0.8.5; rows with `settings`)
//   POST /sessions/settings {id, model?, effort?} -> the same, after the change (its conversation stays;
//                                       a chat: Orca's chat options; a Claude Code terminal: /model, /effort)
//   GET  /agent-settings             -> {model, effort, models, efforts}  of the Glass conversation
//   POST /agent-settings {model?, effort?} -> the same, after the change
//   POST /test-question               -> {turnId} a fake question for the button test (never sent to Glass)
//   GET  /bots                        -> {bots: BotCard[], last, canCreate}  (0.7.0: several bots)
//   POST /bots {name, purpose, agent?, folder?} -> {bot, turnId}  (agent/folder: integrations/hub.ts)  "+ 새 봇": home folder + rules, its chat, a first message
//   POST /bots/off {id}               -> {ok, id, stopped, kept, warnings, warning?}  "봇 끄기" (0.7.3): stops its
//                                        turn and its live sessions, keeps everything; a made bot also has its
//                                        chat closed and leaves the list, Glass stays (kept: true)
//   GET  /bots/status?bot=<id>        -> {bot, lines, counts, at}  "작업 현황 정리" (0.7.3): ≤6 short lines
//                                        built from the bot's sessions (waiting on the owner, working, done)
//   POST /bots/delete {id}            -> {ok, id, stopped, trash, warnings}  "봇 삭제" (0.7.1): stops its own
//                                        sessions, closes its chat, hides it in Orca, moves its folder to trash
//   Glasses notifications (notify.ts):
//   POST /notify/bind {code?, lang, kinds?, peers?} -> {code, kinds, bound, polled, relay}  a paired phone's code
//   POST /notify/unbind               -> {ok}   POST /notify/seen {items: [{bot, session, kind?}]} -> {ok}
//   Only from the relay (its key and its own mark; no device token): POST /notify/widget {code, recipient?},
//   POST /notify/poll {recipient, receivedIds}. 403 {code: "unbound"}: this PC does not know that phone.
//   POST /bots/open {id}              -> {ok, last}  the owner opened this bot (clients open there next time)
//   Every bot-scoped route above takes ?bot=<id> (default: Glass, so 0.6.0 clients keep working).
//   0.7.2: GET /bots also lists groups of sessions no bot started ({group: true, past}; id `from-<hex8>`
//   per coordinator elsewhere, `elsewhere` when it cannot be named). With ?bot=<group>: GET /sessions,
//   POST /sessions/close|stop and /sessions/direct work; /state, /turns, /summary are empty; everything
//   else (talking, new session, close-past, model) is 409, and /bots/off|delete refuse a group.
//   Every PC in one place (pcs.ts): GET /pcs -> {pcs: PcCard[]} this PC first, then the PCs its Orca is
//   paired with; POST /pcs/forget {id} takes one that is off from the list. GET /pcs/limits ->
//   {pcs: LimitSwitch[]} the paired PCs whose limits the hub has, each with the owner's switch; POST /pcs/limits
//   {id, on} turns one off or on (pc-limits.ts; a bridge before 1.0.8: 404, the app shows no switch). ?bot=pc-<hex8> = all of a
//   PC's sessions (a group), ?bot=pc-<hex8>.<bot> = one of its bots; every bot-scoped route above works
//   on them, read-only while the PC is off (409).
//   /events and /summary?turn= find the bot from the turn id.
//   GET  /healthz                     -> {ok} (no auth, nothing else)
//   GET  /chat                        -> lock screen + loader (no auth, no data): with a stored token it
//                                        loads /chat/app, without one it asks for a 6-digit code
//
// Auth (0.7.1): `Authorization: Bearer <token>` on every route but /healthz, /chat, /pair/claim,
// static files and /dl. A token is a paired device's own token (devices.ts, stored hashed) or the
// master BRIDGE_TOKEN (server terminal; from outside only while "기존 기기" is not cut off). Tokens
// are never accepted in a URL. Wrong tokens are counted per IP (guard.ts): 10 in 10 minutes lock
// that IP out for 15 minutes.

import type { EditorHub } from './integrations/editors.ts'
import type { AgentHub } from './integrations/hub.ts'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { serveStatic } from './static.ts'
import { TurnManager } from './turns.ts'
import { BotRegistry } from './bots.ts'
import { OtherSessions } from './others.ts'
import { OFF, PcHub, type PcCard } from './pcs.ts'
import type { PcLimits } from './pc-limits.ts'
import { botStatus } from './status.ts'
import { Pairing } from './pair.ts'
import { Devices, type Who } from './devices.ts'
import { Guard, clientIp, fromRelay } from './guard.ts'
import type { Notifier } from './notify.ts'
import type { VoiceManager } from './voice.ts'
import type { UsageReader } from './usage.ts'
import { APPROVAL_CHOICES, HttpError, type AgentSettings, type ApprovalChoice, type BridgeEvent } from './types.ts'

/** `?id=` of a session route (400 without one). */
function sessionId(url: URL): string {
  const id = url.searchParams.get('id')
  if (!id) throw new HttpError(400, 'id is required')
  return id
}

/** A model / effort change from a request body, checked (the model id goes into a terminal: no spaces). */
function settingsChange(body: any, withId: boolean): { id?: string; model?: string; effort?: string } {
  const { id, model, effort } = body ?? {}
  if (withId && (typeof id !== 'string' || !id)) throw new HttpError(400, 'id is required')
  if (model !== undefined && (typeof model !== 'string' || !/^[\w.\-\[\]:/]{1,80}$/.test(model))) throw new HttpError(400, 'bad model')
  if (effort !== undefined && (typeof effort !== 'string' || !/^[a-z]{1,12}$/.test(effort))) throw new HttpError(400, 'bad effort')
  if (!model && !effort) throw new HttpError(400, 'model or effort is required')
  return { id, model, effort }
}

export interface ServerOptions {
  /** Several bots (0.7.0). Without it, `manager` is the only bot. */
  registry?: BotRegistry
  manager?: TurnManager
  /** The master token (BRIDGE_TOKEN). */
  token: string
  /** Paired devices (default: in memory, from `token`). */
  devices?: Devices
  corsOrigin?: string
  heartbeatMs?: number
  /** Built plugin to serve for GET requests that are not API routes (sideload from this origin). */
  staticDir?: string
  /**
   * Files handed out once without the token at /dl/<path>. Put them under an unguessable
   * subdirectory and delete them when fetched; nothing in this directory is listed.
   */
  downloadDir?: string
  pairing?: Pairing
  voice?: VoiceManager
  /**
   * Public edition: only requests on the admin socket count as the PC terminal (never anything on
   * the TCP port the tunnel reaches, whatever its headers say).
   */
  adminSocketOnly?: boolean
  /** Public edition: this bridge's stable id (the plugin checks it before it sends its token). */
  bridgeId?: string
  /** Public edition: the key the relay sends with the phone's address (see guard.ts). */
  relayKey?: string
  /** Editors registered by the VS Code-family extension (/editors routes, integrations/editors.ts). */
  editors?: EditorHub
  /** Agent sessions from the glasses: /agents, /folders, /sessions/start (integrations/hub.ts). */
  agents?: AgentHub
  /** The other PCs this bridge's Orca is paired with (absent: only this PC is listed). */
  pcs?: PcHub
  /** What the paired PCs send of their limits, and the owner's switch for each (absent: no switch). */
  pcLimits?: Pick<PcLimits, 'switches' | 'has' | 'set' | 'forget'>
  /** What is left of the AI accounts' limits, shown with the model (absent: the model name only). */
  usage?: Pick<UsageReader, 'get'>
  /** This PC's name on the PC list. */
  pcName?: () => string
  /** Glasses notifications and the Widget; `relay` is the relay this bridge is registered with now. */
  notify?: { hub: Notifier; relay: () => string | null }
  /** Continuity: GET /memory/snapshot, what the phone caches to read history with the PC off. */
  memory?: () => Promise<unknown>
}

const CHAT_PAGE = new URL('../web/chat.html', import.meta.url)
const CHAT_APP = new URL('../web/chat-app.html', import.meta.url)
const API_PATHS = new Set(['/notify/bind', '/notify/unbind', '/notify/seen', '/notify/widget', '/notify/poll', '/pcs', '/pcs/forget', '/pcs/limits', '/memory/snapshot', '/agents', '/folders', '/sessions/start', '/chat/app', '/devices', '/devices/revoke', '/devices/upgrade', '/bots/delete', '/client-log', '/clients', '/test-question', '/pair', '/pair/claim', '/turn', '/approve', '/stop', '/summary', '/turns', '/state', '/events', '/sessions', '/sessions/stop', '/sessions/close', '/sessions/close-past', '/sessions/direct', '/sessions/settings', '/agent-settings', '/limit', '/sessions/new', '/sessions/tell', '/steer', '/voice', '/bots', '/bots/off', '/bots/open', '/bots/status'])

/**
 * The web chat pages. Public edition (BRIDGE_PUBLIC=1): its app name, long polling instead of SSE
 * (Cloudflare), and root paths ("/events") kept under the relay's "/b/<id>" prefix.
 */
const PUBLIC_CHAT_HEAD = `<script>window.GLASS_POLL = 1; (() => {
  const base = location.pathname.replace(/\\/chat(\\/app)?\\/?$/, '')
  if (!base) return
  const f = window.fetch.bind(window)
  window.fetch = (u, o) => f(typeof u === 'string' && u.startsWith('/') && !u.startsWith(base + '/') ? base + u : u, o)
})()</script>`
async function chatHtml(page: URL): Promise<string | Buffer> {
  if (process.env.BRIDGE_PUBLIC !== '1') return readFile(page)
  let html = await readFile(page, 'utf8')
  if (process.env.BRIDGE_APP_NAME) html = html.replaceAll('Orca Glass', process.env.BRIDGE_APP_NAME)
  return html.includes('<head>') ? html.replace('<head>', '<head>' + PUBLIC_CHAT_HEAD) : PUBLIC_CHAT_HEAD + html
}

async function readRaw(req: IncomingMessage, max = 512 * 1024): Promise<Buffer> {
  const parts: Buffer[] = []
  let n = 0
  for await (const chunk of req) {
    n += chunk.length
    if (n > max) throw new HttpError(413, 'body too large')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 64 * 1024) throw new HttpError(413, 'body too large')
  }
  if (!raw) return {}
  try {
    const v = JSON.parse(raw)
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
  } catch {}
  throw new HttpError(400, 'body must be a JSON object')
}

/** Who talks to the bridge: `x-glass-client` (plugin/0.4.2, chat) + Origin, last seen. */
export interface ClientSeen {
  client: string
  origin: string
  ua: string
  first: number
  last: number
  path: string
}

export function createBridgeServer(opts: ServerOptions): Server {
  const clients = new Map<string, ClientSeen>()
  // Diagnostics (no tokens): every API request with its status, and what the plugin reports about
  // itself (POST /client-log). GET /client-log shows both, newest last.
  const requests: Array<{ at: number; method: string; path: string; status: number; client: string; ms: number }> = []
  const deviceLog: Array<Record<string, unknown>> = []
  const push = <T,>(arr: T[], v: T, max: number) => (arr.push(v), arr.length > max && arr.splice(0, arr.length - max))
  const seen = (req: IncomingMessage, url: URL) => {
    const path = url.pathname
    const h = (k: string) => String(req.headers[k] ?? '').slice(0, 160)
    // Plugins before 0.4.2 send no header ("unknown"); Origin tells packaged (Even app) from sideload (this site).
    const client = h('x-glass-client') || (url.searchParams.get('glass_client') ?? '').slice(0, 60) || 'unknown'
    const origin = h('origin') || '-'
    const key = `${client}|${origin}`
    const now = Date.now()
    const c = clients.get(key)
    if (c) return void Object.assign(c, { last: now, path, ua: h('user-agent') })
    clients.set(key, { client, origin, ua: h('user-agent'), first: now, last: now, path })
    console.log(`client ${client} origin=${origin} path=${path} ua=${h('user-agent')}`)
    if (clients.size > 40) clients.delete(clients.keys().next().value!)
  }
  const devices = opts.devices ?? new Devices({ master: opts.token })
  // Wrong tokens: 10 in 10 min lock the IP out 15 min. Wrong pairing codes: 5.
  const tokenGuard = new Guard({ label: 'token', max: 10, windowMs: 10 * 60_000, lockMs: 15 * 60_000 })
  const pairGuard = new Guard({ label: 'pair', max: 5, windowMs: 10 * 60_000, lockMs: 15 * 60_000 })
  // Wrong notification codes (256 random bits: this only stops the noise).
  const notifyGuard = new Guard({ label: 'notify', max: 30, windowMs: 10 * 60_000, lockMs: 15 * 60_000 })
  // Open event streams per device: cutting a device off closes them too.
  const streams = new Map<string, Set<() => void>>()
  const registry = opts.registry ?? BotRegistry.single(opts.manager!)
  const cors = opts.corsOrigin ?? '*'
  const pairing = opts.pairing ?? new Pairing()

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }

  /** A bot or session list on another PC (404 when this bridge has no hub). */
  const pc = (ref: string) => {
    if (!opts.pcs) throw new HttpError(404, 'this bridge lists no other PCs')
    return opts.pcs.resolve(ref)
  }
  /** This PC's own line: its bots and groups, as on GET /bots. */
  const herePc = async (): Promise<PcCard> => {
    const bots = await registry.cards()
    const live = bots.reduce((n, b) => n + b.live, 0)
    return { id: 'here', name: opts.pcName?.() ?? hostname(), kind: 'here', state: 'on', bots, live, asks: bots.reduce((n, b) => n + b.asks, 0), lastBot: registry.last }
  }

  return createServer(async (req, res) => {
    const t0 = Date.now()
    const u0 = new URL(req.url ?? '/', 'http://bridge')
    res.on('finish', () => {
      const p = u0.pathname
      if (!API_PATHS.has(p) && !p.startsWith('/voice') && !p.startsWith('/pair') && !p.startsWith('/editors')) return
      const client = String(req.headers['x-glass-client'] ?? '') || u0.searchParams.get('glass_client') || (u0.pathname === '/client-log' ? 'log' : 'unknown')
      const entry = { at: t0, method: req.method ?? '', path: p, status: res.statusCode, client, ms: Date.now() - t0 }
      if (!(req.method === 'GET' && p === '/client-log')) push(requests, entry, 400)
      // Polls are frequent; the journal gets the rest (POSTs, events, errors).
      if (req.method !== 'GET' || res.statusCode >= 400 || p === '/events') {
        if (p !== '/client-log') console.log(`req ${entry.method} ${p} ${entry.status} ${client} ${entry.ms}ms`)
      }
    })
    res.setHeader('access-control-allow-origin', cors)
    res.setHeader('access-control-allow-headers', 'authorization, content-type, last-event-id, x-glass-client')
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    const url = new URL(req.url ?? '/', 'http://bridge')
    try {
      if (req.method === 'OPTIONS') return void res.writeHead(204).end()
      if (url.pathname === '/healthz') return send(res, 200, opts.bridgeId ? { ok: true, bridge: opts.bridgeId } : { ok: true })
      if (req.method === 'GET' && (url.pathname === '/chat' || url.pathname === '/chat/')) {
        // Phone-browser chat: only a lock screen and a loader. The chat itself (/chat/app) needs a token.
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' })
        return void res.end(await chatHtml(CHAT_PAGE))
      }
      if (req.method === 'GET' && opts.downloadDir && url.pathname.startsWith('/dl/')) {
        if (await serveStatic(opts.downloadDir, url.pathname.slice(3), res, true)) return
        throw new HttpError(404, 'not found')
      }
      if (req.method === 'GET' && opts.staticDir && !API_PATHS.has(url.pathname) && !url.pathname.startsWith('/editors')) {
        if (await serveStatic(opts.staticDir, url.pathname, res)) return
      }

      const { ip, local } = clientIp(req, opts.adminSocketOnly, opts.relayKey)
      const ua = String(req.headers['user-agent'] ?? '')
      const clientName = String(req.headers['x-glass-client'] ?? '') || url.searchParams.get('glass_client') || ''
      const lockedOut = (ms: number) => new HttpError(429, `시도가 너무 많아요. ${Math.max(1, Math.ceil(ms / 60_000))}분 뒤에 다시 해 주세요`)

      if (req.method === 'POST' && url.pathname === '/pair/claim') {
        // No token: the one-time code is the credential (see pair.ts). A locked-out IP is not even checked.
        const wait = pairGuard.locked(ip)
        if (wait) throw lockedOut(wait)
        const { code, name } = await readJson(req)
        if (!pairing.claim(code)) {
          pairGuard.fail(ip, url.pathname)
          throw new HttpError(403, '코드가 맞지 않거나 만료되었습니다')
        }
        const d = devices.issue({ name, ua, client: clientName })
        console.log(`pair-ok device=${d.id} name="${d.name}" ip=${ip}`)
        return send(res, 200, { token: d.token, id: d.id, name: d.name, ...(opts.bridgeId ? { bridge: opts.bridgeId } : {}) })
      }

      if (opts.notify && req.method === 'POST' && (url.pathname === '/notify/widget' || url.pathname === '/notify/poll') && fromRelay(req, opts.relayKey)) {
        // The Even app through the relay: no device token; the code / the recipient id decide (notify.ts).
        const b = await readJson(req)
        if (url.pathname === '/notify/poll') {
          const r = await opts.notify.hub.poll(b.recipient, b.receivedIds)
          return r ? send(res, 200, r) : send(res, 403, { error: 'unknown recipient', code: 'unbound' })
        }
        const wait = notifyGuard.locked(ip)
        if (wait) throw lockedOut(wait)
        const w = await opts.notify.hub.widget(b.code, b.recipient)
        if (w) return send(res, 200, w)
        notifyGuard.fail(ip, url.pathname)
        return send(res, 403, { error: 'unknown code', code: 'unbound' })
      }

      const bearer = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1]
      const who: Who | null = devices.authenticate(bearer, local)
      if (!who) {
        const wait = tokenGuard.locked(ip)
        if (wait) throw lockedOut(wait)
        // Only a wrong token counts (a page opened without one is not a guess).
        if (bearer) tokenGuard.fail(ip, url.pathname)
        throw new HttpError(401, 'missing or bad bearer token')
      }
      devices.touch(who.id, ua, clientName)
      seen(req, url)

      const clip = /^\/voice\/([\w-]+)(?:\/(end|cancel))?$/.exec(url.pathname)
      if (clip && req.method === 'POST') {
        if (!opts.voice) throw new HttpError(503, 'speech-to-text is not configured on the bridge')
        const [, id, verb] = clip
        if (verb === 'end') return send(res, 200, await opts.voice.end(id))
        if (verb === 'cancel') return send(res, 200, (opts.voice.cancel(id), { ok: true }))
        // Body: raw PCM, 16 kHz s16le mono (may be empty: just read the live transcript).
        const pcm = await readRaw(req)
        return send(res, 200, pcm.length ? opts.voice.append(id, pcm) : opts.voice.peek(id))
      }

      if (url.pathname === '/memory/snapshot' && req.method === 'GET') {
        if (!opts.memory) throw new HttpError(404, 'continuity is off on this bridge')
        return send(res, 200, await opts.memory())
      }
      if (opts.editors && url.pathname.startsWith('/editors') && (await opts.editors.handle(req, res, url, () => readJson(req), send))) return
      if (opts.agents && ['/agents', '/folders', '/sessions/start'].includes(url.pathname)
        && (await opts.agents.handle(req, res, url, () => readJson(req), send, () => registry.spec(url.searchParams.get('bot')).id))) return

      const route = `${req.method} ${url.pathname}`
      if (url.pathname.startsWith('/notify/')) {
        if (!opts.notify) throw new HttpError(404, 'no notifications on this bridge')
        if (who.server || who.legacy) throw new HttpError(409, 'only for a paired phone')
        if (route === 'POST /notify/bind') {
          const relay = opts.notify.relay()
          if (!relay) return send(res, 200, { code: null, relay: null })
          return send(res, 200, { ...(await opts.notify.hub.bind(who.id, await readJson(req))), relay })
        }
        if (route === 'POST /notify/unbind') return send(res, 200, (opts.notify.hub.unbind(who.id), { ok: true }))
        if (route === 'POST /notify/seen') {
          await opts.notify.hub.seen(who.id, (await readJson(req)).items)
          return send(res, 200, { ok: true })
        }
        throw new HttpError(404, `no route ${route}`)
      }
      // The bot this request is about (?bot=, default Glass); turn-scoped reads follow the turn.
      const turnParam = url.searchParams.get('turn')
      let picked: TurnManager | undefined
      const botParam = url.searchParams.get('bot')
      // A bot or the sessions of another PC; a PC that is off is read-only.
      const remote = PcHub.isRef(botParam) && !turnParam && !url.pathname.startsWith('/bots') ? await pc(botParam) : undefined
      if (remote && !remote.online && req.method !== 'GET' && !url.pathname.startsWith('/voice')) throw new HttpError(409, OFF(remote.name))
      // 1.0.7: a bot or session on another PC: what is left of that PC's own account (pc-limits.ts), for its provider.
      // Nothing when the PC is off or sent none. This PC's own bots have theirs in their settings.
      if (route === 'GET /limit') {
        const usage = remote && remote.online ? await opts.pcs!.limitOf(botParam!, url.searchParams.get('session')).catch(() => undefined) : undefined
        return send(res, 200, usage ? { usage } : {})
      }
      // This PC's accounts: never shown for a bot or session that runs on another PC.
      const withUsage = async (st: AgentSettings): Promise<AgentSettings> => {
        const usage = opts.usage && st.agent && !remote ? await opts.usage.get(st.agent, [st.model, st.modelLabel]).catch(() => undefined) : undefined
        return usage ? { ...st, usage } : st
      }
      const bot = () => (picked ??= registry.forTurn(turnParam) ?? opts.pcs?.forTurn(turnParam) ?? remote?.manager ?? registry.manager(botParam))
      // 0.7.2: ?bot=<group> (sessions no bot started) has sessions only, no conversation.
      const groupParam = botParam
      if ((OtherSessions.isGroupId(groupParam) || remote?.group) && !url.pathname.startsWith('/bots') && !turnParam && route !== 'POST /voice') {
        const group = remote?.group ?? await registry.others?.get(groupParam!)
        if (!group) throw new HttpError(404, `no group ${groupParam}`)
        switch (route) {
          case 'GET /sessions':
            return send(res, 200, { sessions: await group.sessions(), voice: !!opts.voice?.enabled, group: true })
          case 'POST /sessions/stop':
          case 'POST /sessions/close': {
            const { id } = await readJson(req)
            if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
            const r = await group.closeSession(id)
            opts.notify?.hub.closed(r.id)
            console.log(`group-close group=${group.id} id=${id} action=${r.action} by=${who.id}`)
            return send(res, 200, { ok: true, ...r })
          }
          case 'POST /sessions/direct': {
            const { id, text } = await readJson(req)
            if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
            if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
            return send(res, 202, { ok: true, ...(await group.direct(id, text.trim())) })
          }
          case 'GET /sessions/settings':
            return send(res, 200, await withUsage(await group.sessionSettings(sessionId(url))))
          case 'POST /sessions/settings': {
            const { id, model, effort } = settingsChange(await readJson(req), true)
            const r = await group.setSessionSettings(id!, { model, effort })
            console.log(`group-session-settings group=${group.id} id=${id} model=${r.model} effort=${r.effort} by=${who.id}`)
            return send(res, 200, await withUsage(r))
          }
          // Clients load these for every bot they open: an empty conversation.
          case 'GET /state':
            return send(res, 200, { adapter: 'group', activeTurn: null, pendingApprovals: [] })
          case 'GET /turns':
            return send(res, 200, { turns: [] })
          case 'GET /summary':
            return send(res, 200, { turnId: null, prompt: '', status: 'completed', headline: '', changedFiles: [], tests: null, diff: [], lines: [], text: '' })
          case 'POST /turn': {
            // 0.7.4 "직접 말하기" to the bot behind a group: only when it can be reached from here.
            const { text } = await readJson(req)
            if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
            const r = await group.talk(text.trim())
            console.log(`group-talk group=${group.id} by=${who.id}`)
            return send(res, 202, { ...r, turnId: r.turnId ?? null })
          }
          default:
            throw new HttpError(409, `${group.name} 은(는) 세션 묶음이라 대화·새 세션·일괄 닫기가 없어요`)
        }
      }
      switch (route) {
        case 'GET /chat/app':
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
          return void res.end(await chatHtml(CHAT_APP))
        case 'GET /devices':
          return send(res, 200, { devices: devices.views(who.id), self: who.id })
        case 'POST /devices/revoke': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (!devices.revoke(id)) throw new HttpError(404, `no device ${id}`)
          console.log(`device-revoke id=${id} by=${who.id} ip=${ip}`)
          for (const close of streams.get(id) ?? []) close()
          opts.notify?.hub.prune()
          return send(res, 200, { ok: true, id })
        }
        case 'POST /devices/upgrade': {
          // A 0.7.1 client still on the shared token trades it for its own (no new pairing needed).
          if (!who.legacy) throw new HttpError(409, '이미 이 기기만의 토큰이에요')
          const { name } = await readJson(req)
          const d = devices.issue({ name, ua, client: clientName })
          console.log(`device-upgrade id=${d.id} name="${d.name}" ip=${ip}`)
          return send(res, 200, { token: d.token, id: d.id, name: d.name, ...(opts.bridgeId ? { bridge: opts.bridgeId } : {}) })
        }
        case 'GET /bots':
          return send(res, 200, {
            bots: await registry.cards(), last: registry.last, canCreate: registry.canCreate,
            // 0.7.1: clients show "새 기기가 연결됐어요" when `newest` changes (and is not themselves).
            device: { self: who.id, legacy: who.legacy, newest: devices.newest() },
          })
        case 'GET /pcs':
          return send(res, 200, { pcs: [await herePc(), ...((await opts.pcs?.cards()) ?? [])] })
        case 'POST /pcs/forget': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !PcHub.isRef(id) || !opts.pcs) throw new HttpError(400, 'a PC id is required')
          const r = await opts.pcs.forget(id)
          // Taken off the list: its limits switch goes too.
          opts.pcLimits?.forget(id)
          console.log(`pc-forget id=${id} by=${who.id}`)
          return send(res, 200, { ok: true, ...r })
        }
        case 'GET /pcs/limits':
          if (!opts.pcLimits) throw new HttpError(404, 'this bridge gets no limits from other PCs')
          return send(res, 200, { pcs: opts.pcLimits.switches() })
        case 'POST /pcs/limits': {
          const { id, on } = await readJson(req)
          if (!opts.pcLimits) throw new HttpError(404, 'this bridge gets no limits from other PCs')
          if (typeof id !== 'string' || !/^pc-[0-9a-f]{8}$/.test(id) || typeof on !== 'boolean') throw new HttpError(400, 'a PC id and on (true or false) are required')
          // Only a PC that sent its limits, or whose switch was set, has a switch (turning one on is always fine).
          if (!on && !opts.pcLimits.has(id)) throw new HttpError(404, '이 PC 는 아직 한도를 보낸 적이 없어요')
          const r = opts.pcLimits.set(id, on)
          console.log(`pc-limits id=${id} on=${on} by=${who.id}`)
          return send(res, 200, r)
        }
        case 'POST /bots/delete': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (PcHub.isRef(id)) throw new HttpError(409, '다른 PC 의 봇은 그 PC 에서 삭제하세요')
          if (OtherSessions.isGroupId(id)) throw new HttpError(409, '세션 묶음은 끄거나 삭제할 수 없어요')
          const r = await registry.delete(id)
          console.log(`bot-delete id=${id} stopped=${r.stopped} trash=${r.trash ?? '-'} by=${who.id}`)
          return send(res, 200, { ok: true, ...r })
        }
        case 'POST /bots': {
          const { name, purpose, agent, folder } = await readJson(req)
          if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'name is required')
          if (typeof purpose !== 'string' || !purpose.trim()) throw new HttpError(400, 'purpose is required')
          // Scinco integrations: {agent, folder} = the bot runs on that agent in that folder.
          const extra = opts.agents ? opts.agents.botExtra(agent, folder) : {}
          const r = await registry.create(name, purpose, extra)
          return send(res, 201, { ok: true, bot: r.bot, turnId: r.turnId, revived: r.revived })
        }
        case 'POST /bots/off': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (OtherSessions.isGroupId(id)) {
            // 0.7.4: a group's bot runs elsewhere; "봇 끄기" stops its sessions running here.
            const group = await registry.others?.get(id)
            if (!group) throw new HttpError(404, `no group ${id}`)
            const g = await group.stopLive()
            console.log(`group-off group=${id} stopped=${g.stopped} by=${who.id}`)
            return send(res, 200, { ok: true, id, name: group.name, stopped: g.stopped, kept: true, group: true, warnings: g.warnings, ...(g.warnings.length ? { warning: g.warnings.join('; ') } : {}) })
          }
          if (PcHub.isRef(id)) throw new HttpError(409, '다른 PC 의 봇은 여기서 끄지 않아요. 세션은 하나씩 끌 수 있어요')
          const r = await registry.turnOff(id)
          console.log(`bot-off id=${id} stopped=${r.stopped} kept=${r.kept} by=${who.id}`)
          // `warning`: what 0.7.0 clients show.
          return send(res, 200, { ok: true, ...r, ...(r.warnings.length ? { warning: r.warnings.join('; ') } : {}) })
        }
        case 'GET /bots/status': {
          // "작업 현황 정리" (0.7.3): built here from the bot's sessions, instant; a group too.
          const id = url.searchParams.get('bot')
          if (OtherSessions.isGroupId(id)) {
            const group = await registry.others?.get(id!)
            if (!group) throw new HttpError(404, `no group ${id}`)
            return send(res, 200, { bot: group.id, ...botStatus(group.name, await group.sessions()) })
          }
          if (PcHub.isRef(id)) {
            const t = await pc(id)
            return send(res, 200, { bot: id, ...botStatus(t.group?.name ?? t.manager!.bot, await (t.group ?? t.manager!).sessions()) })
          }
          const spec = registry.spec(id)
          return send(res, 200, { bot: spec.id, ...botStatus(spec.name, await registry.manager(spec.id).sessions()) })
        }
        case 'POST /bots/open': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (PcHub.isRef(id)) {
            await opts.pcs?.opened(id)
            return send(res, 200, { ok: true, last: registry.last })
          }
          // A group is not a bot: clients still open in the bot used last.
          if (OtherSessions.isGroupId(id)) return send(res, 200, { ok: true, last: registry.last })
          return send(res, 200, { ok: true, last: registry.open(id).id })
        }
        case 'POST /turn': {
          const { text } = await readJson(req)
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
          return send(res, 202, { turnId: bot().startTurn(text.trim()) })
        }
        case 'GET /clients':
          return send(res, 200, { clients: [...clients.values()].sort((a, b) => b.last - a.last) })
        case 'POST /client-log': {
          const { entries } = await readJson(req)
          const client = String(req.headers['x-glass-client'] ?? '') || url.searchParams.get('glass_client') || 'unknown'
          for (const e of Array.isArray(entries) ? entries.slice(0, 50) : []) {
            if (!e || typeof e !== 'object') continue
            const j = JSON.stringify(e)
            push(deviceLog, j.length > 800 ? { client, at: Date.now(), cut: j.slice(0, 800) } : { client, ...e }, 500)
          }
          return send(res, 200, { ok: true })
        }
        case 'GET /client-log': {
          const n = Number(url.searchParams.get('n') ?? 150) || 150
          return send(res, 200, { device: deviceLog.slice(-n), requests: requests.slice(-n) })
        }
        case 'POST /test-question':
          return send(res, 202, { turnId: bot().testQuestion() })
        case 'POST /pair':
          console.log(`pair-code issued by=${who.id} ip=${ip}`)
          return send(res, 200, pairing.issue())
        case 'GET /sessions':
          return send(res, 200, { sessions: await bot().sessions(), voice: !!opts.voice?.enabled })
        case 'POST /sessions/stop':
        case 'POST /sessions/close': {
          const { id } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          const r = await bot().closeSession(id)
          opts.notify?.hub.closed(r.id)
          return send(res, 200, { ok: true, ...r })
        }
        case 'POST /sessions/close-past':
          return send(res, 200, { ok: true, ...(await bot().closePast()) })
        case 'POST /sessions/direct': {
          const { id, text } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
          return send(res, 202, { ok: true, ...(await bot().direct(id, text.trim())) })
        }
        case 'GET /agent-settings':
          return send(res, 200, await withUsage(await bot().agentSettings()))
        case 'POST /agent-settings': {
          const { model, effort } = settingsChange(await readJson(req), false)
          return send(res, 200, await withUsage(await bot().setAgentSettings({ model, effort })))
        }
        case 'GET /sessions/settings':
          return send(res, 200, await withUsage(await bot().sessionSettings(sessionId(url))))
        case 'POST /sessions/settings': {
          const { id, model, effort } = settingsChange(await readJson(req), true)
          const r = await bot().setSessionSettings(id!, { model, effort })
          console.log(`session-settings id=${id} model=${r.model} effort=${r.effort} by=${who.id}`)
          return send(res, 200, await withUsage(r))
        }
        case 'POST /sessions/new': {
          const { text } = await readJson(req)
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
          return send(res, 202, await bot().newSession(text.trim()))
        }
        case 'POST /sessions/tell': {
          const { id, text, ask } = await readJson(req)
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'id is required')
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
          return send(res, 202, await bot().tell(id, text.trim(), ask === true))
        }
        case 'POST /steer': {
          const { text } = await readJson(req)
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'text is required')
          return send(res, 202, await bot().steer(text.trim()))
        }
        case 'POST /voice':
          if (!opts.voice) throw new HttpError(503, 'speech-to-text is not configured on the bridge')
          return send(res, 200, opts.voice.open())
        case 'POST /approve': {
          const { id, choice, option, text } = await readJson(req)
          if (typeof id !== 'string') throw new HttpError(400, 'id is required')
          if (typeof text === 'string' && text.trim()) {
            // The owner's own (spoken) words as the answer to a confirm question.
            return send(res, 200, { ok: true, ...(await bot().approve(id, 'once', text.trim(), true)) })
          }
          if (option !== undefined && typeof option !== 'string') throw new HttpError(400, 'option must be a string')
          // An option label alone is enough for a bot confirm question.
          const c = (choice ?? (option !== undefined ? 'once' : undefined)) as ApprovalChoice
          if (!APPROVAL_CHOICES.includes(c)) {
            throw new HttpError(400, `choice must be one of ${APPROVAL_CHOICES.join('|')}`)
          }
          return send(res, 200, { ok: true, ...(await bot().approve(id, c, option as string | undefined)) })
        }
        case 'POST /stop':
          return send(res, 200, { ok: true, ...(await bot().stop()) })
        case 'GET /summary':
          return send(res, 200, bot().summary(turnParam))
        case 'GET /turns':
          return send(res, 200, { turns: bot().list() })
        case 'GET /state':
          return send(res, 200, bot().state())
        case 'GET /events':
          if (url.searchParams.get('wait')) return pollEvents(req, res, url, bot())
          return streamEvents(req, res, url, bot(), who.id)
        default:
          throw new HttpError(404, `no route ${route}`)
      }
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500
      if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) })
      else res.end()
    }
  })

  /**
   * Long poll (public edition): the events after `since` as one JSON reply, sent as soon as there is
   * at least one (or after `wait` seconds, at most 25, with none). Cloudflare's edge holds back
   * streamed bodies on quick tunnels, so an SSE stream arrives in bursts there; a finished response
   * always goes through at once.
   */
  function pollEvents(req: IncomingMessage, res: ServerResponse, url: URL, manager: TurnManager) {
    const since = Number(url.searchParams.get('since') ?? 0) || 0
    const waitMs = Math.min(25, Math.max(1, Number(url.searchParams.get('wait')) || 20)) * 1000
    const got: BridgeEvent[] = []
    let done = false
    let timer: NodeJS.Timeout | undefined
    let sub: { off: () => void; turn: { closed: boolean } } | undefined
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      sub?.off()
      send(res, 200, { events: got, closed: manager.get(url.searchParams.get('turn')).closed })
    }
    sub = manager.subscribe(url.searchParams.get('turn'), since, (ev) => {
      got.push(ev)
      // Let a burst of events (delta + tool + ...) gather before answering.
      clearTimeout(timer)
      timer = setTimeout(finish, 60)
    })
    if (!got.length) timer = setTimeout(finish, sub.turn.closed ? 0 : waitMs)
    req.on('close', () => {
      done = true
      clearTimeout(timer)
      sub?.off()
    })
  }

  function streamEvents(req: IncomingMessage, res: ServerResponse, url: URL, manager: TurnManager, device: string) {
    const since = Number(req.headers['last-event-id'] ?? url.searchParams.get('since') ?? 0) || 0
    // Resolve the turn before committing to a stream so an unknown turn is a plain 404.
    manager.get(url.searchParams.get('turn'))
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      // WebKit (the Even App / simulator WebView) sniffs the first bytes of a fetch body and holds
      // events back until the next chunk arrives; nosniff plus a 2 KB opening comment disables that.
      'x-content-type-options': 'nosniff',
      connection: 'keep-alive',
    })
    res.write(`: open ${' '.repeat(2048)}\n\n`)
    let off = () => {}
    const heartbeat = setInterval(() => res.write(': ping\n\n'), opts.heartbeatMs ?? 15000)
    const close = () => {
      clearInterval(heartbeat)
      clearTimeout(nudge)
      off()
      mine.delete(close)
      res.end()
    }
    const mine = streams.get(device) ?? new Set<() => void>()
    streams.set(device, mine)
    mine.add(close)
    // The EvenHub simulator's fetch bridge releases a body chunk only when the next one arrives,
    // so each event is followed by a separate small comment write that pushes it through.
    let nudge: NodeJS.Timeout | undefined
    const sub = manager.subscribe(url.searchParams.get('turn'), since, (ev) => {
      res.write(`id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
      clearTimeout(nudge)
      nudge = setTimeout(() => res.writable && res.write(': flush\n\n'), 25)
      if (ev.type === 'done') setTimeout(close, 60)
    })
    off = sub.off
    if (sub.turn.closed) setTimeout(close, 60)
    req.on('close', close)
  }
}
