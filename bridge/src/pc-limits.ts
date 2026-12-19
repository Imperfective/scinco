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
//
// The owner's switch (the phone's settings, "한도 보내기"): `<dir>/<pc id>.off` while a PC's limits are switched off.
// Then the hub keeps no report of that PC (one that arrives is deleted, here and every half minute) and shows none.
// The forced command of a job from add-pc 1.0.8 sees the same file: it keeps nothing, touches the file (so the hub
// knows the PC heard it) and answers "off", and that job then only asks, sending nothing, until the file is gone. A
// 1.0.7 job cannot hear it and keeps sending; what it sends is dropped, and the hub says so. `<pc id>.on` marks a PC
// whose switch was turned on again: it keeps its switch until its next report (and after), though the hub has no
// report of it then. Times taken from files are whole milliseconds (ext4 keeps nanoseconds; a time set through
// utimes may come back as ...283.999).

import { closeSync, constants, fstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HttpError } from './types.ts'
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

/** One PC's switch for its limits, as the phone shows it (GET /pcs/limits). */
export interface LimitSwitch {
  id: string
  /** The hub takes and shows this PC's limits. */
  on: boolean
  /**
   * Switched off: what the hub has seen of that PC since. `stopped`: its job asked (at `at`), was told, and sends
   * nothing. `sends`: a report still arrived (last at `at`), from a job older than 1.0.8; the hub dropped it. Absent:
   * nothing yet (its next round is up to 5 minutes away, or the PC is off).
   */
  pc?: 'stopped' | 'sends'
  at?: number
  /** Off: since when (the owner's tap, on the hub's clock). */
  since?: number
}

/** A report that arrives this long after the switch was turned off comes from a job that cannot hear it. */
const LATE_MS = 10_000
/**
 * "Still sends" holds this long after the last report that arrived anyway: three rounds of the job (5 minutes each),
 * so one round lost (a slow link, a PC asleep for a moment) does not flip it, and a PC that is turned off for good
 * stops being said to send a quarter of an hour later. It is said again at the next report.
 */
export const SENDS_FOR_MS = 15 * 60_000
/**
 * After a start, how long a PC switched off before it is not called quiet (no `since`): one round of its job and a
 * minute. What the hub heard of it before (a report that came anyway) was in memory only, gone with the restart.
 */
export const HEAR_MS = 6 * 60_000
/** A file time in whole milliseconds. */
const ms = (t: number) => Math.round(t)
/** The most the bridge's own `.off` ever is (`{"v":1,"at":<13 digits>}` and a newline). */
const OFF_BYTES = 256

/** The reports in one folder, read again only when a file changed (checked at most every few seconds). */
export class PcLimits {
  private dir: string
  private seen = new Map<string, { checked: number; stamp: string; report?: PcReport }>()
  private checkMs: number
  /** Switched off, and a report arrived anyway: when, by the file's time. Kept while the switch stays off. */
  private dropped = new Map<string, number>()
  /** When this bridge started reading, and the PCs it switched itself since (it has watched those since their off). */
  private started = Date.now()
  private watched = new Set<string>()

  constructor(dir: string, checkMs = 5000) {
    this.dir = dir
    this.checkMs = checkMs
  }

  private file = (id: string, ext: 'json' | 'off' | 'on') => join(this.dir, `${id}.${ext}`)

