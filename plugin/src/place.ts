// Where the phone page is, as the three levels the app is built on: a PC holds bots, a bot holds sessions. The settings
// page shows it as a path, PC › 봇 › 세션, each level with its current value and the list it opens. No DOM here.

import { LANG, t as tr } from './i18n.ts'

export type PlaceLevel = 'pc' | 'bot' | 'session'

export interface Place {
  level: PlaceLevel
  /** "PC", "봇", "세션". */
  label: string
  /** The PC's name, the bot's name, the open session's title (or that none is open). */
  value: string
  /** Shown but not leaned on: the only PC (the top bar and the switch sheet do not name it either), or no open session. */
  quiet: boolean
  /** The list a tap opens; none where there is nothing to choose (a bridge with one bot, a group's sessions). */
  to?: 'pcs' | 'bots' | 'sessions'
}

export interface PlaceOf {
  pc?: string
  severalPcs: boolean
  bot: string
  /** The bridge has one bot and no bot list (before 0.7.0). */
  singleBot: boolean
  /** The bot is a group (all sessions of a PC): it has no session list of its own. */
  group: boolean
  /** The open session's title. */
  session?: string
}

/**
 * The level names. Their own words here: i18n keys are the Korean text, and "봇" and "세션" already stand for "Bots" and
 * "session" elsewhere in the English UI.
 */
const LEVEL: Record<PlaceLevel, { ko: string; en: string }> = { pc: { ko: 'PC', en: 'PC' }, bot: { ko: '봇', en: 'Bot' }, session: { ko: '세션', en: 'Session' } }
const named = (l: PlaceLevel) => LEVEL[l][LANG]

/** PC › 봇 › 세션, outermost first. A group without an open session ends at the bot. */
export function placePath(o: PlaceOf): Place[] {
  const path: Place[] = [
    { level: 'pc', label: named('pc'), value: o.pc || tr('이 PC'), quiet: !o.severalPcs, to: 'pcs' },
    { level: 'bot', label: named('bot'), value: o.bot, quiet: false, ...(o.singleBot ? {} : { to: 'bots' as const }) },
  ]
  if (o.session) path.push({ level: 'session', label: named('session'), value: o.session, quiet: false, ...(o.group ? {} : { to: 'sessions' as const }) })
  else if (!o.group) path.push({ level: 'session', label: named('session'), value: tr('열린 세션 없음'), quiet: true, to: 'sessions' })
  return path
}

/** For a screen reader: "지금 위치: PC 작업용 데스크톱 › 봇 Scinco › 세션 결제 모듈". */
export function placeText(path: Place[]): string {
  return tr('지금 위치: {0}', path.map((p) => `${p.label} ${p.value}`).join(' › '))
}
