// Draws one page of the glasses app (the boxes of plugin/src/screens.ts) as SVG, 576x288: every letter sits where the G2's
// firmware font puts it (the app's own measuring, @evenrealities/pretext), and the symbols are shapes. The same code runs
// on the phone page ("안경", live) and on the homepage (website/site/tools/live: in the browser and at build time).
import { PADDING, type Box } from './screens.ts'
import { getTextWidth } from '@evenrealities/pretext'

const LINE = 27
const ALPHA = [0, 0.4, 0.62, 0.8, 1] // text brightness 0-4
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const n = (v: number) => String(Math.round(v * 10) / 10)
const BARS = '▁▂▃▄▅▆▇█'

/** A symbol as a path in its cell (x: left edge, w: advance, y: top of the line), or null for a letter. */
function shape(ch: string, x: number, w: number, y: number): string | null {
  const c = x + w / 2, m = y + 14
  const circle = (r: number) => `M${n(c - r)} ${m}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
  switch (ch) {
    case '▶': return `M${n(x + 2)} ${m - 9}L${n(x + w - 2)} ${m}L${n(x + 2)} ${m + 9}z`
    case '◁': return `M${n(x + w - 3)} ${m - 8}L${n(x + 3)} ${m}L${n(x + w - 3)} ${m + 8}zM${n(x + w - 4.6)} ${n(m - 5.4)}L${n(x + 6)} ${m}L${n(x + w - 4.6)} ${n(m + 5.4)}z`
    case '◀': return `M${n(x + w - 2)} ${m - 9}L${n(x + 2)} ${m}L${n(x + w - 2)} ${m + 9}z`
    case '▲': return `M${n(x + 1)} ${m + 8}L${n(c)} ${m - 8}L${n(x + w - 1)} ${m + 8}z`
    case '▼': return `M${n(x + 1)} ${m - 8}L${n(c)} ${m + 8}L${n(x + w - 1)} ${m - 8}z`
    case '●': return circle(9)
    case '○': return circle(9) + circle(7.6)
    case '■': return `M${n(x + 2)} ${m - 8}h${n(w - 4)}v16h${n(4 - w)}z`
    case '◇': return `M${n(c)} ${m - 9}l9 9l-9 9l-9 -9zM${n(c)} ${m - 7}l-7 7l7 7l7 -7z`
    case '━': return `M${n(x)} ${m - 2}h${n(w + 0.3)}v4h${n(-w - 0.3)}z`
    case '─': return `M${n(x)} ${n(m - 0.6)}h${n(w + 0.3)}v1.2h${n(-w - 0.3)}z`
  }
  const b = BARS.indexOf(ch)
  if (b >= 0) return `M${n(x)} ${y + 25}h${n(w + 0.3)}v${-(b + 1) * 3}h${n(-w - 0.3)}z`
  return null
}

/** One line of text: letters centred in their firmware cells, symbols as one path. */
function line(text: string, x0: number, y: number): string {
  const chars = [...text]
  let at = x0, letters = '', xs = '', path = ''
  for (let i = 0; i < chars.length; i++) {
    const w = chars[i + 1] ? getTextWidth(chars[i] + chars[i + 1]) - getTextWidth(chars[i + 1]) : getTextWidth(chars[i])
    const s = shape(chars[i], at, w, y)
    if (s) path += s
    else if (chars[i] !== ' ') { letters += chars[i]; xs += (xs ? ' ' : '') + n(at + w / 2) }
    at += w
  }
  return (letters ? `<text x="${xs}" y="${y + 20.5}">${esc(letters)}</text>` : '') + (path ? `<path fill-rule="evenodd" d="${path}"/>` : '')
}

export function drawBoxes(boxes: Box[]): string {
  let out = ''
  for (const b of boxes) {
    const pad = b.border ? 1 + (PADDING[b.name.replace(/\d+$/, '')] ?? 6) : 0
    if (b.border) out += `<rect x="${b.x + 0.5}" y="${b.y + 0.5}" width="${b.w - 1}" height="${b.h - 1}" rx="8"/>`
    const rows = b.text.split('\n').slice(0, Math.max(1, Math.floor((b.h - 2 * pad + 2) / LINE)))
    const body = rows.map((t, i) => line(t, b.x + pad, b.y + pad + i * LINE)).join('')
    if (body) out += `<g opacity="${ALPHA[b.color] ?? 1}">${body}</g>`
  }
  return out
}
