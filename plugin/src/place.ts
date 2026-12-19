// Where the phone page is, as the three levels the app is built on: a PC holds bots, a bot holds sessions. The settings
// page shows it as a path, PC › 봇 › 세션, each level with its current value and the list it opens. No DOM here.

import { whenOf } from './chat.ts'
import { LANG, t as tr } from './i18n.ts'
import type { LimitSwitch } from './pcs.ts'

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

// ── 이 PC 의 설정: the switch for a paired PC's limits (1.0.8) ──
/**
 * What the switch of a paired PC's limits does now, in short whole sentences (the phone shows one a line under it).
 * Off never claims more than the hub knows: that PC stopped only once it asked and was told.
 */
export function limitsLines(sw: LimitSwitch, now = Date.now()): string[] {
  if (sw.on) return [tr('켜짐. 5분마다 받아서 안경과 위젯에 보여요.')]
  const off = tr('꺼짐. 안경과 위젯에 안 보이고, 이 PC 가 보내도 저장하지 않아요.')
  if (sw.pc === 'stopped') return [off, tr('이 PC 도 보내기를 멈췄어요 ({0} 확인).', whenOf(sw.at ?? now, now))]
  // The owner cannot know "add-pc": what they did to connect this PC, once more.
  if (sw.pc === 'sends') return [off, tr('이 PC 는 예전 방식으로 연결돼 있어 아직 보내요.'), tr('멈추려면 처음 연결할 때 이 PC 에 붙여 넣은 명령을 한 번 더 실행하세요.')]
  // No word yet: just turned off (its next round is at most 5 minutes away), or nothing for two rounds and more.
  if (sw.since !== undefined && now - sw.since >= QUIET_MS) return [off, tr('이 PC 에서 한동안 소식이 없어요.'), tr('꺼져 있거나 잠자는 중일 수 있어요.')]
  return [off, tr('이 PC 는 다음 확인 때(5분 안) 보내기를 멈춰요.'), tr('예전 방식으로 연결된 PC 는 계속 보내지만 저장하지 않아요.')]
}

/** Off this long with no word from the PC (two rounds of its job): it is not about to stop, it is not there. */
export const QUIET_MS = 10 * 60_000

/**
 * The switch to show after reading the hub: what it said (null: the hub has no switch for this PC), or, when the read
 * failed (undefined), the one already shown (a switch does not vanish over one failed read). Null: none to show.
 */
export function keptSwitch(had: LimitSwitch | null | undefined, got: LimitSwitch | null | undefined): LimitSwitch | null {
  return got === undefined ? had ?? null : got
}

// ── PC·봇 바꾸기: the switch sheet as PC › 봇 ──
/**
 * The switch sheet's groups, PC › 봇 as on the settings page: one per PC in the PC list's order, each with its bots (the
 * open PC's as the bot list has them now, others' as their PC card does). Groups of sessions come after a PC's bots, under
 * the PC whose sessions they are ("다른 곳에서 시작된 세션" under the bridge's own PC, "<PC> 세션" under that PC). One PC
 * (or none known yet): one group without a PC, which is then not named (place.ts: the only PC is quiet).
 */
export function switchGroups<B extends { group?: boolean }, P extends { key: string; bots: B[] }>(pcs: P[], current: string | undefined, bots: B[]): Array<{ pc?: P; current: boolean; bots: B[] }> {
  const order = (list: B[]) => [...list.filter((b) => !b.group), ...list.filter((b) => b.group)]
  if (pcs.length <= 1) return [{ current: true, bots: order(bots) }]
  const groups = pcs.map((p) => ({ pc: p, current: p.key === current, bots: order(p.key === current ? bots : p.bots) }))
  // The open PC is not on the list (it was just taken off): its bots still come first, unnamed.
  return groups.some((g) => g.current) ? groups : [{ current: true, bots: order(bots) }, ...groups]
}
