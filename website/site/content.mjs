// Homepage copy, Korean (default, /) and English (/en/). `b` is theme/brand.json.
// Screens are the app's own renderer in the simulator with fictional content (public/screens).

export const TOOLS = [
  // [name, status] — status: now | soon | later (the owner's priority order)
  ['Orca', 'now'],
  ['VS Code', 'soon'],
  ['Claude Code', 'soon'],
  ['OpenAI Codex', 'soon'],
  ['Cursor', 'later'],
  ['Antigravity', 'later'],
  ['Windsurf', 'later'],
  ['OpenCode', 'later'],
  ['JetBrains', 'later'],
  ['Zed', 'later'],
  ['Gemini CLI', 'later'],
  ['Neovim', 'later'],
]

export function copy(b) {
  const ko = {
    lang: 'ko',
    locale: 'ko_KR',
    path: '/',
    other: { href: '/en/', label: 'English', short: 'EN' },
    title: `${b.name} (${b.nameKo}) — ${b.tagline.ko}`,
    description: `${b.name}는 스마트 안경에서 시작하는 원격 개발 인터페이스예요. Even Realities G2 안경으로 내 PC의 AI 코딩 에이전트를 보고, 승인하고, 지시하세요. 무료, 오픈 소스.`,
    skip: '본문으로 건너뛰기',
    nav: { how: '작동 방식', features: '기능', tools: '지원 도구', open: '무료·오픈 소스', security: '보안', faq: 'FAQ', docs: '문서' },
    hero: {
      eyebrow: '스마트 안경에서 시작하는 원격 개발 인터페이스',
      title: b.tagline.ko,
      lead: `Even Realities G2 안경으로 내 PC의 AI 코딩 에이전트와 IDE를 이어 가세요. 상태를 보고, 승인하고, 말로 지시해요. 걷다가도, 손이 바빠도.`,
      say: `“${b.wake.ko}, 테스트 돌려 줘”`,
      cta: '무료로 시작하기',
      cta2: '문서 보기',
      note: '무료 · 오픈 소스 · 내 PC에서 실행',
      alt: '안경 화면: 신코 완료. "g2-glasses 테스트 돌려줘"에 "테스트 66개 모두 통과했어요. 실패는 없고, 바뀐 파일 2개는 아직 커밋 전이에요. 커밋할까요?"라는 답과 말하기, 세션 3, 전체 보기, 모델·노력 버튼',
    },
    how: {
      title: '세 단계면 됩니다',
      steps: [
        ['PC에 브리지 설치', `명령 한 줄로 내 PC에 ${b.name} 브리지를 설치해요. 에이전트는 내 PC에서, 내 AI 계정으로 돌아요.`],
        ['6자리 코드로 연결', 'PC에 뜬 6자리 코드를 폰의 Even 앱에서 입력하면 안경과 PC가 연결돼요. 코드는 5분 동안 한 번만 쓸 수 있어요.'],
        ['말하기', `안경 터치패드를 길게 누르거나 “${b.wake.ko}”라고 부르고 말하세요. 답은 안경에 떠요.`],
      ],
    },
    featuresTitle: '안경 하나로 하는 일',
    features: [
      ['chat', '말로 시키면, 안경에 답이 옵니다', '“테스트 돌려 줘” 한마디에 PC의 에이전트가 테스트를 돌리고 결과를 안경에 띄워요. 긴 답은 페이지로 넘겨 봐요.',
        '안경 화면: 테스트 66개 모두 통과했다는 답과 커밋할지 묻는 질문'],
      ['speak', '말하는 동안 바로 받아 적어요', '말하는 대로 글자가 실시간으로 떠요. 다 말했으면 확인하고 보내기. 잘못 들었으면 다시 말하면 돼요.',
        '안경 화면: 음성 입력 중, 말한 내용이 실시간으로 표시됨'],
      ['choice', '고르기만 하면 됩니다', '에이전트가 결정을 물으면 번호 버튼이 떠요. 스와이프로 옮기고 탭으로 선택. push, 배포, 삭제 같은 위험한 선택은 두 번 눌러야 해요.',
        '안경 화면: PR 리뷰 코멘트를 어떻게 할지 묻는 질문과 번호 선택지 4개, 기타·말로 답하기'],
      ['sessions', '모든 작업을 한눈에', '● 답변 필요, ○ 작업 중, ■ 끝남. 에이전트가 띄운 세션을 상태별로 보고, 새 세션도 말 한마디로 시작해요.',
        '안경 화면: 세션 목록, 답변 필요·작업 중·끝남 상태 표시'],
      ['session', '세션에 바로 지시하기', '세션을 열어 진행 상황을 보고 직접 지시하거나, 봇에게 물어보거나, 세션을 끌 수 있어요.',
        '안경 화면: 로그인 버그 세션, 작업 중, 직접 지시·신코에게 묻기·세션 끄기·전체 보기 버튼'],
      ['bots', '여러 봇을 오가며', '배포봇, 리뷰봇… 봇마다 자기 폴더와 규칙을 갖고 따로 일해요. 봇마다 상태와 세션 수를 한눈에 보고 바로 옮겨 가요.',
        '안경 화면: 봇 3개 목록, 완료·답변 필요·작업 중 상태'],
      ['model', '모델과 노력도 안경에서', '모델과 노력(low부터 max까지)을 안경에서 바로 바꿔요. 다음 답부터 적용돼요.',
        '안경 화면: 모델·노력 선택 목록'],
    ],
    extras: [
      ['내 PC, 내 AI 계정', '에이전트는 내 PC에서 내 AI 구독으로 돌아요. 코드는 내 PC와 내 AI 계정 밖으로 나가지 않아요.'],
      ['기기마다 따로 토큰', '연결한 기기마다 자기 토큰을 받고, 언제든 끊을 수 있어요. 틀린 코드·토큰이 반복되면 잠겨요.'],
      ['폰 브라우저에서도', '안경이 없을 때는 폰 브라우저에서 같은 봇과 이야기할 수 있어요.'],
    ],
    tools: {
      title: '지원 도구',
      lead: '지금은 Orca에서 도는 에이전트와 연결돼요. 다른 도구도 차례로 붙입니다.',
      badges: { now: '지금', soon: '곧', later: '예정' },
      legend: '지금: 사용 가능 · 곧: 다음 차례 · 예정: 계획에 있음',
    },
    open: {
      title: '무료, 그리고 오픈 소스',
      lead: '돈 걱정 없이 쓰고, 코드를 직접 보고 믿을 수 있게.',
      free: ['핵심 기능은 계속 무료', ['로컬 연결', 'IDE·에이전트 연동', '알림', '승인과 명령']],
      oss: ['코드는 GitHub에 공개', ['브리지, 안경 앱, 릴레이 코드 공개 (MIT 라이선스)', 'GitHub 이슈로 버그 신고와 제안', '기여 안내와 설치 문서', '보안 문제는 따로 비공개로 신고']],
      github: 'GitHub',
      githubSoon: 'GitHub (곧 공개)',
      contribute: '기여하기',
      note: 'AI 사용료는 내 AI 계정 기준이에요: 에이전트는 이미 쓰고 있는 내 계정(예: Claude 구독)으로 돌아요.',
    },
    security: {
      title: '보안과 개인정보',
      lead: `${b.name}는 처음부터 “내 것은 내 PC에”를 원칙으로 만들었어요.`,
      items: [
        ['내 PC에서 돌아요', '에이전트, 코드, 대화는 내 PC와 내 AI 계정에만 있어요. 저희 서버에서 코드를 돌리지 않아요.'],
        ['내 토큰, 내 기기', '기기마다 따로 토큰을 받고, PC는 토큰의 해시만 저장해요. 연결 코드는 PC나 이미 연결된 기기에서만 만들 수 있어요.'],
        ['잠금과 해제', '틀린 코드 5번, 틀린 토큰 10번이면 그 주소는 15분 잠겨요. 잃어버린 기기는 바로 끊으면 그 즉시 막혀요.'],
        ['대화와 코드는 저장하지 않아요', '대화, 코드, 음성은 저희 서버에 남지 않아요. 선택 기능인 릴레이는 PC를 찾아가는 연결 정보만 갖고, 지나가는 내용은 기록하지 않아요. 추적기도, 분석 도구도 없어요.'],
      ],
      more: '보안 모델 자세히 보기',
    },
    faq: {
      title: '자주 묻는 질문',
      items: [
        ['어떤 안경이 필요한가요?', 'Even Realities G2 안경과 폰의 Even 앱(iPhone 또는 Android)이 필요해요. Scinco는 Even Hub에서 설치해요.'],
        ['PC는 무엇이 필요한가요?', '지금은 macOS 또는 Linux와 Orca가 필요해요. Windows는 준비 중이에요. 에이전트는 내 AI 계정(예: Claude 구독)으로 돌아요.'],
        ['PC가 꺼져 있으면요?', '에이전트가 내 PC에서 돌기 때문에 PC가 켜져 있고 인터넷에 연결돼 있어야 해요. PC가 다시 켜지면 브리지가 스스로 다시 연결돼요.'],
        ['정말 무료인가요?', '네. 로컬 연결, IDE·에이전트 연동, 알림, 승인과 명령 같은 핵심 기능은 앞으로도 무료예요. 결제 기능은 없어요.'],
        ['AI 사용료는요?', `${b.name}는 이미 쓰고 있는 내 AI 계정으로 에이전트를 돌려요. AI 사용량은 그 계정 기준이에요.`],
        ['웨이크 워드는 늘 듣고 있나요?', `“${b.wake.ko}”는 기본으로 꺼져 있어요. 켜면 폰 안에서만 처리하고, 부른 뒤에 한 말만 내 PC로 가요. 앱이 열려 있을 때만 동작해요.`],
        ['한국어 말고 영어도 되나요?', '네. 앱과 음성 인식 모두 한국어와 영어를 지원해요.'],
        ['오픈 소스인가요?', '네, 코드를 GitHub에 공개해요. MIT 라이선스예요. 버그와 제안은 GitHub 이슈로 받아요.'],
        ['다른 안경이나 폰, 워치에서도 되나요?', '지금은 Even Realities G2가 먼저예요. 모바일, 웹, 스마트워치, 다른 회사의 안경은 다음 단계로 보고 있어요.'],
      ],
    },
    footer: {
      docs: '문서',
      contact: '문의',
      privacy: '개인정보',
      disclaimer: `${b.name}는 Even Realities 및 각 도구 제작사와 관계없는 독립 앱입니다. 상표는 각 소유자의 것입니다.`,
    },
  }

  const en = {
    lang: 'en',
    locale: 'en_US',
    path: '/en/',
    other: { href: '/', label: '한국어', short: 'KO' },
    title: `${b.name} — ${b.tagline.en}`,
    description: `${b.name} is a remote development interface that starts with smart glasses: check, approve and instruct the AI coding agents on your own PC from Even Realities G2. Free and open source.`,
    skip: 'Skip to content',
    nav: { how: 'How it works', features: 'Features', tools: 'Tools', open: 'Free & open source', security: 'Security', faq: 'FAQ', docs: 'Docs' },
    hero: {
      eyebrow: 'A remote development interface, starting with smart glasses',
      title: b.tagline.en,
      lead: `Stay with the AI coding agents and the IDE on your own PC from your Even Realities G2 glasses. See their status, approve, and give instructions by voice, while you walk, cook or carry the kid.`,
      say: `“${b.wake.en}, run the tests”`,
      cta: 'Get started free',
      cta2: 'Read the docs',
      note: 'Free · open source · runs on your PC',
      alt: 'Glasses screen: 신코 (Scinco), done. For "run the g2-glasses tests" the answer says all 66 tests passed and the two changed files are not committed yet, asking whether to commit; buttons Speak, Sessions 3, Full view, Model & effort',
    },
    how: {
      title: 'Three steps',
      steps: [
        ['Install the bridge on your PC', `One command installs the ${b.name} bridge. Your agents run on your PC, on your own AI account.`],
        ['Pair with a 6-digit code', 'Enter the 6-digit code your PC shows in the Even app on your phone. A code works once, for 5 minutes.'],
        ['Talk', `Press and hold the touchpad or say “${b.wake.en}”, then speak. Answers appear on your glasses.`],
      ],
    },
    featuresTitle: 'What you can do from your glasses',
    features: [
      ['chat', 'Say it, and the answer shows up on your glasses', '“Run the tests” — the agent on your PC runs them and puts the result on your glasses. Long answers page through.',
        'Glasses screen: all 66 tests passed, asking whether to commit'],
      ['speak', 'Live speech-to-text', 'Your words appear as you speak. Check them and send, or just say it again.',
        'Glasses screen: voice input with the live transcript'],
      ['choice', 'Just pick a number', 'When an agent needs a decision, numbered buttons appear. Swipe to move, tap to pick. Risky choices like push, deploy or delete need a second tap.',
        'Glasses screen: a question about PR review comments with four numbered options and "Other: answer by voice"'],
      ['sessions', 'All your sessions at a glance', '● needs an answer, ○ working, ■ done. See every session your agent started and start a new one with a sentence.',
        'Glasses screen: session list with needs-answer, working and done states'],
      ['session', 'Instruct a session directly', 'Open a session to see its progress, give it instructions directly, ask your bot about it, or stop it.',
        'Glasses screen: a login-bug session, working, with Direct instruction, Ask Scinco, Stop session and Full view buttons'],
      ['bots', 'Several bots', 'A deploy bot, a review bot… each bot has its own folder and rules. See every bot’s state and sessions and jump between them.',
        'Glasses screen: a list of three bots in done, needs-answer and working states'],
      ['model', 'Model and effort from your glasses', 'Switch the model and the effort (low to max) right on the glasses. It applies from the next answer.',
        'Glasses screen: the model and effort picker'],
    ],
    extras: [
      ['Your PC, your AI account', 'Agents run on your PC with your own AI subscription. Your code goes nowhere but your PC and your AI account.'],
      ['A token per device', 'Every paired device gets its own token you can revoke anytime. Repeated wrong codes or tokens lock the caller out.'],
      ['Also in a phone browser', 'No glasses at hand? Talk to the same bots from your phone’s browser.'],
    ],
    tools: {
      title: 'Supported tools',
      lead: 'Scinco works with agents running in Orca today. More tools are coming, in this order.',
      badges: { now: 'Now', soon: 'Next', later: 'Planned' },
      legend: 'Now: available · Next: coming soon · Planned: on the roadmap',
    },
    open: {
      title: 'Free, and open source',
      lead: 'Use it without thinking about money, and read the code you trust.',
      free: ['The core stays free', ['Local connection', 'IDE and agent integrations', 'Notifications', 'Approvals and commands']],
      oss: ['The code is on GitHub', ['Bridge, glasses app and relay in the open (MIT license)', 'Bugs and ideas via GitHub issues', 'Contributing guide and install docs', 'Security issues reported privately']],
      github: 'GitHub',
      githubSoon: 'GitHub (coming soon)',
      contribute: 'Contribute',
      note: 'AI usage is on your own AI account: your agents run on the account you already have (for example a Claude subscription).',
    },
    security: {
      title: 'Security & privacy',
      lead: `${b.name} is built on one rule: your stuff stays on your PC.`,
      items: [
        ['Runs on your PC', 'Agents, code and conversations live on your PC and your AI account. We never run your code on our servers.'],
        ['Your token, your devices', 'Every device gets its own token; your PC stores only a hash. Pairing codes can only be made on your PC or an already paired device.'],
        ['Lockouts and revocation', '5 wrong codes or 10 wrong tokens lock that address out for 15 minutes. Revoke a lost device and it is blocked at once.'],
        ['We don’t keep your conversations or code', 'Conversations, code and voice never land on our servers. The optional relay only keeps the routing info to reach your PC and logs nothing that passes through. No trackers, no analytics.'],
      ],
      more: 'Read the security model',
    },
    faq: {
      title: 'FAQ',
      items: [
        ['Which glasses do I need?', 'Even Realities G2 and the Even app on your phone (iPhone or Android). You install Scinco from Even Hub.'],
        ['What do I need on my PC?', 'macOS or Linux with Orca, for now. Windows is in progress. Agents run on your own AI account (for example a Claude subscription).'],
        ['What if my PC is off?', 'Your agents run on your PC, so it has to be on and online. When it comes back, the bridge reconnects by itself.'],
        ['Is it really free?', 'Yes. The core (local connection, IDE and agent integrations, notifications, approvals and commands) stays free. There is nothing to pay for.'],
        ['What about AI usage?', `${b.name} runs your agents on the AI account you already have; usage counts against that account.`],
        ['Is the wake word always listening?', `“${b.wake.en}” is off by default. When on, it is processed on your phone only, and only what you say after it goes to your PC. It works while the app is open.`],
        ['Does it work in English?', 'Yes. The app and speech recognition support both English and Korean.'],
        ['Is it open source?', 'Yes, the code is published on GitHub. It is MIT licensed. Bugs and ideas go to GitHub issues.'],
        ['Other glasses, phones or watches?', 'Even Realities G2 comes first. Mobile, web, smartwatches and other vendors’ glasses are next on the list.'],
      ],
    },
    footer: {
      docs: 'Docs',
      contact: 'Contact',
      privacy: 'Privacy',
      disclaimer: `${b.name} is an independent app, not affiliated with Even Realities or the makers of the tools listed. Trademarks belong to their owners.`,
    },
  }
  return { ko: { ...ko, ...more(b).ko }, en: { ...en, ...more(b).en } }
}

