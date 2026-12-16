// Paired devices (0.7.1). Every device that pairs (6-digit code) gets its own random token; the
// bridge keeps only its SHA-256 (devices.json, 600), so a copy of that file lets nobody in.
// "연결 끊기" deletes the entry: that device's next request is 401.
//
// The master token (BRIDGE_TOKEN in bridge.env) is two things:
//  - the server terminal's key: requests that reach the unix socket directly (no X-Forwarded-For,
//    i.e. not through Caddy) are always accepted with it (scripts, `scripts/pair-code.sh`);
//  - "기존 기기 (공용 토큰)": every device paired before 0.7.1 holds it. It shows up as one entry
//    in the device list and can be cut off from the internet like any device. 0.7.1 clients
//    swap it for their own token on their own (POST /devices/upgrade), so nobody has to pair again.

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile } from './platform.ts'
import { LANG } from './lang.ts'

export const LEGACY_ID = 'legacy'
export const SERVER_ID = 'server'

export interface Device {
  id: string
  name: string
  ua: string
  client: string
  /** sha256(token), hex. */
  hash: string
  first: number
  last: number
  legacy?: boolean
}

export interface DeviceView {
  id: string
  name: string
  ua: string
  client: string
  first: number
  last: number
  legacy: boolean
  self: boolean
}

export interface Who {
  id: string
  legacy: boolean
  server: boolean
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

const DEVICE = LANG === 'en' ? 'Device' : '기기'
const GLASSES_APP = LANG === 'en' ? 'Glasses app' : '안경 앱'

/** A short readable name from a user agent ("iPhone · Safari", "안경 앱 · iPhone"). */
export function deviceName(ua: string, client = ''): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : DEVICE
  // The glasses app: the Even app's WebView sends a plain mobile user agent (no Even marker), so the
  // phone's OS is the useful part ("안경 앱 · iPhone").
  if (/^plugin\//.test(client)) return os === DEVICE ? GLASSES_APP : `${GLASSES_APP} · ${os}`
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ''
  return br ? `${os} · ${br}` : os
}

const clip = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n)

export class Devices {
  private list: Device[] = []
  private revokedMaster: string | null = null
  private masterHash: string
  private file?: string
  private now: () => number
  private dirty = false
  private timer?: NodeJS.Timeout

  /**
   * `legacy: false` (public edition): the master token is the PC terminal's key only. It is never
   * accepted from outside and there is no "기존 기기" entry; every phone pairs with a code.
   */
  constructor(o: { master: string; file?: string; now?: () => number; legacy?: boolean }) {
    this.masterHash = sha256(o.master)
    this.file = o.file
    this.now = o.now ?? Date.now
    let saved: { devices?: Device[]; revokedMaster?: string } | null = null
    if (o.file && existsSync(o.file)) {
      try {
        saved = JSON.parse(readFileSync(o.file, 'utf8'))
      } catch (err) {
        console.warn(`could not load ${o.file}: ${err}`)
      }
    }
    this.list = (saved?.devices ?? []).filter((d) => d && typeof d.hash === 'string' && typeof d.id === 'string')
    // Names given before the OS-based glasses-app name: "안경 앱 (브라우저)" was the owner's iPhone.
    for (const d of this.list) if (!d.legacy && /^안경 앱 \((브라우저|Even)\)$/.test(d.name)) d.name = deviceName(d.ua, d.client || 'plugin/')
    this.revokedMaster = saved?.revokedMaster ?? null
    if (o.legacy === false) {
      this.list = this.list.filter((d) => !d.legacy)
      this.revokedMaster = this.masterHash
    }
    // Before 0.7.1 every device held the master token: one entry stands for them all.
    if (!this.legacyRevoked && !this.list.some((d) => d.legacy && d.hash === this.masterHash)) {
      this.list = this.list.filter((d) => !d.legacy)
      const t = this.now()
      this.list.unshift({ id: LEGACY_ID, name: '기존 기기 (공용 토큰)', ua: '', client: '', hash: this.masterHash, first: t, last: t, legacy: true })
      this.save()
    }
    if (o.file) {
      this.timer = setInterval(() => this.dirty && this.save(), 60_000)
      this.timer.unref()
    }
  }

