// Browser client for the glasses bridge. SSE is read over fetch so the bearer token rides in a
// header (EventSource cannot set headers); the stream resumes from the last seq on reconnect.

import type { SummaryView } from './view'
import type { LimitSwitch, PcCard } from './pcs'
import type { AgentChoice, EditorInfo, AgentSettings, BotCard, BotStatus, DeviceInfo, Session } from './screens'

export interface BridgeEvent {
  type: 'delta' | 'tool' | 'approval_request' | 'approval_resolved' | 'error' | 'done'
  seq: number
  turnId: string
  [k: string]: any
}

/** Who this device is, and the device paired last (GET /bots, 0.7.1). */
export interface DeviceState {
  self: string
  legacy: boolean
  newest?: { id: string; name: string; first: number }
}

export interface Settings {
  url: string
  token: string
}

declare const __APP_VERSION__: string
/** Lets the bridge log which build is talking to it (GET /clients). */
export const CLIENT_HEADER = { 'x-glass-client': `plugin/${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'}` }

export class BridgeClient {
  settings: Settings
  /** The bot every bot-scoped call is about (0.7.0, `?bot=`); empty = the bridge's default (Glass). */
  bot = ''
  /** 0.7.1: the bridge refused this device's token (cut off in "연결된 기기", or wrong). */
  onUnauthorized?: () => void

