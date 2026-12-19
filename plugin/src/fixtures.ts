// Fixture states for the extra screens (tests, and `?fixture=<name>` in the simulator for the
// design mockups under design/extra/), and for screenshots of the phone page (`phone-*`). Never loaded in normal use.
import { buttons, readerLast, sortSessions, type AgentSettings, type BotCard, type BotStatus, type DeviceInfo, type Session, type Ui, type UsageWindow } from './screens.ts'
import type { ChatTurn } from './chat.ts'
import type { LimitSwitch, MergedPc } from './pcs.ts'
import { LANG } from './i18n.ts'

const glass = { id: 'main', name: 'Glass', state: 'done' as const, summary: '길게 눌러 말을 걸어 보세요', main: true }
const sessions = sortSessions([
  { ...glass, state: 'working', summary: '빌드 중' },
  { id: 'w1', name: '결제 모듈', state: 'answer', summary: '재시도는 몇 번으로 할까요?' },
])
const glassBot: BotCard = { id: 'glass', name: 'Glass', purpose: '기본 봇 · 코딩 요청과 워커 세션 관리', default: true, state: 'idle', live: 0, last: '' }
const base: Ui = {
  screen: 'list', connected: true, sessions, listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '',
  bots: [glassBot], bot: { id: 'glass', name: 'Glass', default: true }, botFocus: 0,
}
const main = sessions.find((s) => s.main)!
const done = {
  prompt: '결제 실패 처리 고쳐줘', status: 'completed' as const, changedFiles: ['src/payment.rs', 'tests/payment.rs'], tests: { passed: 12, failed: 0 },
  text: '결제 실패 재시도를 넣었습니다 (재시도: 3번). 네트워크 오류만 재시도하고 카드 거절은 바로 실패로 처리합니다. 테스트 12개 통과. main 에 push 했습니다.',
}
const failed = { prompt: '빌드 실패 고쳐줘', status: 'failed' as const, changedFiles: ['package.json'], text: '의존성 설치에서 막혔어요. vite 8 과 플러그인 버전이 맞지 않아요 (ERESOLVE). package.json 은 고치기 전 상태 그대로예요.' }
const host = 'https://bridge.example.com'

export const extraScreens: Record<string, Ui> = {
  'extra-1-pair': { ...base, connected: false, link: 'pair', host },
  'extra-2-connecting': { ...base, connected: false, link: 'connecting', host },
  'extra-3-retry': { ...base, connected: false, link: 'retry', host, attempt: 2, retryIn: 4, session: main },
  'extra-4-offline': { ...base, connected: false, link: 'offline', host, error: 'Failed to fetch' },
  'extra-5-empty': { ...base, screen: 'result', session: main, sessions: [glass] },
  'extra-6-new-speak': { ...base, screen: 'speak', session: main, fresh: true, levels: [0.2, 0.8, 0.5, 1, 0.1, 0.6], heard: '로그인 페이지에 비밀번호 보기 버튼 추가해 줘' },
  'extra-7-new-heard': { ...base, screen: 'heard', session: main, fresh: true, heard: '로그인 페이지에 비밀번호 보기 버튼 추가해 줘' },
  'extra-8-result': { ...base, screen: 'result', session: main, done },
  'extra-9-failed': { ...base, screen: 'result', session: main, done: failed },
  'extra-10-stop': { ...base, screen: 'stop', session: main, active: true, reply: 'payment.rs를 고치고 있어요.\n[3/5] 테스트 작성 중\n' },
  'extra-11-stop-confirm2': { ...base, screen: 'stop', session: main, active: true, reply: '[3/5] 테스트 작성 중\n', focus: 1, armed: true },
  'extra-12-banner': { ...base, screen: 'convo', session: main, prompt: '3번', reply: 'payment.rs를 고치고 있어요.\n[3/5] 테스트 작성 중\n', active: true, banner: { id: 'w1', name: '결제 모듈', botName: 'Glass' } },
}


// Glass's questions as numbered buttons (0.4.1): short labels in the right column, long ones as a
// full-width list, recommended first, "기타 · 말로 답하기" last, second tap on dangerous options.
const ask = (summary: string, options: string[], extra: Record<string, unknown> = {}) =>
  ({ id: 'q1', summary, choices: ['once', 'deny'], options, ...extra })
const notice = '두 기능을 한 브랜치로 합쳤습니다(f00856e). plugin 58 통과 / 0 실패, bridge 23 통과 / 0 실패입니다.\n'
const merge = ask('추천대로 main 반영과 배포 준비를 할까요?', ['진행', 'main 합치기만', '취소/보류'], { recommended: 0, command: 'git merge feature/paging-notices' })
const convo = { ...base, screen: 'convo' as const, session: main, active: false }
export const choiceScreens: Record<string, Ui> = {
  'choice-1-short': { ...convo, prompt: '결제 실패 처리 고쳐줘', reply: '재시도 로직을 넣었습니다.\n', approval: ask('재시도는 몇 번으로 할까요?', ['3번', '5번', '없음'], { recommended: 0 }) },
  'choice-2-list': { ...convo, prompt: '(Glass 알림)', reply: '작업이 끝나면 지금도 알림이 뜹니다.\n', approval: ask('어떤 알림을 만들까요?', ['안경 진동·배너 강화', '휴대폰 푸시 알림', '2분마다 진행 알림', '취소/보류'], { recommended: 0 }) },
  'choice-3-move': { ...convo, prompt: '(Glass 알림)', reply: '작업이 끝나면 지금도 알림이 뜹니다.\n', focus: 2, approval: ask('어떤 알림을 만들까요?', ['안경 진동·배너 강화', '휴대폰 푸시 알림', '2분마다 진행 알림', '취소/보류'], { recommended: 0 }) },
  'choice-4-merge': { ...convo, prompt: '(Glass 알림)', reply: notice, approval: merge },
  'choice-5-confirm2': { ...convo, prompt: '(Glass 알림)', reply: notice, approval: merge, armed: true },
  'choice-6-other': { ...convo, prompt: '(Glass 알림)', reply: notice, approval: merge, focus: 3 },
  'choice-7-paged': {
    ...convo, prompt: '빌드 실패 고쳐줘', reply: '원인은 vite 8 과 플러그인 버전 충돌입니다.\n', focus: 0,
    approval: ask('어떻게 고칠까요?', ['플러그인을 vite 8 지원 버전으로 올리고 lockfile 도 새로 만든 뒤 테스트까지 다시 돌리기', 'vite 를 7 로 내려서 지금 플러그인 그대로 쓰기', '플러그인을 빼고 직접 설정으로 바꾸기', 'overrides 로 버전 충돌만 우선 막아 두기', '오늘은 그대로 두고 내일 다시 보기'], { recommended: 0, soft: true }),
  },
  'choice-8-yesno': { ...convo, prompt: 'NOTES 정리해줘', reply: 'NOTES.md 정리를 끝냈습니다. 커밋은 아직 안 했습니다.\n', approval: ask('바로 커밋할까요?', ['네', '아니요'], { soft: true }) },
}
choiceScreens['choice-9-page2'] = { ...choiceScreens['choice-7-paged'], focus: 4 }
Object.assign(extraScreens, choiceScreens)

