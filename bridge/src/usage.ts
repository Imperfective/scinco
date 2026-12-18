// How much of the account's AI usage is left, for the model in use (glasses header, 설정, phone page).
//
// Source: `orca account list --json` → result.rateLimits.<provider>. That JSON also holds account
// emails and ids. Only percentages, the window and its reset time leave this file: the raw answer is
// reduced right after parsing, never kept, and neither it nor an error text is ever logged.

import type { OrcaRunner } from './adapters/orca.ts'
import { familyOf } from './models.ts'

/** One limit window of the account. */
export interface UsageWindow {
  /** session = the short one (5 hours), weekly, monthly; `model` = a weekly limit of one model family. */
  kind: 'session' | 'weekly' | 'monthly' | 'model'
  /** kind `model`: whose limit it is ("Fable"). */
  model?: string
  /** Percent left, 0-100. */
  left: number
  minutes: number
  resetsAt: number | null
  /** It limits the model in use (always, except another model's own window). */
  applies: boolean
}

export interface Usage {
  /** When Orca last read it (ms). The client shows old data as unknown (plugin screens.ts, usageNow). */
  at: number
  windows: UsageWindow[]
}

type Read = { at: number; windows: Array<Omit<UsageWindow, 'applies'>> }

/** The rateLimits key of an agent (`claude-code` → claude, `acp:gemini` → gemini). */
export const providerOf = (agent: string): string => ({ 'claude-code': 'claude' })[agent] ?? agent.replace(/^acp:/, '')

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function windowOf(raw: any, kind: UsageWindow['kind'], model?: string): Omit<UsageWindow, 'applies'> | null {
  if (!raw || !finite(raw.usedPercent)) return null
  const left = Math.min(100, Math.max(0, 100 - raw.usedPercent))
  return {
    kind, ...(model ? { model } : {}),
    // A little left is not nothing: 0 only when it is used up.
    left: left > 0 ? Math.max(1, Math.round(left)) : 0,
    minutes: finite(raw.windowMinutes) ? raw.windowMinutes : 0,
    resetsAt: finite(raw.resetsAt) && raw.resetsAt > 0 ? raw.resetsAt : null,
  }
}

/** Percentages, windows and reset times per provider; providers without any are left out. */
export function reduceLimits(result: any): Map<string, Read> {
  const out = new Map<string, Read>()
  for (const [provider, r] of Object.entries<any>(result?.rateLimits ?? {})) {
    // After a failed read Orca keeps the last windows with their old updatedAt (status "error"): the
    // time decides whether they are still good, not the status.
    if (!r || typeof r !== 'object' || r.status === 'unavailable' || !finite(r.updatedAt) || r.updatedAt <= 0) continue
    const windows = [
      windowOf(r.session, 'session'), windowOf(r.weekly, 'weekly'), windowOf(r.monthly, 'monthly'),
      // `fableWeekly`: a limit of one model family, on top of the weekly one.
      ...Object.keys(r).map((k) => /^([a-z]+)Weekly$/.exec(k)).filter((m) => m !== null)
        .map((m) => windowOf(r[m[0]], 'model', m[1].charAt(0).toUpperCase() + m[1].slice(1))),
    ].filter((w) => w !== null)
    if (windows.length) out.set(provider, { at: r.updatedAt, windows })
  }
  return out
}

export interface UsageReaderOptions {
  run: OrcaRunner
  /** How long one read is good for. */
  ttlMs?: number
  /** The longest a request waits, and only while nothing was ever read (`orca account list` takes seconds). */
  waitMs?: number
}

/** Reads the limits at most once a minute, in the background; a screen never waits for it or fails on it. */
export class UsageReader {
  private opts: Required<UsageReaderOptions>
  private limits: Map<string, Read> | null = null
  private triedAt = 0
  private loading: Promise<void> | null = null

  constructor(opts: UsageReaderOptions) {
    this.opts = { ttlMs: 60_000, waitMs: 1500, ...opts }
  }

  /** Starts a read when the last one is older than the cache time (failed ones count too). */
  refresh(): Promise<void> {
    if (this.loading) return this.loading
    if (this.triedAt && Date.now() - this.triedAt < this.opts.ttlMs) return Promise.resolve()
    this.triedAt = Date.now()
    this.loading = (async () => {
      try {
        const r = await this.opts.run(['account', 'list', '--json'], 20_000)
        const json = JSON.parse(r.stdout)
        if (r.code === 0 && json?.ok !== false) this.limits = reduceLimits(json.result ?? json)
      } catch {
        // An older Orca, or none: no usage. Nothing is logged (the text may name an account).
      } finally {
        this.loading = null
      }
    })()
    return this.loading
  }

  /** The windows of the agent's account, marked for the model in use; undefined when nothing is known. */
  async get(agent: string, models: Array<string | null | undefined>): Promise<Usage | undefined> {
    const read = this.refresh()
    if (!this.limits) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([read, new Promise((r) => (timer = setTimeout(r, this.opts.waitMs)))])
      clearTimeout(timer)
    }
    const hit = this.limits?.get(providerOf(agent))
    if (!hit) return undefined
    const families = models.filter((m) => !!m).map((m) => familyOf(m!))
    return { at: hit.at, windows: hit.windows.map((w) => ({ ...w, applies: w.kind !== 'model' || families.includes(w.model!.toLowerCase()) })) }
  }
}