  constructor(settings: Settings) {
    this.settings = settings
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    // The version also rides in the query: a WebView that drops custom headers still reports it.
    const bot = this.bot && !/^\/(bots|pcs|healthz|devices|memory|agents|folders|editors|pair|notify|client-log|clients|voice)\b/.test(path) ? `&bot=${encodeURIComponent(this.bot)}` : ''
    const q = `${path.includes('?') ? '&' : '?'}glass_client=${encodeURIComponent(CLIENT_HEADER['x-glass-client'])}${bot}`
    const res = await fetch(this.settings.url.replace(/\/+$/, '') + path + q, {
      method,
      headers: {
        authorization: `Bearer ${this.settings.token}`,
        ...CLIENT_HEADER,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json().catch(() => ({}))
    if (res.status === 401 && this.settings.token) this.onUnauthorized?.()
    if (!res.ok) throw new Error(json.error ?? `${method} ${path} -> ${res.status}`)
    return json as T
  }

  health = () => this.call<{ ok: boolean; adapter: string }>('GET', '/healthz')
  /** 0.7.0: the bot list, the bot the owner used last, whether "+ 새 봇" works on this backend. */
  bots = () => this.call<{ bots: BotCard[]; last: string; canCreate: boolean; device?: DeviceState }>('GET', '/bots')
  /** Every PC this bridge reaches, its own first (404 on bridges before 0.8.9). */
  pcs = () => this.call<{ pcs: PcCard[] }>('GET', '/pcs')
  /** Takes a PC that is off from that list. */
  forgetPc = (id: string) => this.call<{ ok: boolean; name: string }>('POST', '/pcs/forget', { id })
  /** "봇 삭제" (0.7.1): stops its sessions, closes its chat, its folder goes to the trash (7 days). */
  deleteBot = (id: string) => this.call<{ ok: boolean; id: string; stopped: number; trash?: string; warnings: string[] }>('POST', '/bots/delete', { id })
  /** Continuity: the saved history the phone keeps for when the PC is off (404 when off on the bridge). */
  memorySnapshot = () => this.call<import('./memory.ts').MemorySnapshot>('GET', '/memory/snapshot')
  /** Glasses notifications and the Widget (notify.ts; 404 on older bridges). */
  notifyBind = (body: { code?: string; lang: string; kinds: string[]; peers: string[] }) => this.call<import('./notify.ts').BindReply>('POST', '/notify/bind', body)
  notifySeen = (items: import('./notify.ts').SeenItem[]) => this.call<{ ok: boolean }>('POST', '/notify/seen', { items })
  /** "연결된 기기" (0.7.1). */
  devices = () => this.call<{ devices: DeviceInfo[]; self: string }>('GET', '/devices')
  revokeDevice = (id: string) => this.call<{ ok: boolean; id: string }>('POST', '/devices/revoke', { id })
  /** A device still on the shared (pre-0.7.1) token gets its own. */
  upgrade = (name?: string) => this.call<{ token: string; id: string; name: string }>('POST', '/devices/upgrade', name ? { name } : {})
  /** A 6-digit code for a new device (only a connected device can make one). */
  pairCode = () => this.call<{ code: string; expiresIn: number }>('POST', '/pair', {})
  /** "+ 새 봇": the bridge makes its home folder and rules and starts its chat (first message = turnId). */
  createBot = (name: string, purpose: string, on: { agent?: string; folder?: string } = {}) =>
    this.call<{ ok: boolean; bot: { id: string; name: string; purpose: string; provider?: string }; turnId: string | null }>('POST', '/bots', { name, purpose, ...on })
  /** Scinco integrations: the agents this PC can run, folders to start them in, a new agent session. */
  agents = () => this.call<{ agents: AgentChoice[] }>('GET', '/agents')
  folders = (path?: string | null) =>
    this.call<{ path: string | null; parent: string | null; dirs: Array<{ name: string; path: string }>; recent: Array<{ path: string; agent?: string }>; roots: string[] }>('GET', `/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`)
  /** Editors attached through the Scinco Link extension, and one command to one of them. */
  editors = () => this.call<{ editors: EditorInfo[] }>('GET', '/editors')
  editorCommand = (editor: string, action: string, args: Record<string, unknown> = {}) =>
    this.call<{ ok: boolean; result?: any; error?: string }>('POST', '/editors/command', { editor, action, args })
  startSession = (agent: string, cwd: string, text: string) => this.call<{ ok: boolean; id: string }>('POST', '/sessions/start', { agent, cwd, text })
  /** "봇 끄기": ends its chat; its folder stays. */
  botOff = (id: string) => this.call<{ ok: boolean; id: string; stopped?: number; kept?: boolean; warning?: string }>('POST', '/bots/off', { id })
  /** "작업 현황 정리" (0.7.3) of the open bot. */
  botStatus = () => this.call<BotStatus>('GET', `/bots/status${this.bot ? `?bot=${encodeURIComponent(this.bot)}` : ''}`)
  /** The owner opened this bot: the app opens there next time. */
  openBot = (id: string) => this.call<{ ok: boolean; last: string }>('POST', '/bots/open', { id })
  /** A group also says which bot got it (`open`: `pc-<id>.<bot>`), so its answer can be followed. */
  turn = (text: string) => this.call<{ turnId: string; open?: string }>('POST', '/turn', { text })
  approve = (id: string, choice: string, option?: string) =>
    this.call<{ ok: boolean; turnId?: string }>('POST', '/approve', option === undefined ? { id, choice } : { id, option })
  /** The owner's own (spoken) words as the answer to a confirm question. */
  answerText = (id: string, text: string) => this.call<{ ok: boolean; turnId?: string }>('POST', '/approve', { id, text })
  /** Instruction during a running turn (or a new turn when none runs). */
  steer = (text: string) => this.call<{ turnId: string; steered: boolean }>('POST', '/steer', { text })
  sessions = () => this.call<{ sessions: Session[]; voice: boolean }>('GET', '/sessions')
  /** Orchestration: Glass starts a worker ("새 세션으로 시작: <text>"). */
  newSession = (text: string) => this.call<{ turnId: string; steered: boolean }>('POST', '/sessions/new', { text })
  /** Orchestration, through Glass: `ask` = "Glass에게 묻기" about one session, else an instruction for Glass to carry. */
  tell = (id: string, text: string, ask = false) => this.call<{ turnId: string; steered: boolean }>('POST', '/sessions/tell', { id, text, ...(ask ? { ask } : {}) })
  /** "직접 지시": straight to that worker, not through Glass (`via: glass` when it had no live input). */
  direct = (id: string, text: string) => this.call<{ ok: boolean; id: string; via: 'chat' | 'terminal' | 'glass'; turnId?: string; steered?: boolean }>('POST', '/sessions/direct', { id, text })
  /** Live: stops that one worker. Finished: releases it in Orca if held, and drops it from the list. */
  closeSession = (id: string) => this.call<{ ok: boolean; id: string; action: 'stopped' | 'released' | 'dismissed'; warning?: string }>('POST', '/sessions/close', { id })
  /** "지난 세션 모두 닫기". */
  closePast = () => this.call<{ ok: boolean; closed: number; released: number; warnings: string[] }>('POST', '/sessions/close-past', {})
  agentSettings = () => this.call<AgentSettings>('GET', '/agent-settings')
  /** 1.0.7, a bot (or one of its sessions) on another PC behind this bridge: what is left of that PC's account. */
  limit = (session?: string) => this.call<{ usage?: AgentSettings['usage'] }>('GET', `/limit${session ? `?session=${encodeURIComponent(session)}` : ''}`)
  /** 1.0.8: the paired PCs whose limits the hub has, each with the owner's switch (404 before 1.0.8). */
  pcLimits = () => this.call<{ pcs: LimitSwitch[] }>('GET', '/pcs/limits')
  setPcLimits = (id: string, on: boolean) => this.call<LimitSwitch>('POST', '/pcs/limits', { id, on })
  setAgentSettings = (change: { model?: string; effort?: string }) => this.call<AgentSettings>('POST', '/agent-settings', change)
  /** 0.8.5: one session's model / effort (sessions with `settings`); a change keeps its conversation. */
  sessionSettings = (id: string) => this.call<AgentSettings>('GET', `/sessions/settings?id=${encodeURIComponent(id)}`)
  setSessionSettings = (id: string, change: { model?: string; effort?: string }) => this.call<AgentSettings>('POST', '/sessions/settings', { id, ...change })
  voiceOpen = () => this.call<{ id: string }>('POST', '/voice', {})
  voiceEnd = (id: string) => this.call<{ text: string; seconds: number }>('POST', `/voice/${id}/end`, {})
  voiceCancel = (id: string) => this.call<{ ok: boolean }>('POST', `/voice/${id}/cancel`, {}).catch(() => null)
  /** Sends raw PCM (16 kHz s16le mono); returns the live transcript so far. */
  async voiceAppend(id: string, pcm: Uint8Array): Promise<{ text: string; seconds: number }> {
    const res = await fetch(`${this.settings.url.replace(/\/+$/, '')}/voice/${id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.settings.token}`, ...CLIENT_HEADER, 'content-type': 'application/octet-stream' },
      body: pcm as BodyInit,
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error ?? `voice -> ${res.status}`)
    return json
  }
  /** A fake question for the button test (answered in the bridge, never sent to Glass). */
  clientLog = (entries: unknown[]) => this.call<{ ok: boolean }>('POST', '/client-log', { entries })
  testQuestion = () => this.call<{ turnId: string }>('POST', '/test-question', {})
  stop = () => this.call<{ turnId: string | null }>('POST', '/stop', {})
  summary = (turnId?: string) =>
    this.call<SummaryView>('GET', `/summary${turnId ? `?turn=${turnId}` : ''}`)
  turns = () => this.call<{ turns: Array<{ turnId: string; prompt: string; status: string }> }>('GET', '/turns')
  state = () => this.call<{ adapter: string; activeTurn: string | null; pendingApprovals: BridgeEvent[] }>('GET', '/state')

  /**
   * Long poll instead of SSE (public edition: the bridge is behind Cloudflare, whose edge holds back
   * streamed bodies on quick tunnels). Same events, same order; each request returns at once when
   * there are new ones.
   */
  poll = false

  /** A turn's events until `done` by long polling (see `poll`). */
  private async pollFollow(turnId: string, onEvent: (ev: BridgeEvent) => void, signal?: AbortSignal, onStatus?: (what: string, detail?: string) => void): Promise<void> {
    let since = 0
    let fails = 0
    while (!signal?.aborted) {
      try {
        const res = await fetch(`${this.settings.url.replace(/\/+$/, '')}/events?turn=${turnId}&since=${since}&wait=20&glass_client=${encodeURIComponent(CLIENT_HEADER['x-glass-client'])}`, {
          headers: { authorization: `Bearer ${this.settings.token}`, ...CLIENT_HEADER },
          signal,
        })
        if (res.status === 401) return void this.onUnauthorized?.()
        if (!res.ok) throw new Error(`events -> ${res.status}`)
        const { events, closed } = (await res.json()) as { events: BridgeEvent[]; closed: boolean }
        fails = 0
        for (const ev of events) {
          since = ev.seq
          onEvent(ev)
          onStatus?.('poll-event', `${ev.type} #${ev.seq}`)
          if (ev.type === 'done') return
        }
        if (closed && !events.length) return
      } catch (err) {
        if (signal?.aborted) return
        if (++fails > 20) return
        onStatus?.('poll-error', String(err instanceof Error ? err.message : err).slice(0, 120))
        await new Promise((r) => setTimeout(r, Math.min(5000, 500 * 2 ** fails)))
      }
    }
  }

  /** Streams a turn's events until `done`, reconnecting from the last seq if the stream drops. */
  async follow(turnId: string, onEvent: (ev: BridgeEvent) => void, signal?: AbortSignal, onStatus?: (what: string, detail?: string) => void): Promise<void> {
    if (this.poll) return this.pollFollow(turnId, onEvent, signal, onStatus)
    let since = 0
    for (let attempt = 0; attempt < 20 && !signal?.aborted; attempt++) {
      try {
        const res = await fetch(`${this.settings.url.replace(/\/+$/, '')}/events?turn=${turnId}&since=${since}&glass_client=${encodeURIComponent(CLIENT_HEADER['x-glass-client'])}`, {
          headers: { authorization: `Bearer ${this.settings.token}`, ...CLIENT_HEADER, accept: 'text/event-stream' },
          signal,
        })
        if (res.status === 401) return void this.onUnauthorized?.()
        if (!res.ok || !res.body) throw new Error(`events -> ${res.status}${res.body ? '' : ' (no body)'}`)
        onStatus?.('sse-open', `attempt ${attempt} since ${since}`)
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buf = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += decoder.decode(value, { stream: true })
          let cut: number
          while ((cut = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, cut)
            buf = buf.slice(cut + 2)
            const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
            if (!data) continue
            const ev = JSON.parse(data) as BridgeEvent
            since = ev.seq
            onEvent(ev)
            onStatus?.('sse-event', `${ev.type} #${ev.seq}`)
            if (ev.type === 'done') return
          }
        }
        onStatus?.('sse-end', `since ${since}`)
      } catch (err) {
        if (signal?.aborted) return
        console.warn('[g2] event stream dropped, retrying', err)
        onStatus?.('sse-error', String(err instanceof Error ? err.message : err).slice(0, 120))
      }
      await new Promise((r) => setTimeout(r, Math.min(5000, 500 * 2 ** attempt)))
    }
  }
}

/**
 * Words given while a permission request (allow or deny, no options) is open: the command is denied first, then they go as
 * an instruction. Null: denied, but the bot takes no instruction while it works. Never through /approve with the
 * words: bridges up to 0.8.10 take any words there as "allow".
 */
export async function denyAndTell(c: Pick<BridgeClient, 'approve' | 'steer'>, id: string, text: string): Promise<{ turnId: string; steered: boolean } | null> {
  await c.approve(id, 'deny')
  return c.steer(text).catch(() => null)
}