// Three levels (0.6.0): Level 1 = Glass (the bot), Level 2 = its sessions, Level 3 = one session.
const H = 3600_000
const now = Date.now()
const orchSessions = sortSessions([
  { id: 'main', name: 'Glass', state: 'done', summary: '결제 모듈 세션이 질문을 남겼어요', main: true, updatedAt: now },
  { id: 'w1', name: '결제 모듈', state: 'answer', summary: '재시도는 몇 번으로 할까요?', dispatchId: 'ctx_7f3a91c2d0e4', canStop: true, updatedAt: now - 60_000,
    text: '결제 실패 재시도를 넣는 중입니다.\n\n확인 필요: 재시도는 몇 번으로 할까요?\n- 3번 (추천)\n- 5번\n- 없음' },
  { id: 'w2', name: '입력 검증', state: 'working', summary: '[2/4] 경계값 테스트 작성 중', dispatchId: 'ctx_2b8e44f0a913', canStop: true, updatedAt: now - 120_000,
    text: 'signup 폼의 입력 검증을 고치고 있어요. 이메일·전화번호 형식, 빈 값, 너무 긴 값을 막습니다.\n[2/4] 경계값 테스트 작성 중' },
  { id: 'w3', name: 'README 정리', state: 'done', summary: 'README 3개 파일 수정', dispatchId: 'ctx_c41d07b9e2aa', canStop: true, updatedAt: now - 20 * 60_000,
    text: 'README 3개 파일을 고쳤어요. 설치, 사용법, 문제 해결 절을 다시 썼습니다. 커밋 1개(a1b2c3d), 테스트는 그대로 통과합니다.' },
  { id: 'w4', name: '로그 정리', state: 'done', summary: '오래된 로그 12개 지움', dispatchId: 'ctx_0a9b', old: true, updatedAt: now - 8 * H },
  { id: 'w5', name: '의존성 점검', state: 'done', summary: '업데이트 3개 제안', dispatchId: 'ctx_0c1d', old: true, updatedAt: now - 26 * H },
])
const glassDone = {
  prompt: '(Glass 알림)', status: 'completed' as const,
  text: '결제 모듈 세션(ctx_7f3a91c2d0e4)이 재시도 횟수를 묻고 있어요. 입력 검증은 2/4 단계, README 정리는 끝났습니다.',
}
const orch: Ui = { ...base, screen: 'result', session: orchSessions.find((x) => x.main), sessions: orchSessions, done: glassDone }
const w2 = orchSessions.find((x) => x.id === 'w2')!
const w3 = orchSessions.find((x) => x.id === 'w3')!
// 0.7.0: model names with their versions (bridge labels from the ids Orca resolves).
const settings = {
  model: 'opus', effort: 'medium', modelLabel: 'Opus 5.5',
  models: [{ id: 'fable', label: 'Fable 5.2' }, { id: 'opus', label: 'Opus 5.5' }, { id: 'sonnet', label: 'Sonnet 5.5' }, { id: 'haiku', label: 'Haiku 5.5' }],
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
}
const list: Ui = { ...orch, screen: 'list', session: undefined }
// 0.8.5: a session's own model (a Claude Code terminal that is idle; one still working).
const w3m = { ...w3, agent: 'claude', settings: 'terminal' as const }
const w2m = { ...w2, agent: 'claude', settings: 'terminal' as const }
const termModels = [{ id: 'claude-fable-5-2', label: 'Fable 5.2' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }]
const w3set = { id: 'w3', model: 'claude-sonnet-5-5', modelLabel: 'Sonnet 5.5', effort: 'high', models: termModels, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }
const w2set = { ...w3set, id: 'w2', busy: '일하는 중이거나 답을 기다리는 중이라 지금은 바꿀 수 없어요. 멈춘 뒤에 바꿔요' }
export const orchScreens: Record<string, Ui> = {
  'lv1-bot': orch,
  'lv1-ask': {
    ...orch, screen: 'convo', prompt: '(Glass 알림)', reply: '결제 모듈 세션이 묻고 있어요.\n',
    approval: { id: 'q1', summary: '결제 모듈 재시도는 몇 번으로 할까요?', choices: ['once', 'deny'], options: ['3번', '5번', '없음'], recommended: 0 },
  },
  'lv1-working': { ...orch, screen: 'convo', prompt: '입력 검증 어디까지 했어?', reply: '입력 검증 세션을 읽고 있어요.\n', active: true, lastTool: 'orca orchestration worker-read' },
  'lv1-empty': { ...base, screen: 'result', session: main, sessions: [{ ...glass }] },
  'lv1-model': { ...orch, screen: 'model', settings, pick: 'model', focus: 1 },
  'lv1-effort': { ...orch, screen: 'model', settings, pick: 'effort', focus: 1 },
  'lv2-sessions': { ...list, listFocus: 1 },
  'lv2-past': { ...list, listFocus: 4 },
  'lv2-closeall': { ...list, listFocus: 6, armed: true },
  'lv3-session': { ...orch, screen: 'session', session: w2 },
  'lv3-stop-confirm2': { ...orch, screen: 'session', session: w2, focus: 3, armed: true },
  'lv3-past': { ...orch, screen: 'session', session: w3 },
  'lv3-direct-heard': { ...orch, screen: 'heard', session: w2, intent: 'direct', heard: '경계값 테스트는 빼고 먼저 PR 올려 줘' },
  'lv3-ask-heard': { ...orch, screen: 'heard', session: w2, intent: 'tell', heard: '이거 언제쯤 끝나?' },
  'lv3-session-model': { ...orch, screen: 'session', session: w3m, sessionSettings: w3set, focus: 3 },
  'lv3-model': { ...orch, screen: 'model', session: w3m, settingsFor: 'w3', sessionSettings: w3set, settings, pick: 'model', focus: 2 },
  'lv3-effort': { ...orch, screen: 'model', session: w3m, settingsFor: 'w3', sessionSettings: w3set, settings, pick: 'effort', focus: 2 },
  'lv3-model-busy': { ...orch, screen: 'model', session: w2m, settingsFor: 'w2', sessionSettings: w2set, settings, pick: 'model', focus: 2 },
  'lv2-new-speak': { ...list, screen: 'speak', session: orchSessions.find((x) => x.main), intent: 'new', levels: [0.2, 0.8, 0.5, 1, 0.1, 0.6], heard: '결제 모듈 환불 API 추가' },
  'lv2-new-heard': { ...list, screen: 'heard', session: orchSessions.find((x) => x.main), intent: 'new', heard: '결제 모듈에 환불 API 추가하고 테스트까지 돌려 줘' },
}
Object.assign(extraScreens, orchScreens)

