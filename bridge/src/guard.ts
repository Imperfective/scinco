// Brute-force guard (0.7.1): failed token or pairing-code attempts are counted per client IP;
// too many in a window lock that IP out for a while (429), and every failure is logged.

import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

/**
 * The client's IP. Caddy (the only way in from outside) appends the real address to
 * X-Forwarded-For, so the rightmost entry is the one Caddy saw. No header: the request came
 * straight to the bridge's socket or loopback port, i.e. from this server.
 */
export function clientIp(req: IncomingMessage, adminOnly = false, relayKey?: string): { ip: string; local: boolean } {
  // Public edition: the bridge's TCP port is what the tunnel (cloudflared) talks to, so nothing on
  // it is local. Only the admin socket (0600, the PC user's own terminal) is.
  if (adminOnly) {
    // Through the relay every request comes from the relay's address; the relay passes the phone's
    // address along with this bridge's relay key, which only it and this bridge know.
    const rk = req.headers['x-orca-relay-key']
    if (relayKey && typeof rk === 'string' && rk.length === relayKey.length && rk === relayKey) {
      const rip = String(req.headers['x-orca-relay-client'] ?? '').trim()
      if (rip) return { ip: `relay:${rip.slice(0, 64)}`, local: false }
    }
    const cf = String(req.headers['cf-connecting-ip'] ?? '').trim()
    const xffAll = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const ip = cf || xffAll.at(-1) || req.socket.remoteAddress || 'unknown'
    return { ip: ip.slice(0, 64), local: (req as AdminFlag).orcaGlassAdmin === true }
  }
  const xff = req.headers['x-forwarded-for']
  const raw = Array.isArray(xff) ? xff.join(',') : xff
  if (raw && raw.trim()) {
    const ip = raw.split(',').map((s) => s.trim()).filter(Boolean).at(-1) ?? 'unknown'
    return { ip: ip.slice(0, 64), local: false }
  }
  return { ip: req.socket.remoteAddress || 'local', local: true }
}

/**
 * A request the relay made itself for the Even app (notify.ts), not one it forwarded for somebody: it
 * has this bridge's relay key and a mark the relay removes from everything it forwards.
 */
export function fromRelay(req: IncomingMessage, relayKey?: string): boolean {
  const key = Buffer.from(String(req.headers['x-orca-relay-key'] ?? ''))
  const want = Buffer.from(relayKey ?? '')
  return want.length > 0 && key.length === want.length && timingSafeEqual(key, want) && req.headers['x-orca-relay-notify'] === '1'
}

/** Set on requests that arrived on the admin unix socket (see main.ts). */
export type AdminFlag = IncomingMessage & { orcaGlassAdmin?: boolean }

export interface GuardOptions {
  /** What is being guessed ("token", "pair"); used in log lines. */
  label: string
  max: number
  windowMs: number
  lockMs: number
  now?: () => number
  log?: (line: string) => void
}

export class Guard {
  private seen = new Map<string, { fails: number[]; until: number }>()
  private o: Required<GuardOptions>

  constructor(o: GuardOptions) {
    this.o = { now: Date.now, log: (l) => console.log(l), ...o }
  }

  /** Milliseconds this IP is still locked out (0 = not locked). */
  locked(ip: string): number {
    const e = this.seen.get(ip)
    return e ? Math.max(0, e.until - this.o.now()) : 0
  }

  /** Counts a failure; true when it (now) locks the IP out. */
  fail(ip: string, path: string): boolean {
    const t = this.o.now()
    const e = this.seen.get(ip) ?? { fails: [], until: 0 }
    e.fails = e.fails.filter((f) => t - f < this.o.windowMs)
    e.fails.push(t)
    this.seen.set(ip, e)
    this.o.log(`auth-fail ${this.o.label} ip=${ip} path=${path} n=${e.fails.length}/${this.o.max}`)
    if (e.fails.length >= this.o.max && e.until <= t) {
      e.until = t + this.o.lockMs
      e.fails = []
      this.o.log(`auth-lock ${this.o.label} ip=${ip} for ${Math.round(this.o.lockMs / 60_000)}m`)
      return true
    }
    if (this.seen.size > 5000) this.prune(t)
    return e.until > t
  }

  ok(ip: string): void {
    const e = this.seen.get(ip)
    if (e && e.until <= this.o.now()) this.seen.delete(ip)
  }

  private prune(t: number): void {
    for (const [ip, e] of this.seen) if (e.until <= t && e.fails.every((f) => t - f >= this.o.windowMs)) this.seen.delete(ip)
  }
}
