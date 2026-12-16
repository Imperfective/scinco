// One-time pairing codes: a device that is already paired (web chat, phone page) or the server
// terminal (scripts/pair-code.sh) asks for a 6-digit code; a new device trades it for its OWN token
// (devices.ts). Creating a code needs a valid token; claiming one does not.
//
// A code is single use, lives 5 minutes, and only one is valid at a time. Guessing is bounded
// twice: per IP (server.ts: 5 wrong codes lock that IP out for 15 minutes) and per code (after
// 20 wrong guesses from anywhere the code is burned), so one code survives at most 20 guesses in
// a million.

import { randomInt } from 'node:crypto'

export const CODE_TTL_MS = 5 * 60_000
export const MAX_CODE_FAILS = 20

export class Pairing {
  private code: { value: string; expires: number; fails: number } | null = null
  private now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  issue(): { code: string; expiresIn: number } {
    const value = String(randomInt(0, 1_000_000)).padStart(6, '0')
    this.code = { value, expires: this.now() + CODE_TTL_MS, fails: 0 }
    return { code: value, expiresIn: CODE_TTL_MS / 1000 }
  }

  /** True once for the current code. A wrong guess counts against the code; too many burn it. */
  claim(given: unknown): boolean {
    const t = this.now()
    const code = this.code
    if (code && code.expires <= t) this.code = null
    const ok = typeof given === 'string' && !!this.code && given.replace(/\D/g, '') === this.code.value
    if (!ok) {
      if (this.code && ++this.code.fails >= MAX_CODE_FAILS) {
        console.log('pair-code burned after too many wrong guesses')
        this.code = null
      }
      return false
    }
    this.code = null
    return true
  }
}