// Several bots (0.7.0): the bot list (root), "+ 새 봇" by voice, another bot's Level 1, banners.
const bots: BotCard[] = [
  { ...glassBot, state: 'working', live: 2, last: '결제 모듈 세션이 재시도 횟수를 묻고 있어요', updatedAt: now },
  { id: 'research', name: 'Research', purpose: '논문·자료를 찾아 3줄로 요약', state: 'answer', live: 1, asks: 1, last: '찾은 논문 5편 중 어느 것부터 요약할까요?', updatedAt: now - 60_000 },
  { id: 'ops', name: '서버 점검', purpose: '매일 아침 서버·디스크·인증서 상태 확인', state: 'idle', live: 0, last: '디스크 71%, 인증서 43일 남음. 이상 없어요.', updatedAt: now - 3 * H },
]
const research = { id: 'research', name: 'Research' }
const researchMain = { id: 'main', name: 'Research', state: 'answer' as const, summary: '어느 것부터 요약할까요?', main: true }
const researchSessions = sortSessions([
  researchMain,
  { id: 'r1', name: '논문 검색', state: 'working' as const, summary: '[3/5] arXiv 검색 결과 정리 중', dispatchId: 'ctx_5d1e0a7c3b29', canStop: true, updatedAt: now - 30_000 },
])
const multi: Ui = { ...orch, bots, canCreate: true }
const rs: Ui = {
  ...multi, bot: research, sessions: researchSessions, session: researchMain, settings: { ...settings, model: 'sonnet', modelLabel: 'Sonnet 5.5', effort: 'high' },
}
export const botScreens: Record<string, Ui> = {
  'bots-1-list': { ...multi, screen: 'bots', botFocus: 0, session: undefined },
  'bots-2-list-research': { ...multi, screen: 'bots', botFocus: 1, session: undefined },
  'bots-3-new': { ...multi, screen: 'bots', botFocus: 3, session: undefined },
  'bots-4-name-heard': { ...multi, screen: 'heard', session: undefined, intent: 'botname', heard: '문서 정리', newBot: {} },
  'bots-5-purpose-speak': { ...multi, screen: 'speak', session: undefined, intent: 'botpurpose', newBot: { name: '문서 정리' }, levels: [0.3, 0.7, 0.9, 0.4, 0.6, 0.2], heard: 'README 와 docs 폴더를 최신 코드에 맞게' },
  'bots-6-confirm': { ...multi, screen: 'heard', session: undefined, intent: 'botpurpose', newBot: { name: '문서 정리' }, heard: 'README 와 docs 폴더를 최신 코드에 맞게 고치고 PR 올리기' },
  'bots-7-made': {
    ...multi, bots: [...bots, { id: 'docs', name: '문서 정리', purpose: 'README 와 docs 폴더를 최신 코드에 맞게 고치고 PR 올리기', state: 'idle', live: 0, last: '문서 정리 봇입니다. 준비됐어요.' }],
    bot: { id: 'docs', name: '문서 정리' }, screen: 'result', sessions: [{ id: 'main', name: '문서 정리', state: 'done', summary: '', main: true }], session: { id: 'main', name: '문서 정리', state: 'done', summary: '', main: true },
    done: { prompt: '새 봇: 문서 정리 · README 와 docs 폴더를 최신 코드에 맞게 고치고 PR 올리기', status: 'completed', text: '문서 정리 봇입니다. CLAUDE.md·NOTES.md 를 읽고 Run 을 만들었어요. README·docs 를 코드와 비교해 고치고 PR 까지 올릴 수 있어요. 무엇부터 볼까요?' },
    settings,
  },
  'bots-8-research': {
    ...rs, screen: 'convo', prompt: '(Research 알림)', reply: '논문 5편을 찾았어요.\n',
    approval: { id: 'q9', summary: '어느 것부터 요약할까요?', choices: ['once', 'deny'], options: ['최신순', '인용 많은 순', '그만'], recommended: 0 },
  },
  'bots-9-research-sessions': { ...rs, screen: 'list', session: undefined, listFocus: 1 },
  'bots-10-banner': { ...multi, screen: 'result', banner: { id: 'research', name: 'Research', bot: 'research', botName: 'Research', kind: 'answer' } },
  'bots-11-botoff': { ...rs, screen: 'botoff', approval: undefined, done: { prompt: '오늘은 그만', status: 'completed', text: '알겠습니다. 찾은 논문 목록은 NOTES.md 에 남겨 뒀어요.' }, focus: 1, offCount: 1 },
  'bots-12-model': { ...rs, screen: 'model', pick: 'model', focus: 2 },
}
Object.assign(extraScreens, botScreens)

// 0.7.1: "봇 삭제" (warning, then a second tap) and "연결된 기기".
const devices: DeviceInfo[] = [
  { id: 'legacy', name: '기존 기기 (공용 토큰)', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) EvenHub', client: 'plugin/0.7.0', first: now - 30 * 24 * H, last: now - 2 * H, legacy: true, self: false },
  { id: 'd_1a2b3c', name: '안경 앱 · iPhone', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) EvenHub', client: 'plugin/0.7.1', first: now - 26 * H, last: now - 60_000, legacy: false, self: true },
  { id: 'd_4d5e6f', name: 'Mac · Chrome', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) Chrome/141.0', client: 'chat', first: now - 3 * H, last: now - 20 * 60_000, legacy: false, self: false },
]
const resDone: Ui = { ...rs, screen: 'result', approval: undefined, done: { prompt: '오늘은 그만', status: 'completed', text: '알겠습니다. 찾은 논문 목록은 NOTES.md 에 남겨 뒀어요.' } }
export const secureScreens: Record<string, Ui> = {
  'sec-1-botdel-button': { ...resDone, focus: 5 },
  'sec-2-botdel-warning': { ...resDone, screen: 'botdel', focus: 0 },
  'sec-3-botdel-delete': { ...resDone, screen: 'botdel', focus: 1 },
  'sec-4-botdel-armed': { ...resDone, screen: 'botdel', focus: 1, armed: true },
  'sec-5-bots-devices-row': { ...multi, screen: 'bots', botFocus: 4, session: undefined, devices },
  'sec-6-devices': { ...multi, screen: 'devices', focus: 2, session: undefined, devices },
  'sec-7-devices-armed': { ...multi, screen: 'devices', focus: 2, armed: true, session: undefined, devices },
}
Object.assign(extraScreens, secureScreens)

export const fixtureParts = { base, main, done, orch }

// 0.7.2: sessions no bot started, grouped per coordinator elsewhere ("Even2 (Mac)"), on the bot list.
const macSessions = sortSessions([
  { id: 'm1', name: 'scinco.dev: official site and developer docs', state: 'working', summary: 'Homepage is good on phones. Now the docs site config.', text: 'Homepage is good on phones. Now the docs site config.\n[3/5] docs 사이트 설정', dispatchId: 'ctx_21d30dd2d122', canStop: true, updatedAt: now - 60_000 },
  { id: 'm2', name: 'Scinco integrations: design + first adapters', state: 'working', summary: 'Adapters for Claude Code and Codex are written and typecheck', text: 'Adapters for Claude Code and Codex are written and typecheck. Next: the hermes adapter.', dispatchId: 'ctx_d03878c21a8e', canStop: true, updatedAt: now - 3 * 60_000 },
  { id: 'm3', name: 'Glassbot brand kit (concepts first)', state: 'answer', summary: '어느 시안으로 갈까요?', text: '도마뱀 시안 3개를 만들었어요.\n\n확인 필요: 어느 시안으로 갈까요?\n- 시안 A\n- 시안 B (추천)\n- 시안 C', dispatchId: 'ctx_b5c44f63d8f7', canStop: true, updatedAt: now - 30_000 },
  { id: 'm4', name: 'Cleanup after 0.7.1 release', state: 'done', summary: 'Cleanup done; waiting for owner phone on 0.7.1', text: 'Cleanup done; waiting for owner phone on 0.7.1\n\n임시 폴더와 옛 /dl 을 지웠어요.', dispatchId: 'ctx_3dea55d20021', canStop: false, updatedAt: now - 2 * H },
  { id: 'm5', name: 'Orca Glass 0.7.0: several bots', state: 'done', summary: 'Orca Glass 0.7.0 shipped: several bots, model versions', text: 'Orca Glass 0.7.0 shipped: several bots, model versions', dispatchId: 'ctx_832dc26eb821', canStop: false, updatedAt: now - 9 * H, old: true },
])
const groupCards: BotCard[] = [
  { ...glassBot, state: 'working', live: 1, last: '로그인 테스트 고치는 중' },
  { id: 'from-7a8b01dc', name: 'Even2 (Mac)', purpose: '홍길동의 MacBook Pro 에서 시작한 이 서버의 세션', group: true, state: 'answer', live: 3, asks: 1, past: 38, last: 'Glassbot brand kit: 어느 시안으로 갈까요?',
    reach: { ok: false, reason: '홍길동의 MacBook Pro 이(가) 이 서버에 연결돼 있지 않아요 (꺼졌거나 반납됨). 세션은 그대로 볼 수 있어요' } },
  { id: 'elsewhere', name: '다른 곳에서 시작된 세션', purpose: '목록에 없는 봇이 띄운 이 서버의 세션', group: true, state: 'idle', live: 0, past: 2, last: '삭제 시험: 끝남 · stopped' },
]
const mac: Ui = { ...base, bots: groupCards, canCreate: true, bot: { id: 'from-7a8b01dc', name: 'Even2 (Mac)', group: true }, sessions: macSessions, screen: 'list', session: undefined, listFocus: 0 }
const macLive = macSessions.find((x) => x.id === 'm1')!
export const groupScreens: Record<string, Ui> = {
  'grp-1-bots': { ...mac, bot: { id: 'glass', name: 'Glass', default: true }, screen: 'bots', botFocus: 1 },
  'grp-2-sessions': { ...mac, listFocus: 0 },
  'grp-3-sessions-past': { ...mac, listFocus: 3 },
  'grp-4-session-live': { ...mac, screen: 'session', session: macLive, listFocus: 1, focus: 0 },
  'grp-5-session-armed': { ...mac, screen: 'session', session: macLive, listFocus: 1, focus: 2, armed: true },
  'grp-6-session-done': { ...mac, screen: 'session', session: macSessions.find((x) => x.id === 'm4')!, listFocus: 3, focus: 0 },
}
Object.assign(extraScreens, groupScreens)

