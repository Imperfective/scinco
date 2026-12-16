// The language of what the bridge itself writes into a bot's chat (BRIDGE_LANG=ko|en, default ko).
// The bots' rules (CLAUDE.md) use the same words, so a bot and the bridge always agree.
// Both languages' markers are always understood when reading a reply.

export type Lang = 'ko' | 'en'

export const LANG: Lang = process.env.BRIDGE_LANG === 'en' ? 'en' : 'ko'

const WORDS = {
  ko: {
    confirm: '확인 필요:',
    answer: '확인 응답:',
    command: '명령:',
    yesNo: ['예', '아니오'],
    newSession: '새 세션으로 시작',
    tell: '세션 지시',
    ask: '세션 문의',
    notice: '알림',
  },
  en: {
    confirm: 'Decision needed:',
    answer: 'Decision:',
    command: 'Command:',
    yesNo: ['Yes', 'No'],
    newSession: 'Start a new session',
    tell: 'Session instruction',
    ask: 'Session question',
    notice: 'notice',
  },
} as const

export const W = WORDS[LANG]

/** A line the glasses show as it is, in the bridge's language. */
export const T = (ko: string, en: string): string => (LANG === 'en' ? en : ko)

/** Every language's "확인 필요:" marker (a reply is read the same way whatever BRIDGE_LANG is). */
export const CONFIRM_MARKERS: readonly string[] = [WORDS.ko.confirm, WORDS.en.confirm]
export const COMMAND_MARKERS: readonly string[] = [WORDS.ko.command, WORDS.en.command]
