// "작업 현황 정리" (0.7.3): a short status of one bot and every session it runs, built in the
// bridge from what it already knows (the bot's turn, its workers' states), so it is instant and
// costs the bot nothing. At most 6 short lines (BRIDGE_LANG), the ones that need the owner first.

import { T } from './lang.ts'
import type { SessionInfo } from './types.ts'

export const STATUS_LINES = 6

const line = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t)
const names = (list: SessionInfo[], n = 3) => {
  const shown = list.slice(0, n).map((s) => cut(line(s.name), 14)).join(', ')
  return list.length > n ? T(`${shown} 외 ${list.length - n}`, `${shown} +${list.length - n}`) : shown
}

export interface BotStatus {
  /** The lines the glasses show (≤ STATUS_LINES, each short). */
  lines: string[]
  counts: { answer: number; working: number; done: number }
  /** When it was built (ms). */
  at: number
}

/**
 * The status of `bot` from its session rows (bridge TurnManager.sessions(): the bot's own row is
 * `main`; the button test is skipped). Waiting on the owner comes first, then working, then done.
 */
export function botStatus(bot: string, rows: SessionInfo[], max = STATUS_LINES, now = Date.now()): BotStatus {
  const main = rows.find((s) => s.main)
  const workers = rows.filter((s) => !s.main && !s.test)
  const answer = workers.filter((s) => s.state === 'answer')
  const working = workers.filter((s) => s.state === 'working')
  // Finished today (not the ones behind "지난 세션" for hours): what the owner may not have read.
  const done = workers.filter((s) => s.state === 'done')
  const recent = done.filter((s) => !s.old && now - (s.updatedAt ?? 0) < 12 * 3600_000)
  const out: string[] = []
  // A group (sessions no bot started) has no conversation of its own: no line for it.
  if (main) {
    out.push(main.state === 'answer' ? `● ${bot}: ${T('답변 기다림', 'needs answer')} — ${cut(line(main.summary), 24)}`
      : main.state === 'working' ? `○ ${bot}: ${T('작업 중', 'working')} — ${cut(line(main.summary), 24)}`
      : `■ ${bot}: ${T('쉬는 중', 'idle')}`)
  }
  if (!workers.length) {
    out.push(main ? T('세션 없음 · 시킬 일을 말하면 세션을 띄워요', 'No sessions · say a task to start one') : T('세션 없음', 'No sessions'))
    return { lines: out, counts: { answer: 0, working: 0, done: 0 }, at: now }
  }
  // Each session that waits on the owner gets its own line (with what it asks), up to two.
  const room = max - out.length - (working.length ? 1 : 0) - (done.length ? 1 : 0)
  const asks = answer.slice(0, Math.max(1, Math.min(2, room)))
  for (const s of asks) out.push(`● ${cut(line(s.name), 12)}: ${cut(line(s.summary) || T('답변 기다림', 'needs answer'), 22)}`)
  if (answer.length > asks.length) out.push(T(`● 답변 기다림 ${answer.length - asks.length}개 더`, `● ${answer.length - asks.length} more need an answer`))
  if (working.length) out.push(`○ ${T('작업 중', 'Working')} ${working.length}: ${names(working)}`)
  if (done.length) out.push(recent.length ? `■ ${T('완료', 'Done')} ${done.length} (${T('최근', 'latest')}: ${names(sortNew(recent), 2)})` : `■ ${T('완료', 'Done')} ${done.length}`)
  return { lines: out.slice(0, max), counts: { answer: answer.length, working: working.length, done: done.length }, at: now }
}

function sortNew(list: SessionInfo[]): SessionInfo[] {
  return [...list].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
}