// Scinco integrations: "+ 새 세션" / "+ 새 봇" pick an agent, then a project folder.
const agentChoices = [
  { id: 'claude-code', label: 'Claude Code', installed: true, note: '2.1.318 (Claude Code)' },
  { id: 'codex', label: 'Codex', installed: true, note: 'codex-cli 0.146.0' },
  { id: 'acp:opencode', label: 'OpenCode', installed: true },
  { id: 'acp:gemini', label: 'Gemini CLI', installed: false, note: 'npm i -g @google/gemini-cli' },
]
const whereBase = { ...base, screen: 'where' as const, session: main, focus: 1 }
export const whereScreens: Record<string, Ui> = {
  'where-1-agent': { ...whereBase, where: { for: 'session', step: 'agent', agents: agentChoices, path: null, dirs: [], recent: [], roots: ['/home/me'] } },
  'where-2-recent': { ...whereBase, focus: 0, where: { for: 'session', step: 'folder', agent: 'claude-code', agents: agentChoices, path: null, dirs: [],
    recent: [{ path: '/home/me/projects/g2-glasses', agent: 'claude-code' }, { path: '/home/me/projects/scinco.dev', agent: 'codex' }], roots: ['/home/me'] } },
  'where-3-browse': { ...whereBase, focus: 2, where: { for: 'session', step: 'folder', agent: 'codex', agents: agentChoices, path: '/home/me/projects', parent: '/home/me',
    dirs: [{ name: 'g2-glasses', path: '/home/me/projects/g2-glasses' }, { name: 'scinco.dev', path: '/home/me/projects/scinco.dev' }, { name: 'very-long-project-folder-name-here', path: '/home/me/projects/very-long-project-folder-name-here' }],
    recent: [], roots: ['/home/me'] } },
  'where-4-newbot': { ...whereBase, focus: 0, newBot: { name: '배포 봇', purpose: '태그 달고 배포' }, where: { for: 'bot', step: 'agent', agents: agentChoices, path: null, dirs: [], recent: [], roots: ['/home/me'] } },
}
Object.assign(extraScreens, whereScreens)

// Scinco Link: an editor attached to the bridge (bot list row, its screen, problems list).
const editors = [
  { id: 'e1', name: 'g2-glasses', app: 'cursor', workspace: ['/home/me/projects/g2-glasses'], activeFile: '/home/me/projects/g2-glasses/bridge/src/server.ts', diagnostics: { errors: 2, warnings: 5 }, connected: true, lastSeen: now },
  { id: 'e2', name: 'scinco.dev', app: 'vscode', workspace: ['/home/me/projects/scinco.dev'], diagnostics: { errors: 0, warnings: 1 }, connected: true, lastSeen: now - 60_000 },
]
const edBase = { ...base, screen: 'editor' as const, session: main, editors, focus: 0 }
export const editorScreens: Record<string, Ui> = {
  'ed-1-bots': { ...(botScreens['bots-1-list'] ?? base), editors, botFocus: 4 },
  'ed-2-menu': { ...edBase, editor: { id: 'e1', mode: 'menu', note: '열었어요: server.ts:212' } },
  'ed-3-problems': { ...edBase, focus: 0, editor: { id: 'e1', mode: 'problems', items: [
    { label: '✕ server.ts:212', detail: "Property 'agents' does not exist on type 'ServerOptions'.", action: 'open', args: { path: '/home/me/projects/g2-glasses/bridge/src/server.ts', line: 212 } },
    { label: '✕ hub.ts:88', detail: 'Cannot find name realpath.', action: 'open', args: { path: '/x/hub.ts', line: 88 } },
    { label: '! main.ts:40', detail: "'run' is declared but never used.", action: 'open', args: { path: '/x/main.ts', line: 40 } },
  ] } },
  'ed-4-tasks': { ...edBase, focus: 1, editor: { id: 'e1', mode: 'tasks', items: [
    { label: 'build', action: 'task', args: { name: 'build' } }, { label: 'test', action: 'task', args: { name: 'test' } }, { label: 'lint', action: 'task', args: { name: 'lint' } },
  ] } },
}
Object.assign(extraScreens, editorScreens)

// 0.7.3: the bot screen (talk to the bot directly; it hands work to sessions itself), 작업 현황 정리,
// 봇 끄기 with a "확인 필요" confirm.
const routed = {
  prompt: '환불 API 도 붙이고, 입력 검증은 끝나면 PR 올려 줘', status: 'completed' as const,
  text: '두 가지로 나눴어요.\n'
    + '1) 환불 API: 새 세션 "환불 API"(ctx_91a0c3f2b7d1)를 띄웠어요. 결제 모듈과 같은 저장소예요.\n'
    + '2) 입력 검증(ctx_2b8e44f0a913)에는 "끝나면 PR" 을 이어 맡겼어요. 지금 2/4 단계예요.\n'
    + '결제 모듈은 아직 재시도 횟수를 기다려요. 끝나는 대로 알려드릴게요.\n\n'
    + '세부: 환불 API 세션은 결제 모듈의 재시도 정책이 정해지면 그 값을 그대로 씁니다. 테스트는 기존 결제 테스트 옆에 추가하고, '
    + '실패하면 바로 멈추고 보고하도록 했어요. 입력 검증 PR 은 main 대상 초안(draft)으로 올리고 리뷰어는 비워 둡니다.',
}
const routedSessions = sortSessions([
  ...orchSessions.map((x) => (x.main ? { ...x, summary: '두 가지로 나눴어요' } : x)),
  { id: 'w6', name: '환불 API', state: 'working', summary: '[1/4] 결제 모듈 구조 읽는 중', dispatchId: 'ctx_91a0c3f2b7d1', canStop: true, updatedAt: now - 5_000 },
])
const botView: Ui = { ...orch, bots, canCreate: true, settings, sessions: routedSessions, done: routed, session: routedSessions.find((x) => x.main) }
export const bot073Screens: Record<string, Ui> = {
  'bot3-1-screen': { ...botView, focus: 0 },
  'bot3-2-status': {
    ...botView, screen: 'status', focus: 0,
    status: {
      lines: ['■ Glass: 쉬는 중', '● 결제 모듈: 재시도는 몇 번으로 할까요?', '○ 작업 중 2: 환불 API, 입력 검증', '■ 완료 3 (최근: README 정리)'],
      counts: { answer: 1, working: 2, done: 3 }, at: now,
    },
  },
  'bot3-3-off-confirm': { ...botView, screen: 'botoff', focus: 0, offCount: 3 },
  'bot3-4-off-armed': { ...botView, screen: 'botoff', focus: 1, offCount: 3 },
  'bot3-5-working': { ...botView, screen: 'convo', active: true, prompt: '로그인 화면 다크 모드도 해 줘', reply: '어디에 맡길지 보고 있어요. 비슷한 세션이 없어 새로 띄울게요.\n', lastTool: 'orca orchestration worker-start', done: undefined },
  'bot3-6-page2': { ...botView, screen: 'full', page: 1 },
  'bot3-7-sessions': { ...botView, screen: 'list', session: undefined, listFocus: 2 },
}
Object.assign(extraScreens, bot073Screens)

// 0.7.4: a group (a bot elsewhere) gets the bot screen too; the version on the bot screen header.
const reachable = groupCards.map((b) => (b.group && b.id.startsWith('from-') ? { ...b, reach: { ok: true } } : b))
export const v074Screens: Record<string, Ui> = {
  'v4-1-glass': { ...bot073Screens['bot3-1-screen'], version: '0.7.4' },
  'v4-2-group-blocked': { ...mac, screen: 'result', focus: 0, version: '0.7.4' },
  'v4-3-group-reachable': { ...mac, bots: reachable, screen: 'result', focus: 0, version: '0.7.4' },
  'v4-4-group-status': { ...mac, screen: 'status', focus: 0, version: '0.7.4', status: { lines: ['● Glassbot brand kit: 어느 시안으로 갈까요?', '○ 작업 중 2: scinco.dev 공식 사이트, 연동 3차', '■ 완료 38 (최근: README 줄 수 세기)'], counts: { answer: 1, working: 2, done: 38 }, at: now } },
  'v4-5-group-off': { ...mac, screen: 'botoff', focus: 0, offCount: 3, version: '0.7.4' },
  'v4-6-group-sessions': { ...mac, listFocus: 0, version: '0.7.4' },
}
Object.assign(extraScreens, v074Screens)

