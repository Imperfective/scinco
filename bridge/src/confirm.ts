// Questions from a chat agent (Glass) to the owner, turned into numbered choice buttons.
//
// 1. The explicit convention (preferred). A reply that needs the owner's decision ends with:
//
//      확인 필요: <one-line question>
//      - <option 1 (추천)>
//      - <option 2>
//      - <last option: the "no" answer>
//      명령: <optional exact command the question is about>
//
//    The answer goes back to the same chat as `확인 응답: <chosen option text>`.
//
// 2. Free-form questions (Glass forgot the convention): a reply that ends with a question and a
//    list of 2-6 short options (numbered "1." "1)" "1번" "①", lettered "A)" "A안:", or bulleted), or
//    a plain yes/no question ("~할까요?") which gets 네 / 아니요. The answer goes back as the option
//    text alone.
//
// See README "확인 규칙".

import { CONFIRM_MARKERS, W } from './lang.ts'

export const CONFIRM_PREFIX = W.confirm
export const ANSWER_PREFIX = W.answer
export const DEFAULT_OPTIONS: string[] = [...W.yesNo]
export const YES_NO = ['네', '아니요']
const MAX_OPTIONS = 6
/** A free-form option label longer than this is a paragraph, not a button. */
const MAX_LABEL = 60

export interface ConfirmRequest {
  question: string
  /** Option labels (sent back verbatim). The recommended one first unless it is the last ("no"). */
  options: string[]
  /** Index into `options` of the option the agent recommends ("(추천)"). */
  recommended?: number
  command?: string
  /** The reply text before the question (what the agent did so far). */
  preface: string
  /** `convention`: a "확인 필요:" block; `list` / `yesno`: inferred from a free-form reply. */
  source: 'convention' | 'list' | 'yesno'
}

const RECOMMENDED = /\s*[([]\s*(?:추천|권장|recommended)\s*[)\]]\s*|\s*[-–—:]\s*(?:추천|권장)\s*$|^\s*(?:⭐|★)\s*/i

/** Drops the "(추천)" mark; tells whether it was there. */
function unmark(label: string): { label: string; rec: boolean } {
  const rec = RECOMMENDED.test(label)
  return { label: rec ? label.replace(RECOMMENDED, ' ').replace(/\s+/g, ' ').trim() : label, rec }
}

/** Recommended option first (unless it is the last, "no" answer); marks stripped from labels. */
function arrange(raw: string[]): { options: string[]; recommended?: number } {
  const items = raw.map(unmark)
  const at = items.findIndex((i) => i.rec)
  const options = items.map((i) => i.label)
  if (at < 0) return { options }
  if (at === options.length - 1 && options.length > 1) return { options, recommended: at }
  const [rec] = options.splice(at, 1)
  return { options: [rec, ...options], recommended: 0 }
}

const strip = (s: string) => s.replace(/^[\s>]+/, '').replace(/\*\*|__/g, '').trim()

