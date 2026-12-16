// Text model for the 576x288 G2 display: firmware-font measurement, wrapping, chat lines, paging.
// screens.ts builds the pages from it; no SDK, no DOM here.
//
// Every line is measured in pixels with @evenrealities/pretext, which carries the firmware font's
// metrics (Latin ~11px, Hangul 18px, box drawing 20px, 27px per line). Lines are wrapped here, so
// the firmware never wraps on its own: a firmware wrap adds lines we did not count and the bottom
// of the container gets clipped (that was the "cut off" text with the old 64-column guess).

import { getAdvW, getTextWidth } from '@evenrealities/pretext'
import { t as tr } from './i18n.ts'

/** Left/right margin of every container (px). */
export const MARGIN = 8
/** Usable text width: container width minus a few px of safety for firmware rounding. */
export const TEXT_W = 576 - 2 * MARGIN - 4
export const LINE_H = 27
/** Chat lines per page on the normal screen (8 x 27 = 216 px of the 252 px body). */
export const BODY_LINES = 8
/** Firmware limit for a container's content on create/rebuild. */
export const MAX_CHARS = 990
/** The owner's own message is drawn as a right-aligned bubble at most this wide. */
const BUBBLE_W = 430
/** Marks a transcript line as meta (tool call, approval result) rather than reply text. */
export const META = '\u0001'

export interface Approval {
  id: string
  summary: string
  command?: string
  choices: string[]
  /** Labels of a bot question ("확인 필요:" or inferred): numbered buttons on the glasses. */
  options?: string[]
  /** Index into `options` of the agent's recommended option. */
  recommended?: number
  /** Inferred from a free-form reply (not a "확인 필요:" block). */
  soft?: boolean
  /** The button test: shown as its own card, not on the Glass row. */
  test?: boolean
}

export interface SummaryView {
  turnId: string
  status: string
  prompt?: string
  /** Full reply text (bridge >= 0.2.1). Older bridges only send `lines`. */
  text?: string
  changedFiles?: string[]
  tests?: { passed: number; failed: number } | null
  lines: string[]
}

export const px = (s: string): number => getTextWidth(s)

const FALLBACK: Record<string, string> = { '▸': '›', '❯': '›', '➜': '→', '⋯': '…', '↳': '→', '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x', '—': '-', '–': '-' }

/** Normalizes text to glyphs the firmware font has: tabs become spaces, unknown glyphs a fallback. */
export function clean(text: string): string {
  let out = ''
  for (const ch of text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ')) {
    if (ch === '\n' || ch === META || ch === ' ') out += ch
    else if (FALLBACK[ch]) out += FALLBACK[ch]
    else if (getAdvW(ch.codePointAt(0)!) > 0) out += ch
    else if (/[​-‏️]/.test(ch)) continue
    else out += '?'
  }
  return out
}

/**
 * Word-wraps to `maxPx` measured pixels; hard-breaks tokens wider than a line. Leading whitespace
 * of a paragraph is kept (code indentation); wrapped lines start with `cont`.
 */
export function wrap(text: string, maxPx = TEXT_W, cont = ''): string[] {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    let fresh = true // line holds no content yet (only a prefix or indentation)
    const push = () => {
      out.push(line.trimEnd())
      line = cont
      fresh = true
    }
    for (let tok of para.match(/\s+|\S+/g) ?? []) {
      const space = /^\s/.test(tok)
      if (px(line + tok) <= maxPx) {
        line += tok
        if (!space) fresh = false
        continue
      }
      if (space) {
        if (!fresh) push()
        continue
      }
      if (!fresh) push()
      while (px(line + tok) > maxPx) {
        let cut = ''
        for (const ch of tok) {
          if (px(line + cut + ch) > maxPx) break
          cut += ch
        }
        if (!cut) cut = [...tok][0]
        line += cut
        tok = tok.slice(cut.length)
        push()
        if (!tok) break
      }
      line += tok
      if (tok) fresh = false
    }
    out.push(line.trimEnd())
  }
  return out
}