// 0.8.2: the bot screen's numbered work items, "확인 필요 (n)", a worker question with numbered options.
const itemAsk = { id: 'q9', summary: '어느 브랜치에 머지할까요?', choices: ['once', 'deny'] as Array<'once' | 'deny'>, options: ['main', 'develop', '보류'], recommended: 2 }
const itemSessions = sortSessions([
  ...orchSessions.map((x) => (x.main ? { ...x, state: 'answer' as const, summary: itemAsk.summary } : x)),
])
const w1 = orchSessions.find((x) => x.id === 'w1')!
export const itemScreens: Record<string, Ui> = {
  'items-1-bot': { ...orch, settings, version: '0.8.2', focus: 0 },
  'items-1b-focus': { ...orch, settings, version: '0.8.2', focus: 6 },
  'items-2-asks': { ...orch, settings, version: '0.8.2', screen: 'asks', focus: 0, sessions: itemSessions },
  'items-2b-asks-2': { ...orch, settings, version: '0.8.2', screen: 'asks', focus: 1, sessions: itemSessions },
  'items-3-session-options': { ...orch, settings, version: '0.8.2', screen: 'session', session: w1, focus: 1 },
  'items-4-group': { ...v074Screens['v4-2-group-blocked'], version: '0.8.2' },
}
// Orca Items in "Needs you" beside the sessions that ask: options, plain words, two questions.
const orcaItem = (id: string, number: number, name: string, age: number, item: Omit<NonNullable<Session['item']>, 'number'>): Session => ({
  id: `item:${id}:e${number}`, name, state: 'answer', summary: item.decisions[0]?.question ?? item.body.split('\n').at(-1)!, canDirect: true, updatedAt: now - age,
  text: [`#${number} ${name}`, item.body, ...item.decisions.map((d) => [d.question, ...d.options.map((o, i) => `${i + 1}. ${o.label}`)].join('\n'))].join('\n\n'), item: { number, ...item },
})
const lamp = orcaItem('lamp', 12, '거실 조명 자동화', 5 * 60_000, {
  body: '조명 3개를 연결했고 손으로 켜고 끄는 건 잘 돼요.\n저녁에 깜빡하고 안 켜는 날이 많아서 자동화 규칙을 만들어 봤어요.',
  decisions: [{ question: '해가 진 뒤 조명을 자동으로 켤까요?', recommended: 0, options: [
    { label: '켜기', detail: '해 지고 10분 뒤에 세 개를 모두 켜고, 밤 12시에 꺼요' }, { label: '거실만 켜고 다른 방은 지금처럼 손으로 켜기', detail: '부엌과 복도는 그대로예요' }, { label: '자동화 삭제', detail: '만든 규칙을 모두 지워요' },
  ] }],
})
const album = orcaItem('album', 15, '가족 앨범 이름', 15 * 60_000, { body: '사진 240장을 골라 앨범으로 묶었어요.\n표지는 바닷가 사진으로 골랐어요.\n\n앨범 이름을 무엇으로 할지 알려 주세요.', decisions: [] })
const menu = orcaItem('menu', 18, '주간 식단표', 30 * 60_000, { body: '이번 주 식단표 초안이 있어요.', decisions: [
  { question: '며칠 치를 만들까요?', recommended: 1, options: [{ label: '5일' }, { label: '7일' }] },
  { question: '장보기 목록도 같이 만들까요?', options: [{ label: '네' }, { label: '아니요' }] },
] })
const withOrca: Ui = { ...orch, settings, version: '0.8.10', sessions: sortSessions([...orchSessions, lamp, album, menu]), focus: 0 }
const openOrca = (session: Session, focus: number, more: Partial<Ui> = {}): Ui => ({ ...withOrca, screen: 'session', session, focus, ...more })
export const orcaItemScreens: Record<string, Ui> = {
  'oi-1-bot': withOrca,
  'oi-2-asks': { ...withOrca, screen: 'asks', focus: 1 },
  'oi-3-options': openOrca(lamp, 1),
  'oi-3b-long-option': openOrca(lamp, 2),
  'oi-3c-risky-armed': openOrca(lamp, 3, { armed: true }),
  'oi-3d-read': openOrca(lamp, 0),
  'oi-4-plain': openOrca(album, 1),
  'oi-5-two-first': openOrca(menu, 1),
  'oi-5b-two-second': openOrca(menu, 1, { picks: { id: menu.id, list: ['7일'] } }),
  'oi-6-speak': openOrca(album, 0, { screen: 'speak', intent: 'direct', heard: '' }),
  'oi-7-heard': openOrca(album, 0, { screen: 'heard', intent: 'direct', heard: '여름 바다로 해 줘' }),
  'oi-8-note': { ...withOrca, screen: 'asks', sessions: orchSessions.map((x) => (x.state === 'answer' ? { ...x, state: 'working' as const } : x)),
    bots: [{ id: withOrca.bot.id, name: withOrca.bot.name, purpose: '', state: 'idle', live: 0, last: '', itemsNote: '이 PC 의 Orca 항목은 여기서 안 보여요. 그 PC 의 Orca 에서 확인하세요' }] },
}
Object.assign(itemScreens, orcaItemScreens)
// 0.8.3: a long Korean reply on the bot screen is paged, never cut ("…" was a regression).
const longReply = {
  prompt: 'CLAUDE.md 정리 상태 알려줘', status: 'completed' as const,
  text: [
    'CLAUDE.md 를 다시 읽고 정리했어요. 지금은 세 부분으로 나뉘어 있어요: 프로젝트 소개, 작업 규칙, 배포 절차.',
    '작업 규칙에는 커밋 메시지 형식, 테스트를 먼저 돌리는 순서, 비밀값을 절대 출력하지 않는다는 규칙이 들어 있어요.',
    '배포 절차는 GitHub 프리릴리스로 바꾼 내용을 반영했고, 예전 다운로드 폴더 이야기는 지웠어요.',
    '중복이던 "안경 화면 디자인" 절은 하나로 합쳤고, 오래된 0.6 시절 메모는 history.md 로 옮겼어요.',
    '',
    '바뀐 곳을 차례로 적으면 이래요.',
    '1. 맨 위 소개는 세 줄로 줄였어요. 무엇을 하는 저장소인지, 누가 쓰는지, 어디서 도는지만 남겼어요.',
    '2. 작업 규칙의 테스트 순서는 플러그인 먼저, 브리지 다음, 마지막에 시뮬레이터 화면 확인이에요.',
    '3. 배포는 태그를 올리고 GitHub 프리릴리스에 .ehpk 와 .sha256 을 붙이는 것으로 끝나요.',
    '4. Even Hub 업로드와 베타 올리기는 주인님이 직접 하는 일로 따로 적었어요.',
    '',
    '빠진 것: 연속성(Continuity) 복구 코드를 어디에 두는지에 대한 안내. 이건 주인님이 정할 일이라 비워 뒀어요.',
    '마지막 줄까지 보이면 스크롤이 끝까지 내려간 거예요. 끝.',
  ].join('\n'),
}
const longView: Ui = { ...orch, settings, version: '0.8.7', done: longReply, sessions: orchSessions }
Object.assign(itemScreens, {
  'items-5-long-bot': { ...longView, focus: 0 },
  'items-5b-long-read-top': { ...longView, screen: 'full', page: 0 },
  'items-5c-long-read-end': { ...longView, screen: 'full', page: readerLast({ ...longView, screen: 'full' }) },
  'items-5e-long-bot-item': { ...longView, focus: buttons(longView).findIndex((b) => b.action === 'item:w1') },
})
// 0.8.7: the owner's numbered order (1 글보기 … 6 설정), 확인 필요 (0) dim, the 설정 level, a session's 설정.
const calm = orchSessions.map((x) => (x.state === 'answer' ? { ...x, state: 'working' as const } : x))
const wSet = { ...w1, settings: 'chat' as const }
const sessView: Ui = { ...orch, settings, version: '0.8.7', screen: 'session', session: wSet, sessions: orchSessions.map((x) => (x.id === 'w1' ? wSet : x)), sessionSettings: { ...settings, model: 'sonnet', modelLabel: 'Sonnet 5.5', effort: 'high', id: 'w1' } }
Object.assign(itemScreens, {
  'v087-1-bot': { ...longView, focus: 0 },
  'v087-1b-bot-asks0': { ...longView, sessions: calm, focus: 2 },
  'v087-2-botset': { ...longView, screen: 'botset', focus: 0 },
  'v087-3-session': { ...sessView, focus: 6 },
  'v087-4-session-set': { ...sessView, screen: 'botset', focus: 0 },
  'v087-4b-session-set-armed': { ...sessView, screen: 'botset', focus: 1, armed: true },
})
Object.assign(extraScreens, itemScreens)
// 0.8.10: every button in its own box (six slots), also with a seventh one, a group, a long option list.
const w4 = { ...wSet, summary: '어느 쪽으로 할까요?', text: '어느 쪽으로 할까요?\n1. 카드만\n2. 계좌만\n3. 둘 다 (추천)\n4. 나중에' }
Object.assign(itemScreens, {
  'v0810-1-bot': { ...longView, version: '0.8.10', focus: 0 },
  'v0810-2-bot-asks0': { ...longView, version: '0.8.10', sessions: calm, focus: 1 },
  'v0810-3-bot-noitems': { ...longView, version: '0.8.10', sessions: orchSessions.filter((x) => x.main), focus: 3 },
  'v0810-4-working': { ...longView, version: '0.8.10', screen: 'convo', active: true, prompt: '로그인 화면 다크 모드도 해 줘', reply: '어디에 맡길지 보고 있어요. 비슷한 세션이 없어 새로 띄울게요.\n', lastTool: 'orca orchestration worker-start', done: undefined, focus: 0 },
  'v0810-4b-working-last': { ...longView, version: '0.8.10', screen: 'convo', active: true, prompt: '로그인 화면 다크 모드도 해 줘', reply: '어디에 맡길지 보고 있어요.\n', done: undefined, focus: 6 },
  'v0810-5-session': { ...sessView, version: '0.8.10', focus: 1 },
  'v0810-5b-session-long': { ...sessView, version: '0.8.10', session: w4, sessions: orchSessions.map((x) => (x.id === 'w1' ? w4 : x)), focus: 3 },
  'v0810-5c-session-long-end': { ...sessView, version: '0.8.10', session: w4, sessions: orchSessions.map((x) => (x.id === 'w1' ? w4 : x)), focus: 7 },
  'v0810-5d-session-plain': { ...sessView, version: '0.8.10', session: { ...wSet, state: 'working', summary: '테스트 실행 중', text: '경계값 테스트를 돌리고 있어요.\n[2/4] 경계값 테스트 작성' }, focus: 0 },
  'v0810-6-set': { ...longView, version: '0.8.10', screen: 'botset', focus: 0 },
  'v0810-7-reader': { ...longView, version: '0.8.10', screen: 'full', page: 1 },
  'v0810-8-group': { ...v074Screens['v4-2-group-blocked'], version: '0.8.10' },
  'v0810-9-toast': { ...longView, version: '0.8.10', toast: '보냈어요', focus: 2 },
  'v0810-9b-banner': { ...longView, version: '0.8.10', banner: { id: 'r', name: 'Research', bot: 'research', botName: 'Research' }, focus: 2 },
})
// What the footer says about buttons out of view: many folders at the top, middle and end.
const manyDirs = { ...base, screen: 'where' as const, session: main, version: '0.8.10', where: { for: 'session' as const, step: 'folder' as const, agents: [], path: '/home/me/projects', parent: '/home/me', dirs: ['api', 'app', 'docs', 'infra', 'mobile', 'relay', 'site', 'tools'].map((name) => ({ name, path: `/home/me/projects/${name}` })), recent: [], roots: ['/home/me'] } }
Object.assign(itemScreens, {
  'more-1-top': { ...manyDirs, focus: 0 },
  'more-2-middle': { ...manyDirs, focus: 6 },
  'more-3-end': { ...manyDirs, focus: 9 },
})
Object.assign(extraScreens, itemScreens)