/** Older than this, a reading is not shown as a number (plugin screens.ts USAGE_OLD_MS). */
export const USAGE_OLD_MS = 30 * 60_000

/** How far ahead of this clock a reading may be dated and still count (clocks of one PC, a few seconds apart). */
const FUTURE_MS = 5 * 60_000

/** One limit, as the Widget gets it (relay/worker.js): the tightest window still trusted, with when it was read. */
export interface Tightest { kind: UsageWindow['kind']; model?: string; minutes: number; left: number; at: number; resetsAt?: number }

/**
 * The tightest window that limits the model in use and can still be trusted: read in the last 30 minutes,
 * not reset since. Undefined otherwise: the Widget then shows no number (the glasses' usageNow, same rule).
 */
export function tightest(u: Usage | undefined, now = Date.now()): Tightest | undefined {
  // Dated ahead of this clock (more than a little): not a reading to trust, however fresh it looks.
  if (!u || !(now - u.at <= USAGE_OLD_MS) || u.at - now > FUTURE_MS) return undefined
  const w = u.windows.filter((x) => x.applies && (!x.resetsAt || x.resetsAt > now)).sort((a, b) => a.left - b.left || b.minutes - a.minutes)[0]
  if (!w) return undefined
  return { kind: w.kind, ...(w.model ? { model: w.model } : {}), minutes: w.minutes, left: w.left, at: u.at, ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) }
}

/** The lowest of several (bots on different accounts): the one closest to running out. */
export const lowest = (list: Array<Tightest | undefined>): Tightest | undefined =>
  list.filter((x): x is Tightest => !!x).sort((a, b) => a.left - b.left || b.minutes - a.minutes)[0]

/**
 * An account counts for the Widget while it is in use: some agent on its PC, of its provider, is working or
 * waits for the owner, or changed within this time. Five hours, the short limit's own window: an account nobody
 * used for that long has a fresh short limit, and its number would only stand in for one that matters (a hub
 * whose own agents sit idle while the owner works with another PC's). The account is the PC's, shared by every
 * agent of that provider there (Orca bots, the bridge's bots, worker sessions), so all of them count.
 */
export const IN_USE_MS = 5 * 60 * 60_000

/** One agent as Orca lists it (`orca agent list`), or a session row: its tool, its state, its last change. */
export interface Activity { agent?: string | null; state?: string | null; updatedAt?: number | string | null; hostId?: string | null }

/** Working or waiting for the owner, in Orca's words (agent list) or the bridge's (SessionInfo). */
const BUSY = new Set(['working', 'answer', 'waiting', 'blocked'])

/**
 * When it last changed, in ms. Orca's `agent list` gives a number in ms (checked against a real Orca, 2026-12); seconds
 * and ISO text are taken too, so a change of unit there does not make every agent idle at once.
 */
export function changedAt(v: unknown): number | undefined {
  const n = typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : typeof v === 'string' ? Date.parse(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return undefined
  return n < 1e11 ? n * 1000 : n
}

export const inUse = (a: Activity, now = Date.now()): boolean => {
  if (BUSY.has(String(a.state ?? ''))) return true
  const t = changedAt(a.updatedAt)
  return t !== undefined && now - t <= IN_USE_MS
}

/**
 * The providers whose account is in use on one PC. Only agents running on that PC count: one on an SSH machine
 * of its Orca (`hostId` other than local) uses that machine's account.
 */
export function providersInUse(rows: Activity[], now = Date.now()): Set<string> {
  const out = new Set<string>()
  for (const a of rows) if (a.agent && (!a.hostId || a.hostId === 'local') && inUse(a, now)) out.add(providerOf(String(a.agent)))
  return out
}

/** One of this PC's bots, for the Widget's limit: its conversation, and its model when it is read. */
export interface LimitBot {
  main: { state: 'answer' | 'working' | 'done'; updatedAt?: number }
  settings: () => Promise<{ agent?: string; model?: string | null; modelLabel?: string | null } | undefined>
}

/**
 * The Widget's limit of this PC: the lowest of its accounts in use. A provider is in use when one of Orca's agents
 * here (`agents`) or one of the bridge's bots is; a bot in use also tells its model, so a model's own window (Fable's
 * weekly) counts only when a bot in use runs that model. Idle accounts are not read at all.
 */
export async function ownLimit(o: { usage: Pick<UsageReader, 'get'>; agents: () => Promise<Activity[]>; bots: LimitBot[] }, now = Date.now()): Promise<Tightest | undefined> {
  const models = new Map<string, Array<string | null | undefined>>()
  for (const p of providersInUse(await o.agents().catch(() => []), now)) models.set(p, [])
  await Promise.all(o.bots.filter((b) => inUse(b.main, now)).map(async (b) => {
    const st = await b.settings().catch(() => undefined)
    if (!st?.agent) return
    const p = providerOf(st.agent)
    models.set(p, [...(models.get(p) ?? []), st.model, st.modelLabel])
  }))
  return lowest(await Promise.all([...models].map(async ([p, m]) => tightest(await o.usage.get(p, m).catch(() => undefined), now))))
}
