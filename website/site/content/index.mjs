// Homepage copy: one file per language, the same keys in each. "\n" in a title is a line break.
import ko from './ko.mjs'
import en from './en.mjs'
import ja from './ja.mjs'
import zh from './zh.mjs'

// Has the multi-PC list (PC → bot → session) shipped in the public build? false = the pages mark it as coming.
export const MULTI_PC_SHIPPED = false

// The README's "Supported tools" table. status: now | beta | later
export const TOOLS = [
  ['Orca', 'now'],
  ['Claude Code', 'beta'],
  ['OpenAI Codex', 'beta'],
  ['OpenCode', 'beta'],
  ['Gemini CLI', 'beta'],
  ['VS Code', 'beta'],
  ['Cursor', 'beta'],
  ['Windsurf', 'beta'],
  ['Antigravity', 'beta'],
  ['JetBrains', 'later'],
  ['Zed', 'later'],
  ['Neovim', 'later'],
]

// path: homepage; docs: prefix on docs.scinco.dev; ui: the app's language in the screens (the app has Korean and
// English); legal: prefix of /privacy and /terms (Korean and English texts).
export const LANGS = [
  { code: 'ko', label: '한국어', path: '/', docs: '/', ui: 'ko', legal: '', ogLocale: 'ko_KR', ...ko },
  { code: 'en', label: 'English', path: '/en/', docs: '/en/', ui: 'en', legal: '/en', ogLocale: 'en_US', ...en },
  { code: 'ja', label: '日本語', path: '/ja/', docs: '/ja/', ui: 'en', legal: '/en', ogLocale: 'ja_JP', ...ja },
  { code: 'zh-Hans', label: '简体中文', path: '/zh/', docs: '/zh/', ui: 'en', legal: '/en', ogLocale: 'zh_CN', ...zh },
]

// The glasses demo, in the app's own words. Frames: head / right (top line), body lines, buttons (right column) or
// list (full width), focus (index), hint (bottom line), ms, type (types the text), bar (progress 0..1), level (voice).
export const DEMO = {
  ko: {
    pcs: [
      { head: 'Scinco  PC 4', right: '●1 ○3', list: ['● 서버  답변 필요 · 봇 2', '○ 맥북  작업 중 · 봇 1', '○ 집 PC  작업 중 · 봇 1', '■ SSH gpu-01  끝남'], focus: 0, hint: '▲▼ 이동  ● 열기', ms: 2200 },
      { head: '◁ 서버  봇 2', right: '●1 ○1', list: ['● 배포봇  staging에 올릴까요?', '○ 리뷰봇  PR #42 리뷰 중', '+ 새 봇'], focus: 0, hint: '▲▼ 이동  ● 열기  ●● PC 목록', ms: 2000 },
      { head: '● 배포봇  답변 필요', right: '서버', body: ['테스트 66개를 통과했어요.', 'staging에 올릴까요?'], list: ['1 올리기 (추천)', '2 나중에', '기타 · 말로 답하기'], focus: 0, hint: '▲▼ 이동  ● 선택  ●● 뒤로', ms: 3600 },
    ],
    talk: [
      { head: '● Scinco  듣는 중', body: ['결제 테스트 돌리고', '실패하면 고쳐 줘'], type: true, level: true, buttons: ['다 말했어요', '취소'], focus: 0, hint: '● 선택  ●● 뒤로', ms: 3200 },
      { head: '○ Scinco  작업 중', right: '42/66', body: ['테스트를 돌리고 있어요.', '실패 1개: retry.test.ts'], bar: 0.64, buttons: ['글보기', '직접 말하기', '작업 현황'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 2600 },
      { head: '■ Scinco  완료', body: ['고치고 다시 돌렸어요.', '66개 모두 통과했어요.', '커밋할까요?'], type: true, buttons: ['글보기', '직접 말하기', '작업 현황'], focus: 1, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 4000 },
    ],
    choose: [
      { head: '● Scinco  답변 필요', right: '선택지 1/1', body: ['PR #42 리뷰 코멘트를 어떻게 할까요?'], list: ['1 모두 반영하고 테스트 (추천)', '2 이름 바꾸기만 반영', '기타 · 말로 답하기'], focus: 1, hint: '▲▼ 이동  ● 선택  ●● 뒤로', ms: 1500 },
      { head: '● Scinco  답변 필요', right: '선택지 1/1', body: ['PR #42 리뷰 코멘트를 어떻게 할까요?'], list: ['1 모두 반영하고 테스트 (추천)', '2 이름 바꾸기만 반영', '기타 · 말로 답하기'], focus: 0, hint: '▲▼ 이동  ● 선택  ●● 뒤로', ms: 1500 },
      { head: '○ Scinco  작업 중', right: 'PR #42', body: ['코멘트 3개를 반영하고 있어요.', '끝나면 테스트도 돌릴게요.'], bar: 0.4, buttons: ['글보기', '직접 말하기', '작업 현황'], focus: 0, hint: '▲▼ 이동  ● 선택  길게: 말하기', ms: 3600 },
    ],
  },
  en: {
    pcs: [
      { head: 'Scinco  PCs 4', right: '●1 ○3', list: ['● Server  needs answer · 2 bots', '○ MacBook  working · 1 bot', '○ Home PC  working · 1 bot', '■ SSH gpu-01  done'], focus: 0, hint: '▲▼ move  ● open', ms: 2200 },
      { head: '◁ Server  bots 2', right: '●1 ○1', list: ['● Deploy  ship to staging?', '○ Review  reviewing PR #42', '+ New bot'], focus: 0, hint: '▲▼ move  ● open  ●● PCs', ms: 2000 },
      { head: '● Deploy  needs answer', right: 'Server', body: ['All 66 tests passed.', 'Ship it to staging?'], list: ['1 Ship it (rec.)', '2 Later', 'Other · answer by voice'], focus: 0, hint: '▲▼ move  ● select  ●● back', ms: 3600 },
    ],
    talk: [
      { head: '● Scinco  listening', body: ['Run the payment tests', 'and fix what fails'], type: true, level: true, buttons: ['Done speaking', 'Cancel'], focus: 0, hint: '● select  ●● back', ms: 3200 },
      { head: '○ Scinco  working', right: '42/66', body: ['Running the tests.', '1 failed: retry.test.ts'], bar: 0.64, buttons: ['Read', 'Talk to it', 'Status'], focus: 0, hint: '▲▼ move  ● select  hold: speak', ms: 2600 },
      { head: '■ Scinco  done', body: ['Fixed it and ran them again.', 'All 66 pass.', 'Commit?'], type: true, buttons: ['Read', 'Talk to it', 'Status'], focus: 1, hint: '▲▼ move  ● select  hold: speak', ms: 4000 },
    ],
    choose: [
      { head: '● Scinco  needs answer', right: 'option 1/1', body: ['What about the PR #42 comments?'], list: ['1 Apply all and test (rec.)', '2 Only the renames', 'Other · answer by voice'], focus: 1, hint: '▲▼ move  ● select  ●● back', ms: 1500 },
      { head: '● Scinco  needs answer', right: 'option 1/1', body: ['What about the PR #42 comments?'], list: ['1 Apply all and test (rec.)', '2 Only the renames', 'Other · answer by voice'], focus: 0, hint: '▲▼ move  ● select  ●● back', ms: 1500 },
      { head: '○ Scinco  working', right: 'PR #42', body: ['Applying the 3 comments.', 'Then I run the tests.'], bar: 0.4, buttons: ['Read', 'Talk to it', 'Status'], focus: 0, hint: '▲▼ move  ● select  hold: speak', ms: 3600 },
    ],
  },
}