/** Parses the last "확인 필요:" block in a reply, or null when there is none. */
export function parseConfirm(text: string): ConfirmRequest | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let start = -1
  let prefix = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    const head = lines[i].replace(/^[\s>*_#]+/, '')
    const marker = CONFIRM_MARKERS.find((m) => head.toLowerCase().startsWith(m.toLowerCase()))
    if (marker) {
      start = i
      prefix = marker.length
      break
    }
  }
  if (start < 0) return null
  const question = lines[start].replace(/^[\s>*_#]+/, '').slice(prefix).replace(/[*_]+$/, '').trim()
  const options: string[] = []
  let command: string | undefined
  for (const raw of lines.slice(start + 1)) {
    const line = strip(raw)
    if (!line) continue
    const opt = ITEM.exec(line)
    const cmd = /^(?:명령|Command):\s*`?(.+?)`?$/i.exec(line)
    if (cmd) command = cmd[1]
    else if (opt && options.length < MAX_OPTIONS) options.push(opt[1].replace(/`/g, '').trim())
    else break // the block ends at the first line that is neither an option nor a command
  }
  if (!question) return null
  const arranged = options.length >= 2 ? arrange(options) : { options: [...DEFAULT_OPTIONS] }
  return { question, ...arranged, command, preface: lines.slice(0, start).join('\n').trim(), source: 'convention' }
}

/** One list item: "- a", "* a", "• a", "1. a", "1) a", "(1) a", "1번 a", "①a", "A) a", "A. a", "A안: a", "[ ] a". */
const ITEM = /^(?:[-*•·▪◦]\s+|\(?\d{1,2}[.)]\s+|\d{1,2}\s*번\s*[.):]?\s+|[①②③④⑤⑥]\s*|\(?[A-Fa-f][.)]\s+|[A-F]안\s*[.):]\s*|[A-F]안\s+|\[\s?\]\s+)(.+)$/

/** Words that make a question open ("which/what/how"), so it is not a yes/no question. */
const OPEN = /무엇|뭘|뭐|무슨|어떤|어떻게|어느|언제|어디|누가|누구|몇|왜|얼마|which|what|how|when|where|who/i
/** Polite Korean question endings that ask for a yes/no decision. */
const YESNO_END = /(?:할까요|될까요|드릴까요|갈까요|볼까요|둘까요|올릴까요|넣을까요|뺄까요|바꿀까요|지울까요|만들까요|합칠까요|보낼까요|열까요|닫을까요|끌까요|켤까요|쓸까요|[가-힣]+(?:ㄹ|을|를)?까요|하시겠어요|하시겠습니까|원하시나요|괜찮을까요|좋을까요|괜찮나요|맞나요|맞을까요|되나요|할래요|좋아요|(?:shall|should) (?:i|we) [^?]*|proceed|ok|okay)\s*\?$/i

function isQuestion(line: string): boolean {
  return /\?\s*$/.test(line) || /(?:골라|선택해|정해)\s*주세요[.!:]?\s*$|고르세요[.!:]?\s*$|중에서?\s*(?:하나|어느)/.test(line)
}

/** "A안: 지금 머지 — 테스트 통과" -> "지금 머지"-ish short label, or null when it is too long. */
function label(item: string): string | null {
  let s = item.replace(/`/g, '').replace(/\s+/g, ' ').trim()
  if (s.length > 30) {
    const head = /^(.{2,40}?)\s+(?:[-–—]|:)\s+/.exec(s)?.[1] ?? /^(.{2,40}?):\s/.exec(s)?.[1]
    if (head) s = head.trim() + (unmark(item).rec && !unmark(head).rec ? ' (추천)' : '')
  }
  return s.length <= MAX_LABEL ? s : null
}

/** Free-form question at the end of a reply: a list of short options, or a yes/no question. */
export function parseFreeQuestion(text: string): ConfirmRequest | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(strip)
  while (lines.length && !lines.at(-1)) lines.pop()
  if (!lines.length) return null
  const last = lines.length - 1
  if (/^```/.test(lines[last])) return null

  /** Item lines ending at `end` (blank lines between items allowed): [start, labels]. */
  const block = (end: number): { start: number; items: string[] } | null => {
    const items: string[] = []
    let i = end
    let start = end + 1
    for (; i >= 0; i--) {
      if (!lines[i]) continue
      const m = ITEM.exec(lines[i])
      if (!m) break
      items.unshift(m[1].trim())
      start = i
    }
    return items.length ? { start, items } : null
  }
  const prevLine = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (lines[j]) return j
    return -1
  }
  const build = (q: number, items: string[], cut: number): ConfirmRequest | null => {
    if (items.length < 2 || items.length > MAX_OPTIONS) return null
    const labels = items.map(label)
    if (labels.some((l) => !l)) return null
    const question = lines[q].replace(/^[-*•]\s+/, '').trim()
    return { question, ...arrange(labels as string[]), preface: lines.slice(0, cut).join('\n').trim(), source: 'list' }
  }

  // a) Question, then the options as the last lines.
  const tail = block(last)
  if (tail) {
    const q = prevLine(tail.start)
    if (q >= 0 && isQuestion(lines[q]) && !ITEM.test(lines[q])) return build(q, tail.items, q)
    return null
  }
  // b) Options, then the question as the last line ("1. … 2. … 어느 쪽으로 할까요?").
  if (isQuestion(lines[last])) {
    const before = prevLine(last)
    const list = before >= 0 ? block(before) : null
    if (list) {
      const hit = build(last, list.items, list.start)
      if (hit) return hit
    }
  }
  // c) A plain yes/no question as the last sentence.
  const sentence = lines[last].split(/(?<=[.!?。])\s+/).at(-1) ?? ''
  if (/\?\s*$/.test(sentence) && YESNO_END.test(sentence) && !OPEN.test(sentence) && sentence.length <= 120) {
    const preface = [...lines.slice(0, last), lines[last].slice(0, lines[last].length - sentence.length)].join('\n').trim()
    return { question: sentence.trim(), options: [...YES_NO], preface, source: 'yesno' }
  }
  return null
}

/** The explicit convention wins; otherwise a free-form question at the end of the reply. */
export function parseQuestion(text: string): ConfirmRequest | null {
  return parseConfirm(text) ?? parseFreeQuestion(text)
}

/** What goes back to the chat: `확인 응답: <option>` for the convention, the plain text otherwise. */
export function answerFor(ask: Pick<ConfirmRequest, 'source'>, option: string): string {
  return ask.source === 'convention' ? formatAnswer(option) : option
}

export function formatAnswer(option: string): string {
  return `${ANSWER_PREFIX} ${option}`
}