/** One line, cut with "…" to fit `maxPx`. */
export function fit(s: string, maxPx = TEXT_W): string {
  if (px(s) <= maxPx) return s
  const chars = [...s]
  let lo = 0
  let hi = chars.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (px(chars.slice(0, mid).join('') + '…') <= maxPx) lo = mid
    else hi = mid - 1
  }
  return chars.slice(0, lo).join('').trimEnd() + '…'
}

/** Pads `s` with spaces up to `target` px (space = 5 px in the firmware font). */
function padTo(s: string, target: number): string {
  while (px(s + ' ') <= target) s += ' '
  return s
}

/** `left`, spaces, `right` on one line of `width` px; `left` is cut when both do not fit. */
export function spread(left: string, right: string, width = TEXT_W): string {
  if (!right) return fit(left, width)
  const l = fit(left, width - px(right) - 12)
  return padTo(l, width - px(right)) + right
}

const rightAlign = (s: string): string => padTo('', TEXT_W - 6 - px(s)) + s

/** Markdown-lite prose: drops emphasis marks and heading hashes, turns list dashes into bullets. */
function prose(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^(\s*)[-*+]\s+/, '$1• ')
    .replace(/^\s*>\s?/, '')
    .replace(/\*\*|__|`/g, '')
}

/** The agent's reply as screen lines: prose wrapped, code blocks framed with │, meta lines dim. */
export function replyLines(text: string, label = 'Glass › ', width = TEXT_W): string[] {
  const out: string[] = []
  let code = false
  let first = true
  for (const src of text.replace(/\r\n?/g, '\n').split('\n')) {
    const fence = /^\s*```\s*(\S*)/.exec(src)
    if (fence) {
      code = !code
      out.push(code ? clean(`┌─ ${fence[1] || 'code'}`) : '└─')
      continue
    }
    const raw = clean(src)
    if (code) {
      out.push(...wrap('│ ' + raw, width, '│   '))
      continue
    }
    if (raw.startsWith(META)) {
      out.push(fit('  · ' + raw.slice(1).trim(), width))
      continue
    }
    const p = prose(raw)
    if (!p.trim()) {
      if (out.length && out.at(-1) !== '') out.push('')
      continue
    }
    out.push(...wrap(first ? label + p : p, width))
    first = false
  }
  if (code) out.push('└─')
  while (out.length && out.at(-1) === '') out.pop()
  return out
}

/** The owner's message: a right-aligned bubble with a "나 ›" label. */
export function promptLines(prompt: string): string[] {
  const t = clean(prompt).replace(/\s+/g, ' ').trim()
  if (/^\(.*\)$/.test(t)) return [fit('· ' + t.slice(1, -1))] // e.g. "(Glass 알림)"
  const lines = wrap(tr('나 › ') + t, BUBBLE_W)
  return lines.map(rightAlign)
}

export function chatLines(prompt: string | undefined, reply: string, footer: string[] = []): string[] {
  const me = prompt ? promptLines(prompt) : []
  const glass = replyLines(reply)
  return [...me, ...(me.length && glass.length ? [''] : []), ...glass, ...footer]
}

export interface Window {
  shown: string[]
  page: number
  pages: number
  offset: number
}

/** Pages of `size` lines. `fromBottom`: offset 0 is the newest page (the tail). */
export function window(lines: string[], offset: number, fromBottom: boolean, size = BODY_LINES): Window {
  const pages = Math.max(1, Math.ceil(lines.length / size))
  const off = Math.min(Math.max(0, offset), pages - 1)
  if (fromBottom) {
    const start = Math.max(0, lines.length - (off + 1) * size)
    return { shown: lines.slice(start, start + size), page: pages - off, pages, offset: off }
  }
  return { shown: lines.slice(off * size, off * size + size), page: off + 1, pages, offset: off }
}