// What is left of the AI account, in place of the version (`usage-*`). Reset times are relative to now.
const D = 24 * H
const win = (kind: UsageWindow['kind'], left: number, inMs: number, more: Partial<UsageWindow> = {}): UsageWindow => ({ kind, left, minutes: kind === 'session' ? 300 : 10080, resetsAt: now + inMs, applies: true, ...more })
const claudeLeft = (weekly: number): UsageWindow[] => [win('session', 88, 2 * H), win('weekly', weekly, 3 * D), win('model', 0, 3 * D, { model: 'Fable', applies: false })]
const withLeft = (st: AgentSettings, windows: UsageWindow[], at = now): AgentSettings => ({ ...st, usage: { at, windows } })
const codexSet: AgentSettings = { ...settings, model: 'gpt-5.6-luna', modelLabel: 'GPT-5.6-Luna' }
const usageBot: Ui = { ...longView, focus: 0, settings: withLeft(settings, claudeLeft(6)) }
export const usageScreens: Record<string, Ui> = {
  'usage-1-low': usageBot,
  'usage-2-ok': { ...usageBot, settings: withLeft(settings, claudeLeft(62)) },
  'usage-3-codex': { ...usageBot, settings: withLeft(codexSet, [win('session', 95, 2 * H), win('weekly', 43, 2 * D)]) },
  'usage-4-fable': { ...usageBot, settings: withLeft({ ...settings, model: 'fable', modelLabel: 'Fable 5.2' }, claudeLeft(62).map((w) => ({ ...w, applies: true }))) },
  'usage-5-old': { ...usageBot, settings: withLeft(settings, claudeLeft(6), now - 2 * H) },
  'usage-6-none': { ...usageBot, settings },
  'usage-7-working': { ...usageBot, screen: 'convo', session: undefined, active: true, done: undefined, reply: '테스트를 돌리고 있어요', settings: withLeft(codexSet, [win('weekly', 43, 2 * D)]) },
  'usage-8-session': { ...sessView, sessionSettings: { ...withLeft({ ...settings, modelLabel: 'Sonnet 5.5' }, claudeLeft(6)), id: 'w1' } },
  'usage-9-set': { ...usageBot, screen: 'botset' },
  'usage-9b-set-session': { ...sessView, screen: 'botset', focus: 0, sessionSettings: { ...withLeft({ ...settings, modelLabel: 'Sonnet 5.5' }, claudeLeft(6)), id: 'w1' } },
}
Object.assign(extraScreens, usageScreens)
// 1.0.7: a bot or session on a paired PC: that PC's own account, from what it sends the hub (`paired-*`).
const pairedRef = 'pc-1a2b3c4d.glass'
const homePc: MergedPc = { id: 'pc-1a2b3c4d', key: 'main:pc-1a2b3c4d', link: 'main', up: true, name: '집 PC', kind: 'env', state: 'on', bots: [], live: 1, asks: 0 }
const paired: Ui = { ...usageBot, bot: { id: pairedRef, name: 'Glass', remote: true }, settings: undefined, sessionSettings: undefined, pcs: [homePc], pc: homePc.key }
const pairedLeft = (windows: UsageWindow[], at = now) => ({ [pairedRef]: { at, windows } })
const codexLeft = [win('session', 12, 2 * H), win('weekly', 38, 2 * D)]
export const pairedScreens: Record<string, Ui> = {
  'paired-1-limit': { ...paired, remoteLimits: pairedLeft(codexLeft) },
  'paired-2-old': { ...paired, remoteLimits: pairedLeft(codexLeft, now - 2 * H) },
  'paired-3-none': { ...paired, remoteLimits: { [pairedRef]: null } },
  'paired-4-session': { ...sessView, bot: paired.bot, pcs: paired.pcs, pc: paired.pc, settings: undefined, sessionSettings: undefined, remoteLimits: { [`${pairedRef}#w1`]: { at: now, windows: [win('session', 71, 3 * H), win('weekly', 41, 4 * D)] } } },
  'paired-5-set': { ...paired, screen: 'botset', remoteLimits: pairedLeft(codexLeft) },
}
Object.assign(extraScreens, pairedScreens)

