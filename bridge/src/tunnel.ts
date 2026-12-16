// Public edition: how the phone reaches this PC.
//
// cloudflared runs a free quick tunnel (no Cloudflare account) as its own service, so restarting
// the bridge keeps the URL. Its URL (https://<words>.trycloudflare.com) still changes whenever
// cloudflared itself restarts (reboot, crash, update). The bridge notices (cloudflared's metrics
// server answers GET /quicktunnel with the hostname; the log is the fallback) and:
//  - writes it to tunnel.json (the `orca-glass` CLI prints it),
//  - registers it with the relay, when one is configured: the plugin only ever talks to the relay's
//    fixed origin (Even Hub apps may only reach origins listed in app.json) at
//    <relay>/b/<bridge id>/..., and the relay forwards to whatever URL this bridge registered last.
//    The relay secret proves it is the same bridge; the relay keeps only its hash.
// A URL set by hand (BRIDGE_PUBLIC_URL: the user's own named tunnel or LAN address) wins.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile } from './platform.ts'

export interface TunnelOptions {
  /** cloudflared --metrics address, e.g. 127.0.0.1:20241 */
  metrics?: string
  /** cloudflared's log file (fallback when the metrics server has no /quicktunnel). */
  log?: string
  /** A fixed URL the user set (named tunnel, LAN); no polling. */
  fixedUrl?: string
  /** Where the current URL is written for the CLI. */
  stateFile: string
  relay?: { base: string; id: string; secret: string; key: string }
  pollMs?: number
  fetch?: typeof fetch
  logLine?: (s: string) => void
}

export interface TunnelState {
  url: string | null
  since: number | null
  relay: { base: string; id: string; registered: number | null; error: string | null } | null
}

const QUICK = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/g

/** The newest quick-tunnel URL in a cloudflared log. */
export function urlFromLog(text: string): string | null {
  const all = text.match(QUICK)
  return all ? all[all.length - 1] : null
}

export class Tunnel {
  state: TunnelState
  private o: TunnelOptions
  private timer?: NodeJS.Timeout
  private lastRegister = 0
  private f: typeof fetch
  private say: (s: string) => void

  constructor(o: TunnelOptions) {
    this.o = o
    this.f = o.fetch ?? fetch
    this.say = o.logLine ?? ((s) => console.log(s))
    this.state = { url: o.fixedUrl ?? null, since: o.fixedUrl ? Date.now() : null, relay: o.relay ? { base: o.relay.base, id: o.relay.id, registered: null, error: null } : null }
  }

  /** Looks up the URL now; registers it with the relay when it changed (or every 10 minutes). */
  async check(): Promise<TunnelState> {
    const url = this.o.fixedUrl ?? (await this.discover())
    if (url && url !== this.state.url) {
      this.say(`tunnel url ${url}`)
      this.state.url = url
      this.state.since = Date.now()
      this.lastRegister = 0
    }
    if (this.state.url && this.o.relay && Date.now() - this.lastRegister > 10 * 60_000) await this.register()
    this.save()
    return this.state
  }

  start(): void {
    void this.check().catch((e) => this.say(`tunnel check failed: ${e}`))
    this.timer = setInterval(() => void this.check().catch((e) => this.say(`tunnel check failed: ${e}`)), this.o.pollMs ?? 15_000)
    this.timer.unref()
  }

  stop(): void {
    clearInterval(this.timer)
  }

  private async discover(): Promise<string | null> {
    if (this.o.metrics) {
      try {
        const r = await this.f(`http://${this.o.metrics}/quicktunnel`, { signal: AbortSignal.timeout(3000) })
        if (r.ok) {
          const j = (await r.json()) as { hostname?: string }
          if (j.hostname && /^[a-z0-9-]+\.trycloudflare\.com$/.test(j.hostname)) return `https://${j.hostname}`
        }
      } catch {}
    }
    if (this.o.log && existsSync(this.o.log)) {
      try {
        const text = readFileSync(this.o.log, 'utf8')
        return urlFromLog(text.slice(-200_000))
      } catch {}
    }
    return null
  }

  private async register(): Promise<void> {
    const r = this.o.relay!
    try {
      const res = await this.f(`${r.base}/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: r.id, url: this.state.url, secret: r.secret, key: r.key }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`)
      this.lastRegister = Date.now()
      if (this.state.relay!.error || !this.state.relay!.registered) this.say(`relay: registered ${r.id}`)
      this.state.relay!.registered = this.lastRegister
      this.state.relay!.error = null
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err)
      if (this.state.relay!.error !== msg) this.say(`relay: register failed: ${msg}`)
      this.state.relay!.error = msg
    }
  }

  private save(): void {
    try {
      writeFileSync(this.o.stateFile + '.tmp', JSON.stringify(this.state, null, 1), { mode: 0o600 })
      replaceFile(this.o.stateFile + '.tmp', this.o.stateFile)
    } catch {}
  }
}
