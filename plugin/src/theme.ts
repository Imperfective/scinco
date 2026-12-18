// The phone page's theme: 기본 follows the phone's light/dark setting, 밝게 and 검정 keep one whatever the phone says.
// index.html holds both palettes (:root light, :root[data-theme='dark'] dark); this sets `data-theme` on <html> to the one
// in use and the color-scheme meta to match, so native controls, the keyboard and scrollbars follow.
//
// A small script in index.html's <head> does the same before the first paint from the page's localStorage (THEME_KEY);
// setupPhone then reads the Even app's storage (main.ts load) and applies it again if it differs.

export type ThemeChoice = 'system' | 'light' | 'dark'
export const THEMES: readonly ThemeChoice[] = ['system', 'light', 'dark']
/** Stored under this key (main.ts adds `pub_` in the public edition, as for every phone setting). */
export const THEME_KEY = 'phone_theme'

/** Anything stored that is not a choice (nothing yet, an old value) is 기본. */
export function parseTheme(v: string | null | undefined): ThemeChoice {
  return v === 'light' || v === 'dark' ? v : 'system'
}

/** The palette in use: the choice, or for 기본 the phone's. */
export function resolveTheme(choice: ThemeChoice, phoneDark: boolean): 'light' | 'dark' {
  return choice === 'system' ? (phoneDark ? 'dark' : 'light') : choice
}

/** What applyTheme touches: <html> and the color-scheme meta (a fake in the tests). */
export interface ThemeDoc {
  documentElement: { dataset: Record<string, string | undefined> }
  querySelector(sel: string): { setAttribute(name: string, value: string): void } | null
}

/** Puts the palette on the page: `data-theme` (CSS) and the meta (the page canvas before the CSS, native controls). */
export function applyTheme(doc: ThemeDoc, choice: ThemeChoice, phoneDark: boolean): 'light' | 'dark' {
  const used = resolveTheme(choice, phoneDark)
  doc.documentElement.dataset.theme = used
  doc.documentElement.dataset.themeChoice = choice
  doc.querySelector('meta[name="color-scheme"]')?.setAttribute('content', used)
  return used
}

const DARK_QUERY = '(prefers-color-scheme: dark)'
let current: ThemeChoice = 'system'
let watching = false

const phoneDark = () => typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches

/** The choice in use on this page. */
export function themeChoice(): ThemeChoice {
  return current
}

/** Applies a choice at once; under 기본 the page also follows the phone when its setting changes while the app is open. */
export function setTheme(choice: ThemeChoice): void {
  current = choice
  applyTheme(document, choice, phoneDark())
  if (watching || typeof matchMedia !== 'function') return
  watching = true
  matchMedia(DARK_QUERY).addEventListener('change', () => {
    if (current === 'system') applyTheme(document, 'system', phoneDark())
  })
}
