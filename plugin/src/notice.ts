// "작업 현황" as a pinned notice on the phone page: the bridge's status lines (GET /bots/status, 0.7.3; waiting on the
// owner first) in a bar under the top bar, folded to one line or open as a list, or closed and brought back like a
// messenger's notice. Per bot (its chat key), whether it is open, folded or closed is kept in the app's storage.
// No DOM, no network here: phone.ts draws it and reads the bridge.

import { t as tr } from './i18n.ts'
import type { BotStatus } from './screens.ts'

export type NoticeMode = 'open' | 'folded' | 'closed'
/** A bot the owner never set: the notice is there, folded to one line. */
export const DEFAULT_MODE: NoticeMode = 'folded'
/** A refresh asked for again within this time reads nothing new (the bridge builds it from the same rows). */
export const FRESH_MS = 3000

export type LineState = 'answer' | 'working' | 'done' | ''
export interface NoticeLine { state: LineState; text: string }

const MARK: Record<string, LineState> = { '●': 'answer', '○': 'working', '■': 'done' }

/** "● 결제 모듈: 재시도는 몇 번?" → answer, "결제 모듈: 재시도는 몇 번?". A line without a mark has no state. */
export function parseLine(raw: string): NoticeLine {
  const s = raw.trim()
  const state = MARK[s[0]] ?? ''
  return { state, text: state ? s.slice(1).trim() : s }
}

/** The folded bar's one line: the counts when anything waits or works, else the first line. */
export function summaryOf(lines: NoticeLine[], counts?: BotStatus['counts']): string {
  const parts = [counts?.answer ? tr('답변 필요 {0}', counts.answer) : '', counts?.working ? tr('작업 중 {0}', counts.working) : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : lines[0]?.text ?? ''
}

export interface NoticeData {
  /** The last lines read (null: none yet). A failed refresh keeps them. */
  lines: NoticeLine[] | null
  counts?: BotStatus['counts']
  /** When the bridge built them. */
  at?: number
  loading: boolean
  /** Why the last read failed (the lines, if any, are older). */
  failed?: string
  /** When a read last started (for FRESH_MS). */
  asked?: number
}

export interface NoticeStore {
  load(key: string): Promise<string>
  save(key: string, value: string): Promise<void>
}

const storeKey = (bot: string) => `notice_${bot}`
const isMode = (v: string): v is NoticeMode => v === 'open' || v === 'folded' || v === 'closed'

/** Every bot's notice: how it is shown (kept) and what it says (this run only). */
export class Notices {
  private modes = new Map<string, NoticeMode>()
  private reading = new Map<string, Promise<NoticeMode>>()
  private data = new Map<string, NoticeData>()
  private store: NoticeStore

  constructor(store: NoticeStore) {
    this.store = store
  }

  /** How the bot's notice is shown; undefined until it was read from storage (then it is not shown yet). */
  mode(bot: string): NoticeMode | undefined {
    return this.modes.get(bot)
  }

  /** Reads the bot's mode from storage once (DEFAULT_MODE when never set). */
  read(bot: string): Promise<NoticeMode> {
    const known = this.modes.get(bot)
    if (known) return Promise.resolve(known)
    let r = this.reading.get(bot)
    if (!r) {
      r = this.store.load(storeKey(bot)).catch(() => '').then((v) => {
        // Set meanwhile by the owner: that wins.
        const m = this.modes.get(bot) ?? (isMode(v) ? v : DEFAULT_MODE)
        this.modes.set(bot, m)
        this.reading.delete(bot)
        return m
      })
      this.reading.set(bot, r)
    }
    return r
  }

  set(bot: string, mode: NoticeMode): void {
    this.modes.set(bot, mode)
    void this.store.save(storeKey(bot), mode).catch(() => {})
  }

  /** Tapping the bar: open ↔ folded. Returns the new mode. */
  toggle(bot: string): NoticeMode {
    const m: NoticeMode = this.modes.get(bot) === 'open' ? 'folded' : 'open'
    this.set(bot, m)
    return m
  }

  get(bot: string): NoticeData {
    let d = this.data.get(bot)
    if (!d) this.data.set(bot, (d = { lines: null, loading: false }))
    return d
  }

  /** A read should start: nothing is on its way and the last one is not a moment old (`force`: the owner asked). */
  due(bot: string, now = Date.now(), force = false): boolean {
    const d = this.get(bot)
    if (d.loading) return false
    return force || d.asked === undefined || now - d.asked >= FRESH_MS
  }

  begin(bot: string, now = Date.now()): void {
    Object.assign(this.get(bot), { loading: true, asked: now })
  }

  /** What the bridge said, in its order (waiting on the owner first). */
  done(bot: string, s: BotStatus): void {
    Object.assign(this.get(bot), { lines: s.lines.map(parseLine), counts: s.counts, at: s.at, loading: false, failed: undefined })
  }

  /** The read failed: the last lines stay, marked as older. */
  fail(bot: string, why: string): void {
    Object.assign(this.get(bot), { loading: false, failed: why })
  }
}

export interface SessionRef { id: string; name: string; state: string; main?: boolean; test?: boolean }

// The bridge cuts names this way in its lines (bridge/src/status.ts): only an exact match is taken.
const clean = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t)

/**
 * The session a status line is about, when the line names exactly one: "● <session>: …" for one that waits on the
 * owner, "<bot>: …" for the bot's own conversation ('main'), "○ 작업 중 1: <session>" for the only working one.
 * Anything else (several names, "완료 3", a name two sessions share) is not guessed: null.
 */
export function sessionFor(line: NoticeLine, bot: string, sessions: SessionRef[]): string | null {
  const workers = sessions.filter((s) => !s.main && !s.test)
  const one = (list: SessionRef[]) => (list.length === 1 ? list[0].id : null)
  const head = /^(.+?): /.exec(line.text)?.[1]
  if (!head) return null
  if (line.state === 'answer') {
    const hit = one(workers.filter((s) => s.state === 'answer' && cut(clean(s.name), 12) === head))
    if (hit) return hit
  }
  if (head === bot && !workers.some((s) => cut(clean(s.name), 12) === head)) return 'main'
  if (line.state === 'working') {
    const working = workers.filter((s) => s.state === 'working')
    const name = /\s1$/.test(head) ? line.text.slice(head.length + 2) : ''
    if (working.length === 1 && name && cut(clean(working[0].name), 14) === name) return working[0].id
  }
  return null
}
