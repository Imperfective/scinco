// What is left of a paired PC's AI accounts (1.0.7, docs/design/multi-pc.md "Limits of a paired PC").
//
// Orca does not give another PC's limits (`orca account list` refuses `--environment`), so the PC sends them: a job
// that `add-pc` installs there reads its own `orca account list --json` every 5 minutes, keeps only percentages,
// window lengths, reset times and the reading time per provider, and sends that over SSH with a key that can do
// nothing else. On the hub that key's forced command writes one file, `<dir>/<pc id>.json` (at most 4097 bytes),
// for that PC only. This file reads those files.
//
// The PC's clock is not trusted either. A report says when the PC sent it (`sent`) and when Orca read each provider
// (`at`), both on the PC's clock; the hub keeps only their difference, the reading's age when it was sent, and counts
// on from when the report arrived (the file's time, the hub's clock). A clock that is hours off still shows its limit,
// and goes to "한도 ?" 30 minutes after its job stops, like any other; one that is more than a day off (MAX_SKEW_MS)
// shows nothing. Reset times are left as they are: Orca has them from the provider, an instant in true time, not a
// time on the PC's clock (checked 2026-12 against a real Orca: whole minutes for claude, whole seconds for codex, the
// same instant across reads made minutes apart, while the reading time has milliseconds). The hub's own clock, which
// decides whether a window has reset, is assumed right.
//
// What arrives is untrusted: a file that is too big, not JSON, or has anything unexpected in it shows nothing,
// never an error. Bounded: 8 providers, 6 windows each, numbers in range. A model's own window is never taken (the
// hub cannot know which model a paired PC's bot runs), so a paired PC's bot shows its account's session, weekly
// or monthly windows only.

import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { providerOf, type Usage, type UsageWindow } from './usage.ts'

/** The most a report may be (the forced command keeps one byte more, so a longer one is seen and refused). */
export const MAX_REPORT_BYTES = 4096
const MAX_PROVIDERS = 8
const MAX_WINDOWS = 6
const KINDS = new Set(['session', 'weekly', 'monthly'])
const PROVIDER = /^[a-z][a-z0-9-]{0,23}$/
/** How far a paired PC's clock may be off the hub's (`sent` against the report's arrival). */
export const MAX_SKEW_MS = 24 * 3600_000
/** `pc-<hex8>`, the PC's id on the hub (pcs.ts pcId): the file name. */
export const REPORT_ID = /^pc-[0-9a-f]{8}$/

type Window = Omit<UsageWindow, 'applies'>
/** One PC's report: per provider, when Orca read it and its windows. */
export type PcReport = Map<string, { at: number; windows: Window[] }>

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
/** Times in ms since 1970, from 2020 to 2100. */
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1.5e12 && v < 4.2e12

function windowOf(w: any): Window | null {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return null
  if (!KINDS.has(w.kind) || !int(w.left, 0, 100) || !int(w.minutes, 0, 527_040)) return null
  if (w.resetsAt !== null && w.resetsAt !== undefined && !time(w.resetsAt)) return null
  return { kind: w.kind, left: w.left, minutes: w.minutes, resetsAt: w.resetsAt ?? null }
}

/**
 * The report in a file's text, on the hub's clock: `received` is when it arrived (the file's time). Undefined when
 * anything about it is wrong (then nothing is shown for that PC).
 */
export function parseReport(text: string, received = Date.now()): PcReport | undefined {
  if (Buffer.byteLength(text) > MAX_REPORT_BYTES) return undefined
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!json || typeof json !== 'object' || json.v !== 1 || !json.limits || typeof json.limits !== 'object' || Array.isArray(json.limits)) return undefined
  if (!time(json.sent) || !Number.isFinite(received) || Math.abs(received - json.sent) > MAX_SKEW_MS) return undefined
  const entries = Object.entries<any>(json.limits)
  if (entries.length > MAX_PROVIDERS) return undefined
  const out: PcReport = new Map()
  for (const [provider, r] of entries) {
    if (!PROVIDER.test(provider) || !r || typeof r !== 'object' || !time(r.at) || !Array.isArray(r.windows) || r.windows.length > MAX_WINDOWS) return undefined
    const windows = r.windows.map(windowOf)
    if (windows.some((w: Window | null) => !w)) return undefined
    // Read before it was sent: its age then, on the PC's own clock, counted on from the arrival.
    const at = received - Math.max(0, json.sent - r.at)
    out.set(provider, { at, windows })
  }
  return out
}

/** The windows of one agent's account on that PC, every one applying (no model's own window is in a report). */
export function usageOf(report: PcReport | undefined, agent: string | undefined): Usage | undefined {
  const hit = agent ? report?.get(providerOf(agent)) : undefined
  if (!hit?.windows.length) return undefined
  return { at: hit.at, windows: hit.windows.map((w) => ({ ...w, applies: true })) }
}

/** The reports in one folder, read again only when a file changed (checked at most every few seconds). */
export class PcLimits {
  private dir: string
  private seen = new Map<string, { checked: number; stamp: string; report?: PcReport }>()
  private checkMs: number

  constructor(dir: string, checkMs = 5000) {
    this.dir = dir
    this.checkMs = checkMs
  }

  read(id: string, now = Date.now()): PcReport | undefined {
    if (!REPORT_ID.test(id)) return undefined
    const was = this.seen.get(id)
    if (was && now - was.checked < this.checkMs) return was.report
    const file = join(this.dir, `${id}.json`)
    let stamp = ''
    let report: PcReport | undefined
    try {
      // Parsed again unless both of what parseReport reads are the same: the bytes and the file's time. Size and time
      // alone are not enough: file times step in milliseconds to whole seconds, and two reports may be the same size.
      // Every new report differs in its bytes (`sent`), so a newer one is never taken for the one already read.
      if (statSync(file).isFile()) {
        const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
        try {
          const st = fstatSync(fd)
          if (st.isFile() && st.size <= MAX_REPORT_BYTES) {
            const buf = Buffer.alloc(MAX_REPORT_BYTES + 1)
            let n = 0
            for (let k; n < buf.length && (k = readSync(fd, buf, n, buf.length - n, null)) > 0; ) n += k
            stamp = `${st.mtimeMs}:${buf.toString('latin1', 0, n)}`
            report = was?.stamp === stamp ? was.report : parseReport(buf.toString('utf8', 0, n), st.mtimeMs)
          }
        } finally {
          closeSync(fd)
        }
      }
    } catch {
      // No report from that PC (it has not run the new add-pc, or it was removed).
    }
    this.seen.set(id, { checked: now, stamp, report })
    return report
  }
}