  private get legacyRevoked(): boolean {
    return this.revokedMaster === this.masterHash
  }

  /** Who holds this token. `local`: the request came straight to the socket (server terminal). */
  authenticate(token: string | null | undefined, local: boolean): Who | null {
    if (!token) return null
    const h = sha256(token)
    if (h === this.masterHash) {
      if (local) return { id: SERVER_ID, legacy: false, server: true }
      if (this.legacyRevoked) return null
      return { id: LEGACY_ID, legacy: true, server: false }
    }
    const d = this.list.find((x) => !x.legacy && x.hash === h)
    return d ? { id: d.id, legacy: false, server: false } : null
  }

  /** Last seen (saved at most once a minute). */
  touch(id: string, ua: string, client: string): void {
    const d = this.list.find((x) => x.id === id)
    if (!d) return
    d.last = this.now()
    if (d.legacy) {
      // The legacy entry is many devices: remember the newest one that used it.
      d.ua = clip(ua, 160)
      d.client = clip(client, 60)
    }
    this.dirty = true
  }

  /** A new device: its own token (returned once, stored hashed). */
  issue(o: { name?: unknown; ua?: string; client?: string }): { id: string; token: string; name: string } {
    const token = 'g2d_' + randomBytes(32).toString('base64url')
    const ua = clip(o.ua, 160)
    const client = clip(o.client, 60)
    const name = clip(o.name, 40) || deviceName(ua, client)
    let id: string
    do id = 'd_' + randomBytes(6).toString('hex')
    while (this.list.some((d) => d.id === id))
    const t = this.now()
    this.list.push({ id, name, ua, client, hash: sha256(token), first: t, last: t })
    // Old entries are dropped only beyond a generous cap (oldest last-seen first).
    if (this.list.length > 50) {
      const drop = this.list.filter((d) => !d.legacy).sort((a, b) => a.last - b.last)[0]
      this.list = this.list.filter((d) => d !== drop)
    }
    this.save()
    return { id, token, name }
  }

  /** "연결 끊기": that token stops working now. The legacy entry cuts the master token off the internet. */
  revoke(id: string): boolean {
    const d = this.list.find((x) => x.id === id)
    if (!d) return false
    this.list = this.list.filter((x) => x !== d)
    if (d.legacy) this.revokedMaster = this.masterHash
    this.save()
    return true
  }

  has(id: string): boolean {
    return id === SERVER_ID || this.list.some((d) => d.id === id)
  }

  views(self: string): DeviceView[] {
    return this.list.map((d) => ({ id: d.id, name: d.name, ua: d.ua, client: d.client, first: d.first, last: d.last, legacy: !!d.legacy, self: d.id === self }))
  }

  /** The device paired last (clients show "새 기기가 연결됐어요" when it changes). */
  newest(): { id: string; name: string; first: number } | undefined {
    const d = this.list.filter((x) => !x.legacy).sort((a, b) => b.first - a.first)[0]
    return d ? { id: d.id, name: d.name, first: d.first } : undefined
  }

  save(): void {
    this.dirty = false
    if (!this.file) return
    try {
      writeFileSync(this.file + '.tmp', JSON.stringify({ devices: this.list, ...(this.revokedMaster ? { revokedMaster: this.revokedMaster } : {}) }, null, 1), { mode: 0o600 })
      replaceFile(this.file + '.tmp', this.file)
    } catch (err) {
      console.warn(`could not save ${this.file}: ${err}`)
    }
  }

  dispose(): void {
    clearInterval(this.timer)
    if (this.dirty) this.save()
  }
}
