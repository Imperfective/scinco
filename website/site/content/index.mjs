// Homepage copy: one file per language, the same keys in each. "\n" in a title is a line break.
import ko from './ko.mjs'
import en from './en.mjs'
import ja from './ja.mjs'
import zh from './zh.mjs'

// The multi-PC list (PC → bot → session) shipped in 0.8.9. false = the pages mark it as coming.
export const MULTI_PC_SHIPPED = true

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
