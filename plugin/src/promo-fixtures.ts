// Store images (public/store): `?fixture=promo-*&lang=ko|en` in the simulator, drawn by the app's own
// renderer from these states. Fictional content only. The default bot is the public edition's.
import { sortSessions, type AgentSettings, type BotCard, type Session, type Ui } from './screens.ts'
import type { MergedPc } from './pcs.ts'
import { LANG } from './i18n.ts'

declare const __DEFAULT_BOT__: string
const BOT = typeof __DEFAULT_BOT__ === 'string' ? __DEFAULT_BOT__ : 'Scinco'

export function promoScreens(): Record<string, Partial<Ui>> {
  const en = LANG === 'en'
  const T = (ko: string, e: string) => (en ? e : ko)
  const now = Date.now()
  const sessions: Session[] = sortSessions([
    { id: 'main', name: BOT, state: 'done', summary: T('테스트 66개 모두 통과', 'All 66 tests passed'), main: true, updatedAt: now },
    { id: 'w1', name: T('결제 모듈', 'Payments'), state: 'answer', summary: T('재시도는 몇 번으로 할까요?', 'How many retries?'), dispatchId: 'ctx_7f3a91c2d0e4', canStop: true, updatedAt: now - 60_000 },
    { id: 'w2', name: T('다크 모드', 'Dark mode'), state: 'working', summary: T('[3/5] 설정 화면 색 바꾸는 중', '[3/5] Recoloring the settings screen'), dispatchId: 'ctx_2b8e44f0a913', canStop: true, updatedAt: now - 90_000 },
    { id: 'w3', name: T('로그인 버그', 'Login bug'), state: 'working', summary: T('[3/4] 테스트 돌리는 중', '[3/4] Running tests'), dispatchId: 'ctx_5d10c3e7b2f8', canStop: true, updatedAt: now - 120_000,
      text: T('auth.ts 토큰 만료 검사를 고쳤어요. 만료 직전 토큰도 새로 받고, 실패하면 로그인 화면으로 보냅니다. 파일 2개, +18 -6.\n[3/4] 테스트 돌리는 중',
        'Fixed the token expiry check in auth.ts. Tokens about to expire are renewed too; on failure it goes back to the login screen. 2 files, +18 -6.\n[3/4] Running tests') },
    { id: 'w4', name: T('README 정리', 'README cleanup'), state: 'done', summary: T('설치·사용법 절 다시 씀', 'Rewrote install and usage'), dispatchId: 'ctx_c41d07b9e2aa', canStop: true, updatedAt: now - 20 * 60_000 },
  ])
  const main = sessions.find((s) => s.main)!
  const bots: BotCard[] = [
    { id: 'glass', name: BOT, purpose: T('기본 봇 · 코딩 요청과 워커 세션 관리', 'Default bot · coding requests and sessions'), default: true, state: 'working', live: 4, last: T('테스트 66개 모두 통과했어요', 'All 66 tests passed') },
    { id: 'deploy', name: T('배포봇', 'Deploy'), purpose: T('staging·운영 배포와 롤백', 'Staging and production deploys'), default: false, state: 'answer', live: 1, last: T('staging 에 v0.7.0 올릴까요?', 'Ship v0.7.0 to staging?') },
    { id: 'review', name: T('리뷰봇', 'Review'), purpose: T('PR 리뷰와 코멘트 정리', 'PR reviews and comments'), default: false, state: 'working', live: 2, last: T('PR #42 리뷰 중, 코멘트 3개 남김', 'Reviewing PR #42, 3 comments so far') },
    { id: 'research', name: T('리서치', 'Research'), purpose: T('논문을 찾아 3줄로 요약', 'Find papers, summarize in 3 lines'), default: false, state: 'idle', live: 0, last: T('어제 찾은 논문 5편 요약 끝', 'Summarized the 5 papers from yesterday') },
  ]
  // What is left of the AI account, at the right end of the header (1.0.6): 5 hours and a week, as Claude has them.
  const H = 3_600_000
  const usage = { at: now, windows: [
    { kind: 'session', left: 74, minutes: 300, resetsAt: now + 2 * H, applies: true },
    { kind: 'weekly', left: 62, minutes: 10080, resetsAt: now + 3 * 24 * H, applies: true },
  ] } as AgentSettings['usage']
  const models = {
    models: [{ id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  }
  const settings: AgentSettings = { model: 'claude-opus-5-5', effort: 'medium', modelLabel: 'Opus 5.5', ...models, usage }
  const base: Partial<Ui> = { connected: true, sessions, session: main, bots, bot: { id: 'glass', name: BOT, default: true }, settings, botFocus: 0, listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '' }
  // The PC list (several PCs): one asks, one only talks to its bots, one is off.
  const pc = (id: string, name: string, state: MergedPc['state'], more: Partial<MergedPc>): MergedPc =>
    ({ id, key: `main:${id}`, link: 'main', up: state !== 'off', name, kind: id === 'here' ? 'here' : 'client', state, bots: [], live: 0, asks: 0, ...more })
  const pcs: MergedPc[] = [
    pc('here', T('작업실 PC', 'Studio PC'), 'on', { bots, live: 7, asks: 1 }),
    pc('laptop', T('노트북', 'Laptop'), 'limited', { bots: [bots[0]!], live: 1 }),
    pc('server', T('홈 서버', 'Home server'), 'off', { bots: [bots[3]!], lastSeen: now - 5 * H }),
  ]
  return {
    'promo-1-chat': { ...base, screen: 'result', done: {
      prompt: T('결제 서비스 테스트 돌려줘', 'Run the payment service tests'), status: 'completed', tests: { passed: 66, failed: 0 }, changedFiles: ['src/payments/retry.ts', 'src/payments/api.ts'],
      text: T('테스트 66개 모두 통과했어요. 실패는 없고, 바뀐 파일 2개는 아직 커밋 전이에요. 커밋할까요?', 'All 66 tests passed. Nothing failed, and the 2 changed files are not committed yet. Commit them?'),
    } as Ui['done'] },
    'promo-2-choice': { ...base, screen: 'convo', prompt: T(`(${BOT} 알림)`, `(${BOT} notice)`), reply: T('리뷰봇이 PR #42 에 코멘트 3개를 남겼어요.\n', 'The review bot left 3 comments on PR #42.\n'), focus: 1,
      approval: { id: 'q1', summary: T('PR #42 리뷰 코멘트를 어떻게 할까요?', 'What should I do with the PR #42 comments?'), choices: ['once', 'deny'],
        options: T('3개 모두 반영하고 테스트|이름 바꾸기만 반영|반영 안 하고 답글만|오늘은 보류', 'Apply all 3 and test|Only the renames|Reply, change nothing|Not today').split('|'), recommended: 0 } as Ui['approval'] },
    'promo-3-sessions': { ...base, screen: 'list', session: undefined, listFocus: 1 },
    'promo-4-session': { ...base, screen: 'session', session: sessions.find((s) => s.id === 'w3') },
    'promo-5-bots': { ...base, screen: 'bots', session: undefined, botFocus: 1 },
    'promo-6-speak': { ...base, screen: 'speak', levels: [0.15, 0.4, 0.75, 0.55, 0.9, 1, 0.7, 0.35, 0.6, 0.85, 0.5, 0.25, 0.65, 0.95, 0.45, 0.3],
      heard: T('로그인 버그 고친 거 테스트 돌리고 통과하면 PR 올려 줘', 'Run the tests for the login fix and open a PR if they pass') },
    'promo-7-model': { ...base, screen: 'model', pick: 'model', focus: 1 },
    'promo-8-pcs': { ...base, screen: 'pcs', session: undefined, pcs, pc: 'main:here', pcFocus: 0 },
  }
}
