// Compress a finished turn into what fits on the G2's 576x288 mono screen.
// Measured in the EvenHub simulator: ~64 Latin columns (Hangul counts 2) and 8 body lines under
// the plugin's status line, so the summary is a fixed shape: status, headline, files, tests, diff.

import { T } from './lang.ts'
import type { BridgeEvent, TestCounts, TurnFacts } from './types.ts'

export const SCREEN_COLS = 64
export const SCREEN_LINES = 8
export const MAX_DIFF_LINES = 5
/** Cap for the full reply sent to the glasses (which page it with measured wrapping). */
export const MAX_TEXT = 8000

export interface TurnSummary {
  turnId: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  prompt: string
  headline: string
  changedFiles: string[]
  tests: TestCounts | null
  diff: string[]
  /** The whole reply (up to MAX_TEXT chars); plugin >= 0.2.1 wraps and pages it itself. */
  text: string
  /** Short legacy rendering for older plugins: each line at most SCREEN_COLS display columns. */
  lines: string[]
}

/** Display width: CJK/fullwidth glyphs take two columns on the G2 font. */
export function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1
  return w
}

export function clip(s: string, cols = SCREEN_COLS): string {
  if (displayWidth(s) <= cols) return s
  let out = ''
  for (const ch of s) {
    if (displayWidth(out + ch) > cols - 1) break
    out += ch
  }
  return out + '…'
}

/** Parse "12 passed, 1 failed" style lines from pytest / node --test / jest / vitest output. */
export function parseTestCounts(text: string): TestCounts | null {
  // "12 passed" (pytest, jest, vitest) or "# pass 12" (node --test TAP).
  const passed = /(\d+)\s+(?:passed|passing)\b/i.exec(text) ?? /^#?\s*pass\s+(\d+)/im.exec(text)
  const failed = /(\d+)\s+(?:failed|failing)\b/i.exec(text) ?? /^#?\s*fail\s+(\d+)/im.exec(text)
  if (!passed && !failed) return null
  return { passed: passed ? Number(passed[1]) : 0, failed: failed ? Number(failed[1]) : 0 }
}

const FILE_TOOLS = /^(write_file|patch|edit|write|apply_patch|str_replace|create_file|Edit|Write|MultiEdit)$/

function factsFromEvents(events: BridgeEvent[]): TurnFacts {
  const files = new Set<string>()
  let tests: TestCounts | null = null
  for (const ev of events) {
    if (ev.type !== 'tool') continue
    const detail = ev.detail ?? ''
    if (FILE_TOOLS.test(ev.name)) {
      const m = /([\w./-]+\.[a-z0-9]{1,6})\b/i.exec(detail)
      if (m) files.add(m[1])
    }
    tests = parseTestCounts(detail) ?? tests
  }
  return { changedFiles: [...files], tests: tests ?? undefined }
}

/** The reply flattened to at most `maxLines` screen lines, cut at a sentence end when possible. */
function headlineLines(text: string, maxLines = 2): string[] {
  const flat = text.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()
  const lines: string[] = []
  let rest = flat
  while (rest && lines.length < maxLines) {
    let line = ''
    for (const ch of rest) {
      if (displayWidth(line + ch) > SCREEN_COLS) break
      line += ch
    }
    if (line.length < rest.length) {
      const sentenceEnd = Math.max(line.lastIndexOf('. '), line.lastIndexOf('다.'), line.lastIndexOf('? '))
      const space = line.lastIndexOf(' ')
      const cut = lines.length === maxLines - 1 ? line.length : sentenceEnd > 0 ? sentenceEnd + 2 : space > 0 ? space + 1 : line.length
      line = line.slice(0, cut)
    }
    lines.push(line.trim())
    rest = rest.slice(line.length).trim()
  }
  if (rest && lines.length) lines[lines.length - 1] = clip(lines[lines.length - 1] + ' ' + rest)
  return lines.filter(Boolean)
}

export function summarize(turnId: string, prompt: string, events: BridgeEvent[]): TurnSummary {
  const done = events.findLast((e) => e.type === 'done')
  const status = done && done.type === 'done' ? done.status : 'running'
  const text = done && done.type === 'done' && done.text
    ? done.text
    : events.filter((e) => e.type === 'delta').map((e) => (e.type === 'delta' ? e.text : '')).join('')
  const inferred = factsFromEvents(events)
  const given = (done && done.type === 'done' && done.facts) || {}
  const changedFiles = given.changedFiles ?? inferred.changedFiles ?? []
  const tests = given.tests ?? inferred.tests ?? parseTestCounts(text) ?? null
  const diff = (given.diff ?? []).slice(0, MAX_DIFF_LINES)
  const head = headlineLines(text)
  const headline = head.join(' ') || (status === 'running' ? T('진행 중…', 'Working…') : T('(응답 없음)', '(no reply)'))

  const mark = { running: '…', completed: 'OK', failed: 'FAIL', cancelled: 'STOP' }[status]
  const lines: string[] = [clip(`[${mark}] ${prompt}`)]
  lines.push(...(head.length ? head : [headline]))
  if (changedFiles.length) {
    lines.push(clip(`files ${changedFiles.length}: ${changedFiles.map((f) => f.split('/').pop()).join(', ')}`))
  }
  if (tests) lines.push(`tests ${tests.passed} pass / ${tests.failed} fail`)
  for (const d of diff) if (lines.length < SCREEN_LINES) lines.push(clip(d))
  const full = text.trim().length > MAX_TEXT ? text.trim().slice(0, MAX_TEXT) + '\n…' : text.trim()
  return { turnId, status, prompt, headline, text: full, changedFiles, tests, diff, lines }
}