// ── The phone page (`?fixture=phone-*&phone=chat|sheet|…`): a conversation as the phone keeps it ────────
// Fictional content only, in the app's language (`&lang=en`: English). `phoneTurns` fills the phone's chat log (main.ts, fixture mode).
const T = (ko: string, en: string): string => (LANG === 'en' ? en : ko)
const pbot: BotCard = { ...glassBot, name: 'Scinco', purpose: T('기본 봇 · 코딩 요청과 워커 세션 관리', 'Default bot · coding requests and sessions'), state: 'working', live: 1, last: T('테스트 41개 모두 통과했어요', 'All 41 tests passed'), updatedAt: now - 12 * 60_000 }
const pbots: BotCard[] = [
  pbot,
  { id: 'deploy', name: T('배포봇', 'Deploy'), purpose: T('staging·운영 배포와 롤백', 'Staging and production deploys'), default: false, state: 'answer', live: 1, asks: 1, last: T('staging 에 올릴까요? 바뀐 파일 3개, 마이그레이션 없음', 'Ship to staging? 3 files changed, no migration'), updatedAt: now - 7 * 60_000 },
  { id: 'research', name: T('리서치', 'Research'), purpose: T('논문을 찾아 3줄로 요약', 'Find papers, summarize in 3 lines'), default: false, state: 'idle', live: 0, last: T('요약 5편 끝. 두 번째 논문이 질문에 가장 가까워요', 'Summarized 5 papers. The second one is closest to your question'), updatedAt: now - 27 * H },
]
const pcard = (key: string, name: string, state: 'on' | 'limited' | 'off', more: Partial<MergedPc> = {}): MergedPc =>
  ({ id: key, key: `main:${key}`, link: 'main', up: state !== 'off', name, kind: key === 'here' ? 'here' : 'client', state, bots: pbots, live: 1, asks: 1, ...more })
const ppcs: MergedPc[] = [
  pcard('here', T('작업용 데스크톱', 'Studio PC'), 'on'),
  pcard('laptop', T('노트북', 'Laptop'), 'limited', { bots: [pbots[0]], live: 0, asks: 0 }),
  pcard('server', T('홈 서버', 'Home server'), 'off', { bots: [], live: 0, asks: 0, lastSeen: now - 5 * H }),
]
const psessions = sortSessions([
  { id: 'main', name: 'Scinco', state: 'working', summary: T('빌드 중', 'Building'), main: true },
  { id: 'w1', name: T('결제 모듈', 'Payments'), state: 'answer', summary: T('재시도는 몇 번으로 할까요?', 'How many retries?') },
])
const pmain = psessions.find((x) => x.main)!
const pbase: Ui = { ...base, screen: 'result', sessions: psessions, session: pmain, bot: { id: 'glass', name: 'Scinco', default: true }, bots: pbots, pcs: ppcs, pc: 'main:here',
  settings: { ...settings, modelLabel: 'Opus 5.5' } }
const code = [
  "import { useState } from 'react'",
  '',
  'export function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {',
  '  const [shown, setShown] = useState(false)',
  '  return (',
  '    <div className="password-field">',
  "      <input type={shown ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete=\"current-password\" />",
  `      <button type="button" aria-pressed={shown} onClick={() => setShown((s) => !s)}>{shown ? '${T('숨기기', 'Hide')}' : '${T('보기', 'Show')}'}</button>`,
  '    </div>',
  '  )',
  '}',
].join('\n')
const turn = (id: string, prompt: string, ago: number, text: string, more: Partial<ChatTurn> = {}): ChatTurn =>
  ({ id, prompt, at: now - ago, status: 'completed', text, files: [], tests: null, parts: [], loaded: true, ...more })