// Sections of the orca.dev-inspired layout (announcement pill, trio, live demo, dev-loop tabs, comparison, final CTA)
// and the glasses demo scripts. Demo frames: head / right (top line), body lines, buttons (right column) or list
// (full width), focus (index), hint (bottom line), ms (how long the frame stays), type (type the last body line),
// bar (progress 0..1 animated to), level (voice level bars).
function more(b) {
  const ko = {
    pill: { tag: '새 소식', text: '여러 봇을 안경에서 오가요', href: 'changelog/' },
    heroNote: '무료 · 오픈 소스 · macOS · Linux',
    demo: {
      label: '안경 화면 데모',
      tabs: [
        ['talk', '말로 시키기'],
        ['choose', '고르기'],
        ['sessions', '세션 보기'],
      ],
      scripts: {
        talk: [
          { head: '● 신코  듣는 중', body: ['my-app 테스트 돌리고', '실패하면 고쳐 줘'], type: true, level: true, buttons: ['다 말했어요', '다시 말하기'], focus: 0, hint: '● 보내기  ●● 취소', ms: 3200 },
          { head: '○ 신코  작업 중', right: '테스트 42/66', body: ['테스트를 돌리는 중이에요.', '실패 1개: parser.spec.ts'], bar: 0.64, buttons: ['직접 지시', '전체 보기'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 2600 },
          { head: '○ 신코  작업 중', right: '고치는 중', body: ['parser.spec.ts 의 날짜 비교를', '고쳤어요. 다시 돌려요.'], bar: 0.9, buttons: ['직접 지시', '전체 보기'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 2400 },
          { head: '■ 신코  완료', body: ['테스트 66개 모두 통과했어요.', '바뀐 파일 2개는 아직 커밋 전이에요.', '커밋할까요?'], type: true, buttons: ['말하기', '세션 3 ●', '전체 보기', '모델·노력'], focus: 0, hint: '▲▼ 이동  ● 선택  ●● 나가기', ms: 4200 },
        ],
        choose: [
          { head: '● 신코  답변 필요', right: '선택지 1/1', body: ['PR #42 리뷰 코멘트를 어떻게 할까요?'], list: ['1 3개 모두 반영하고 테스트 (추천)', '2 이름 바꾸기만 반영', '3 반영 안 하고 답글만', '기타 · 말로 답하기'], focus: 0, hint: '▲▼ 이동  ● 선택  ●● 뒤로', ms: 1600 },
          { head: '● 신코  답변 필요', right: '선택지 1/1', body: ['PR #42 리뷰 코멘트를 어떻게 할까요?'], list: ['1 3개 모두 반영하고 테스트 (추천)', '2 이름 바꾸기만 반영', '3 반영 안 하고 답글만', '기타 · 말로 답하기'], focus: 1, hint: '▲▼ 이동  ● 선택  ●● 뒤로', ms: 1100 },
          { head: '● 신코  답변 필요', right: '선택지 1/1', body: ['PR #42 리뷰 코멘트를 어떻게 할까요?'], list: ['1 3개 모두 반영하고 테스트 (추천)', '2 이름 바꾸기만 반영', '3 반영 안 하고 답글만', '기타 · 말로 답하기'], focus: 0, hint: '● 선택했어요', ms: 1300 },
          { head: '○ 신코  작업 중', right: 'PR #42', body: ['코멘트 3개를 반영하고 있어요.', '끝나면 테스트까지 돌릴게요.'], bar: 0.35, buttons: ['직접 지시', '전체 보기'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 3600 },
        ],
        sessions: [
          { head: '◁ 신코  세션', right: '●1 ○2 ■1', list: ['+ 새 세션', '● 배포 준비  staging 에 올릴까요?', '○ 로그인 버그  3/4 단계', '○ 리뷰 PR #42  코멘트 반영 중', '■ 테스트  66개 통과'], focus: 1, hint: '▲▼ 이동  ● 열기  ●● 신코로', ms: 2000 },
          { head: '◁ 신코  세션', right: '●1 ○2 ■1', list: ['+ 새 세션', '● 배포 준비  staging 에 올릴까요?', '○ 로그인 버그  3/4 단계', '○ 리뷰 PR #42  코멘트 반영 중', '■ 테스트  66개 통과'], focus: 2, hint: '▲▼ 이동  ● 열기  ●● 신코로', ms: 1400 },
          { head: '◁ ○ 로그인 버그', right: '작업 중', body: ['auth.ts 토큰 만료 검사를 고쳤어요.', '실패하면 로그인 화면으로 보내요.', '파일 2개, +18 -6'], bar: 0.75, buttons: ['직접 지시', '신코에게 묻기', '세션 끄기', '전체 보기'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 직접 지시', ms: 4200 },
        ],
      },
    },
    trio: [
      ['내 PC에서, 내 계정으로', '에이전트는 내 PC에서 내 AI 구독으로 돌아요. 코드는 밖으로 나가지 않아요.'],
      ['손은 자유롭게', '길게 누르거나 “' + b.wake.ko + '”. 답은 안경에, 고르기는 탭 한 번.'],
      ['위험한 일은 두 번', 'push, 배포, 삭제 같은 선택은 두 번 눌러야 실행돼요.'],
    ],
    loop: { title: '개발 루프를 안경으로', lead: '화면 앞에 없어도 에이전트와 하던 일을 이어 가요.' },
    agents: { title: '쓰던 에이전트 그대로', lead: '새 계정도, 새 구독도 필요 없어요. 내 PC의 도구에 붙어요.' },
    bento: { title: '보안은 기본값', lead: `${b.name}는 처음부터 “내 것은 내 PC에”를 원칙으로 만들었어요.` },
    compare: {
      title: '안경을 위해 만들었어요',
      lead: '노트북을 여는 것도, 폰으로 원격 접속하는 것도 걸으면서는 어렵죠.',
      cols: ['', b.name, '폰 원격 접속', '노트북 열기'],
      rows: [
        ['손을 쓰지 않고 지시', 1, 0, 0],
        ['걸으면서 상태 확인', 1, 0.5, 0],
        ['결정은 번호 버튼 하나', 1, 0, 0],
        ['위험한 선택은 두 번 확인', 1, 0, 0],
      ],
      partial: '일부',
    },
    final: { title: '신코와 시작하기', lead: '무료, 오픈 소스. 설치는 명령 한 줄, 연결은 6자리 코드면 돼요.', cta: '시작하기', cta2: '문서 보기' },
    cols: {
      product: ['제품', [['기능', '#features'], ['지원 도구', '#tools'], ['보안', '#security'], ['FAQ', '#faq']]],
      docs: ['문서', [['시작하기', 'start/requirements/'], ['안경 조작', 'glasses/gestures/'], ['보안 모델', 'security/'], ['변경 기록', 'changelog/']]],
      community: ['커뮤니티', [['기여하기', 'contributing/'], ['개인정보 처리방침', '/privacy'], ['이용 약관', '/terms']]],
    },
    soon: '곧 공개',
  }
  const en = {
    pill: { tag: 'New', text: 'Switch between bots from your glasses', href: 'changelog/' },
    heroNote: 'Free · open source · macOS · Linux',
    demo: {
      label: 'Glasses screen demo (the app shown in Korean)',
      tabs: [
        ['talk', 'Say it'],
        ['choose', 'Pick one'],
        ['sessions', 'Sessions'],
      ],
      scripts: {
        talk: [
          { head: '● Scinco  listening', body: ['Run the my-app tests and', 'fix anything that fails'], type: true, level: true, buttons: ['Done speaking', 'Say again'], focus: 0, hint: '● send  ●● cancel', ms: 3200 },
          { head: '○ Scinco  working', right: 'tests 42/66', body: ['Running the tests.', '1 failing: parser.spec.ts'], bar: 0.64, buttons: ['Instruct', 'Full view'], focus: 0, hint: '▲▼ move  ● select  hold: speak', ms: 2600 },
          { head: '○ Scinco  working', right: 'fixing', body: ['Fixed the date compare in', 'parser.spec.ts. Running again.'], bar: 0.9, buttons: ['Instruct', 'Full view'], focus: 0, hint: '▲▼ move  ● select  hold: speak', ms: 2400 },
          { head: '■ Scinco  done', body: ['All 66 tests pass.', '2 changed files are not committed yet.', 'Commit them?'], type: true, buttons: ['Speak', 'Sessions 3 ●', 'Full view', 'Model'], focus: 0, hint: '▲▼ move  ● select  ●● exit', ms: 4200 },
        ],
        choose: [
          { head: '● Scinco  needs you', right: 'options 1/1', body: ['How should I handle the PR #42 review?'], list: ['1 Apply all 3 and test (recommended)', '2 Only the rename', '3 Just reply, no changes', 'Other · answer by voice'], focus: 0, hint: '▲▼ move  ● select  ●● back', ms: 1600 },
          { head: '● Scinco  needs you', right: 'options 1/1', body: ['How should I handle the PR #42 review?'], list: ['1 Apply all 3 and test (recommended)', '2 Only the rename', '3 Just reply, no changes', 'Other · answer by voice'], focus: 1, hint: '▲▼ move  ● select  ●● back', ms: 1100 },
          { head: '● Scinco  needs you', right: 'options 1/1', body: ['How should I handle the PR #42 review?'], list: ['1 Apply all 3 and test (recommended)', '2 Only the rename', '3 Just reply, no changes', 'Other · answer by voice'], focus: 0, hint: '● selected', ms: 1300 },
          { head: '○ Scinco  working', right: 'PR #42', body: ['Applying the 3 comments.', 'I will run the tests after.'], bar: 0.35, buttons: ['Instruct', 'Full view'], focus: 0, hint: '▲▼ move  ● select  hold: speak', ms: 3600 },
        ],
        sessions: [
          { head: '◁ Scinco  sessions', right: '●1 ○2 ■1', list: ['+ New session', '● Deploy prep  push to staging?', '○ Login bug  step 3/4', '○ Review PR #42  applying comments', '■ Tests  66 passed'], focus: 1, hint: '▲▼ move  ● open  ●● back', ms: 2000 },
          { head: '◁ Scinco  sessions', right: '●1 ○2 ■1', list: ['+ New session', '● Deploy prep  push to staging?', '○ Login bug  step 3/4', '○ Review PR #42  applying comments', '■ Tests  66 passed'], focus: 2, hint: '▲▼ move  ● open  ●● back', ms: 1400 },
          { head: '◁ ○ Login bug', right: 'working', body: ['Fixed the token expiry check in auth.ts.', 'Failures go back to the login screen.', '2 files, +18 -6'], bar: 0.75, buttons: ['Instruct', 'Ask Scinco', 'Stop', 'Full view'], focus: 0, hint: '▲▼ move  ● select  hold: instruct', ms: 4200 },
        ],
      },
    },
    trio: [
      ['Your PC, your account', 'Agents run on your PC with your own AI subscription. Your code stays put.'],
      ['Hands free', 'Press and hold, or say “' + b.wake.en + '”. Answers on your glasses, choices in one tap.'],
      ['Risky things take two taps', 'Push, deploy, delete and the like only run on a second tap.'],
    ],
    loop: { title: 'Your dev loop, on your glasses', lead: 'Away from the screen, keep going with your agents.' },
    agents: { title: 'Bring the agents you already use', lead: 'No new account, no new subscription. Scinco attaches to the tools on your PC.' },
    bento: { title: 'Secure by default', lead: `${b.name} is built on one rule: your stuff stays on your PC.` },
    compare: {
      title: 'Built for glasses',
      lead: 'Opening a laptop or remoting in from a phone is hard while you walk.',
      cols: ['', b.name, 'Phone remote desktop', 'Open the laptop'],
      rows: [
        ['Instruct hands-free', 1, 0, 0],
        ['Check status while walking', 1, 0.5, 0],
        ['Decide with one numbered button', 1, 0, 0],
        ['Risky choices confirmed twice', 1, 0, 0],
      ],
      partial: 'partly',
    },
    final: { title: 'Get started with Scinco', lead: 'Free and open source. One command to install, a 6-digit code to pair.', cta: 'Get started', cta2: 'Read the docs' },
    cols: {
      product: ['Product', [['Features', '#features'], ['Tools', '#tools'], ['Security', '#security'], ['FAQ', '#faq']]],
      docs: ['Docs', [['Getting started', 'start/requirements/'], ['Gestures', 'glasses/gestures/'], ['Security model', 'security/'], ['Changelog', 'changelog/']]],
      community: ['Community', [['Contributing', 'contributing/'], ['Privacy policy', '/en/privacy'], ['Terms', '/en/terms']]],
    },
    soon: 'coming soon',
  }
  return { ko, en }
}