  /**
   * When the switch was turned off (the time written in the file, else its own), or undefined while it is on. Anything
   * there by that name is off, as the forced command's `[ -e ]` has it; only a small plain file is read (a directory or a
   * FIFO someone made on the hub is off since its time, and never blocks).
   */
  private offSince(id: string): { at: number; touched: number; plain: boolean } | undefined {
    let st
    try {
      st = statSync(this.file(id, 'off'))
    } catch {
      return undefined
    }
    const touched = ms(st.mtimeMs)
    let at = touched
    const plain = st.isFile()
    if (plain && st.size <= OFF_BYTES) {
      try {
        const fd = openSync(this.file(id, 'off'), constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
        try {
          const buf = Buffer.alloc(OFF_BYTES + 1)
          const n = fstatSync(fd).isFile() ? readSync(fd, buf, 0, buf.length, 0) : 0
          const v = JSON.parse(buf.toString('utf8', 0, n)).at
          if (time(v)) at = ms(v)
        } finally {
          closeSync(fd)
        }
      } catch {}
    }
    return { at, touched, plain }
  }

  /** Switched off: a report that is there goes (one arriving late is remembered: its PC still sends). */
  private drop(id: string, since: number): void {
    try {
      const t = ms(statSync(this.file(id, 'json')).mtimeMs)
      rmSync(this.file(id, 'json'), { force: true })
      if (t > since + LATE_MS) this.dropped.set(id, Math.max(t, this.dropped.get(id) ?? 0))
    } catch {}
  }

  /**
   * The PCs whose limits the hub has: a report, the owner's switch turned off, or turned on again (then its PC keeps its
   * switch while no report is there yet). A PC that never sent and was never switched has none.
   */
  switches(now = Date.now()): LimitSwitch[] {
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {}
    const ids = [...new Set(names.flatMap((n) => /^(pc-[0-9a-f]{8})\.(?:json|off|on)$/.exec(n)?.[1] ?? []))].sort()
    return ids.map((id) => this.switchOf(id, now))
  }

  /** Whether this PC has a switch (switches() lists it). */
  has(id: string): boolean {
    return REPORT_ID.test(id) && (['json', 'off', 'on'] as const).some((ext) => {
      try {
        statSync(this.file(id, ext))
        return true
      } catch {
        return false
      }
    })
  }

  switchOf(id: string, now = Date.now()): LimitSwitch {
    const off = this.offSince(id)
    if (!off) return { id, on: true }
    this.drop(id, off.at)
    const late = this.dropped.get(id) ?? 0
    // Switched off before this start: nothing heard of it yet is no news until it could have been heard.
    const fresh = off.at < this.started && !this.watched.has(id) && now - this.started < HEAR_MS
    const base: LimitSwitch = { id, on: false, ...(fresh ? {} : { since: off.at }) }
    // A job that heard it touches the file each time it asks: a touch after the last report that came anyway means
    // the PC now runs a job that hears it (its add-pc was run again), whatever it ran before. (The bridge's own write
    // is not a touch: a second later at least, also where file times are whole seconds.)
    if (late > off.touched) return now - late <= SENDS_FOR_MS ? { ...base, pc: 'sends', at: late } : base
    return off.touched > off.at + 1000 ? { ...base, pc: 'stopped', at: off.touched } : base
  }

  /**
   * Turns a PC's limits off (its report goes at once) or on again (the next report, at most one round of its job
   * later, shows). Kept in the folder, so a restart or an update of the bridge keeps it.
   */
  set(id: string, on: boolean, now = Date.now()): LimitSwitch {
    if (!REPORT_ID.test(id)) throw new Error('not a PC id')
    now = ms(now)
    // A PC that never sent and was never switched gets no switch by being turned on (it is on already).
    if (on && !this.has(id)) return { id, on: true }
    this.seen.delete(id)
    this.dropped.delete(id)
    this.watched.add(id)
    const was = this.offSince(id)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    if (on) {
      // Something else by that name (made by hand on the hub): left as it is, and said; the PC stays off.
      if (was && !was.plain) throw new HttpError(409, '켤 수 없어요. 이 서버에서 그 PC 의 끄기 표시가 파일이 아니에요')
      writeFileSync(this.file(id, 'on'), JSON.stringify({ v: 1, at: now }) + '\n', { mode: 0o600 })
      rmSync(this.file(id, 'off'), { force: true })
    } else {
      if (!was || was.plain) writeFileSync(this.file(id, 'off'), JSON.stringify({ v: 1, at: now }) + '\n', { mode: 0o600 })
      rmSync(this.file(id, 'json'), { force: true })
      rmSync(this.file(id, 'on'), { force: true })
    }
    return this.switchOf(id, now)
  }

  /** A PC taken off the list: its switch goes (a PC added again starts with its limits on, and without a switch). */
  forget(id: string): void {
    if (!REPORT_ID.test(id)) return
    this.seen.delete(id)
    this.dropped.delete(id)
    this.watched.delete(id)
    for (const ext of ['off', 'on'] as const) {
      try {
        rmSync(this.file(id, ext), { force: true })
      } catch {}
    }
  }

  /** Every half minute (main.ts): reports of PCs switched off do not stay on the hub. */
  sweep(): void {
    for (const s of this.switches()) if (!s.on) this.seen.delete(s.id)
  }

  read(id: string, now = Date.now()): PcReport | undefined {
    if (!REPORT_ID.test(id)) return undefined
    const was = this.seen.get(id)
    if (was && now - was.checked < this.checkMs) return was.report
    const off = this.offSince(id)
    if (off) {
      this.drop(id, off.at)
      this.seen.set(id, { checked: now, stamp: '' })
      return undefined
    }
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
            report = was?.stamp === stamp ? was.report : parseReport(buf.toString('utf8', 0, n), ms(st.mtimeMs))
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