const history: ChatTurn[] = [
  turn('t0', T('README 의 설치 절차 세 줄로 줄여 줘', 'Cut the README install steps to three lines'), 26 * H, T('설치 절차를 세 줄로 줄였어요.\n\n1. `npm ci` 로 의존성을 설치해요\n2. `.env.example` 을 `.env` 로 복사해요\n3. `npm run dev` 로 띄워요', 'The install steps are three lines now.\n\n1. `npm ci` installs the dependencies\n2. Copy `.env.example` to `.env`\n3. `npm run dev` starts it'), { files: ['README.md'] }),
  turn('t1', T('로그인 폼에 비밀번호 보기 버튼 추가해 줘', 'Add a show-password button to the login form'), 40 * 60_000, [
    T('비밀번호 칸 오른쪽에 **보기** 버튼을 넣었어요. 누르면 글자가 보이고, 다시 누르면 숨겨져요.', 'The password field has a **Show** button on its right now. One tap shows the letters, another hides them.'),
    '',
    T('바꾼 점:', 'What changed:'),
    T('- `PasswordField` 컴포넌트를 새로 만들었어요', '- A new `PasswordField` component'),
    T('- 버튼에 `aria-pressed` 를 달아 화면 읽기 프로그램도 상태를 알 수 있어요', '- The button has `aria-pressed`, so screen readers know its state'),
    T('- 로그인·회원가입 두 화면에서 같이 써요', '- Both the login and the sign-up screen use it'),
    '',
    '```tsx',
    code,
    '```',
    '',
    T('브라우저 자동완성은 그대로 동작해요.', 'Browser autofill still works.'),
  ].join('\n'), {
    files: ['src/components/PasswordField.tsx', 'src/pages/Login.tsx', 'src/pages/Signup.tsx'],
    parts: [{ k: 'tool', text: 'Read src/pages/Login.tsx' }, { k: 'tool', text: 'Edit src/components/PasswordField.tsx' }, { k: 'tool', text: 'Bash npm run lint' }],
  }),
  turn('t2', T('(Scinco 알림)', '(Scinco notice)'), 25 * 60_000, T('결제 모듈 세션이 재시도 횟수를 묻고 있어요. README 정리는 끝났어요.', 'The Payments session asks how many retries. The README cleanup is done.')),
  turn('t3', T('테스트도 돌려 줘', 'Run the tests too'), 12 * 60_000, T('테스트 41개 모두 통과했어요. 실패는 없고, 바뀐 파일 3개는 아직 커밋 전이에요.\n\n1. 커밋 메시지는 "로그인: 비밀번호 보기 버튼" 으로 할게요\n2. PR 은 리뷰봇이 본 뒤에 올려요', 'All 41 tests passed. Nothing failed, and the 3 changed files are not committed yet.\n\n1. The commit message will be "Login: show-password button"\n2. The PR goes up after the review bot has looked'), {
    tests: { passed: 41, failed: 0 }, parts: [{ k: 'tool', text: 'Bash npm test' }, { k: 'tool', text: 'Bash npm run lint' }],
  }),
]
const running = (parts: ChatTurn['parts']): ChatTurn => ({ id: 't4', prompt: T('커밋하고 PR 올려 줘. 제목은 한국어로', 'Commit and open a PR. Keep the title short'), at: now - 2 * 60_000, status: 'running', text: '', files: [], tests: null, parts, loaded: false })
const permission = { id: 'p1', summary: T('dist 폴더를 지우고 다시 빌드할까요?', 'Delete the dist folder and build again?'), command: 'rm -rf dist && npm run build', choices: ['once', 'deny'] }
const question = { id: 'q2', summary: T('PR 을 어디로 올릴까요?', 'Where should the PR go?'), choices: ['once', 'deny'], options: [T('main 으로 바로 PR', 'A PR to main'), T('release/0.9 브랜치로 PR', 'A PR to the release/0.9 branch'), T('오늘은 커밋만 하고 PR 은 보류', 'Only commit today, no PR yet')], recommended: 0 }
export const phoneScreens: Record<string, Ui> = {
  'phone-1-chat': { ...pbase },
  'phone-2-streaming': { ...pbase, screen: 'convo', active: true, lastTool: 'Bash git status', reply: '' },
  'phone-3-approval': { ...pbase, screen: 'convo', active: true, approval: permission },
  'phone-4-question': { ...pbase, screen: 'convo', active: true, approval: question },
  'phone-5-empty': { ...pbase, sessions: [glass] },
  // 작업 현황 (phoneStatus): one session asks, one works, three are done.
  'phone-6-status': { ...pbase, sessions: orchSessions },
}
// 1.0.8: 이 PC 의 설정 on a paired PC: the switch for its limits (`phone-7-limits-*&phone=settings`).
const homeRef = 'pc-1a2b3c4d'
const homeBots: BotCard[] = [
  { id: `${homeRef}.butler`, name: T('집사', 'Butler'), purpose: T('집 PC 정리와 백업', 'Tidies and backs up the home PC'), default: false, remote: true, state: 'idle', live: 0, last: T('백업 끝났어요', 'The backup is done'), updatedAt: now - 40 * 60_000 },
  { id: `${homeRef}.writer`, name: 'Writer', purpose: T('블로그 초안', 'Blog drafts'), default: false, remote: true, state: 'working', live: 1, last: T('두 번째 글을 쓰는 중', 'Writing the second post'), updatedAt: now - 3 * 60_000 },
]
const homeCard = pcard(homeRef, T('집 PC', 'Home PC'), 'on', { kind: 'env', bots: homeBots, live: 1, asks: 0 })
const onHome = (sw: LimitSwitch, read = sw.on): Ui => ({
  ...pbase, bot: { id: homeBots[0].id, name: homeBots[0].name, remote: true }, bots: homeBots, pcs: [ppcs[0], homeCard, ppcs[1], ppcs[2]], pc: homeCard.key,
  settings: undefined, sessions: [], pcLimits: { [homeCard.key]: sw },
  remoteLimits: read ? { [homeBots[0].id]: { at: now - 4 * 60_000, windows: [win('session', 71, 3 * H), win('weekly', 41, 4 * D)] } } : {},
})
Object.assign(phoneScreens, {
  'phone-7-limits-on': onHome({ id: homeRef, on: true }),
  // Just turned on again: the switch stays, its limits come with that PC's next round.
  'phone-7b-limits-just-on': onHome({ id: homeRef, on: true }, false),
  'phone-8-limits-off': onHome({ id: homeRef, on: false, since: now - 20 * 60_000, pc: 'stopped', at: now - 3 * 60_000 }),
  'phone-9-limits-sends': onHome({ id: homeRef, on: false, since: now - 20 * 60_000, pc: 'sends', at: now - 60_000 }),
  'phone-9b-limits-just-off': onHome({ id: homeRef, on: false, since: now - 60_000 }),
  // Off for hours and nothing from that PC (asleep, or a PC that was still sending went quiet).
  'phone-9c-limits-quiet': onHome({ id: homeRef, on: false, since: now - 3 * H }),
})
// PC·봇 바꾸기 as PC › 봇 (`phone-1x-switch-*&phone=sheet`): the bots under their PC, groups of sessions last.
const elsewhere: BotCard = { ...groupCards[2], name: T('다른 곳에서 시작된 세션', 'Sessions started elsewhere'), purpose: T('목록에 없는 봇이 띄운 이 서버의 세션', 'Sessions on this server from a bot not in the list'), last: '' }
const hereBots = [pbots[0], elsewhere, pbots[1], pbots[2]]
const homeGroup: BotCard = { id: homeRef, name: T('집 PC 세션', 'Home PC sessions'), purpose: T('집 PC 에서 도는 모든 세션', 'Every session running on the home PC'), default: false, remote: true, group: true, state: 'working', live: 1, past: 4, last: '' }
const switchPcs: MergedPc[] = [
  { ...ppcs[0], bots: hereBots },
  { ...homeCard, bots: [...homeBots, homeGroup] },
  ppcs[1],
  { ...ppcs[2], bots: [] },
  pcard('nas', 'NAS', 'off', { kind: 'ssh', up: false, bots: [{ ...pbots[2], id: 'nas.backup', name: T('백업', 'Backup'), state: 'idle', live: 0, asks: 0 }], live: 0, asks: 0, lastSeen: now - 26 * H }),
]
const longBots: BotCard[] = [
  { ...pbots[0], name: '결제·정산 백엔드 리팩터링을 맡은 봇' },
  ...['문서', '테스트', '배포', '리뷰', '번역', '디자인 시안 정리', '데이터 백업과 복구 점검'].map((name, i): BotCard => ({ id: `b${i}`, name, purpose: '', default: false, state: i === 1 ? 'answer' : i === 2 ? 'working' : 'idle', live: i === 2 ? 2 : 0, asks: i === 1 ? 1 : 0, last: '' })),
  elsewhere,
]
Object.assign(phoneScreens, {
  'phone-10-switch-one': { ...pbase, bots: hereBots, pcs: [{ ...ppcs[0], bots: hereBots }] },
  'phone-11-switch-pcs': { ...pbase, bots: hereBots, pcs: switchPcs },
  'phone-12-switch-long': {
    ...pbase, bot: { id: 'glass', name: longBots[0].name, default: true }, bots: longBots,
    pcs: [{ ...ppcs[0], name: '작업용 데스크톱 (거실 책상 위의 큰 컴퓨터)', bots: longBots }, { ...homeCard, name: '부모님 댁 거실 미니 PC (원격 지원용)', bots: [...homeBots, homeGroup] }, ppcs[1], ppcs[2]],
  },
})
export const phoneTurns: Record<string, ChatTurn[]> = {
  'phone-1-chat': history,
  'phone-2-streaming': [...history, running([
    { k: 'text', text: T('바뀐 파일 3개를 한 커밋으로 묶을게요.\n\n- 커밋: `로그인: 비밀번호 보기 버튼`\n- 브랜치: `feat/password-toggle`', 'The 3 changed files go into one commit.\n\n- Commit: `Login: show-password button`\n- Branch: `feat/password-toggle`') },
    { k: 'tool', text: 'Bash git add -A' },
    { k: 'tool', text: T('Bash git commit -m "로그인: 비밀번호 보기 버튼"', 'Bash git commit -m "Login: show-password button"') },
    { k: 'text', text: T('커밋했어요. 이제 PR 본문을 쓰고 있어요', 'Committed. Now writing the PR description') },
  ])],
  'phone-3-approval': [...history, running([{ k: 'text', text: T('빌드 결과물이 오래돼서 지우고 다시 만들어야 해요.', 'The build output is old: it has to be deleted and built again.') }, { k: 'ask', ask: permission }])],
  'phone-4-question': [...history, running([{ k: 'text', text: T('커밋했어요 (a1b2c3d).', 'Committed (a1b2c3d).') }, { k: 'tool', text: 'Bash git push -u origin feat/password-toggle' }, { k: 'ask', ask: question }])],
  'phone-5-empty': [],
  'phone-6-status': history,
}
/** 작업 현황 for `phone-6-status` (as bridge/src/status.ts builds it from orchSessions for the bot Scinco). */
export const phoneStatus: BotStatus = {
  lines: ['■ Scinco: 쉬는 중', '● 결제 모듈: 재시도는 몇 번으로 할까요?', '○ 작업 중 1: 입력 검증', '■ 완료 3 (최근: README 정리)'],
  counts: { answer: 1, working: 1, done: 3 },
  at: now - 60_000,
}
