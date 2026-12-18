// The phone page's 테마: 기본 follows the phone, 밝게 and 검정 keep one; the choice is kept like the other phone settings and
// applied before the first paint by the script in index.html's <head>.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { THEMES, THEME_KEY, applyTheme, parseTheme, resolveTheme, type ThemeDoc } from '../src/theme.ts'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('../index.html')

/** <html> and the color-scheme meta. */
function page(): ThemeDoc & { meta: string } {
  const doc = {
    meta: 'light dark',
    documentElement: { dataset: {} as Record<string, string | undefined> },
    querySelector: (sel: string) => (sel === 'meta[name="color-scheme"]' ? { setAttribute: (_: string, v: string) => void (doc.meta = v) } : null),
  }
  return doc
}

test('기본 is the default and follows the phone; 밝게 and 검정 do not', () => {
  assert.deepEqual(THEMES, ['system', 'light', 'dark'])
  for (const nothing of ['', null, undefined, 'auto', 'black']) assert.equal(parseTheme(nothing), 'system')
  assert.equal(resolveTheme('system', false), 'light', 'a light phone: today\'s colours')
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('light', true), 'light')
  assert.equal(resolveTheme('light', false), 'light')
  assert.equal(resolveTheme('dark', false), 'dark')
  assert.equal(resolveTheme('dark', true), 'dark')
})

test('the choice goes on <html> and in the color-scheme meta (native controls, the keyboard, scrollbars)', () => {
  const p = page()
  assert.equal(applyTheme(p, 'dark', false), 'dark')
  assert.equal(p.documentElement.dataset.theme, 'dark')
  assert.equal(p.documentElement.dataset.themeChoice, 'dark')
  assert.equal(p.meta, 'dark')
  applyTheme(p, 'system', false)
  assert.equal(p.documentElement.dataset.theme, 'light')
  assert.equal(p.documentElement.dataset.themeChoice, 'system')
  assert.equal(p.meta, 'light')
  applyTheme(p, 'light', true)
  assert.equal(p.documentElement.dataset.theme, 'light')
})

/** Runs index.html's <head> script on a fresh page: `stored` in localStorage, the phone light or dark. */
function firstPaint(stored: Record<string, string>, phoneDark: boolean, key = THEME_KEY) {
  const m = html.match(/<script>([\s\S]*?)<\/script>/)
  assert.ok(m, 'a script in <head>')
  assert.ok(html.indexOf(m[0]) < html.indexOf('<style>'), 'before the CSS')
  const src = m[1].replaceAll('__THEME_KEY__', key)
  const attrs: Record<string, string> = {}
  let meta = 'light dark'
  const document = {
    documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v) },
    querySelector: () => ({ setAttribute: (_: string, v: string) => void (meta = v) }),
  }
  const window = { matchMedia: (q: string) => ({ matches: q === '(prefers-color-scheme: dark)' && phoneDark }) }
  const localStorage = { getItem: (k: string) => stored[k] ?? null }
  new Function('window', 'document', 'localStorage', src)(window, document, localStorage)
  return { theme: attrs['data-theme'], choice: attrs['data-theme-choice'], meta }
}

test('before the first paint the saved choice is on the page (no flash of the other theme)', () => {
  assert.deepEqual(firstPaint({}, false), { theme: 'light', choice: 'system', meta: 'light' }, 'nothing saved, light phone: as today')
  assert.deepEqual(firstPaint({}, true), { theme: 'dark', choice: 'system', meta: 'dark' })
  assert.deepEqual(firstPaint({ [THEME_KEY]: 'dark' }, false), { theme: 'dark', choice: 'dark', meta: 'dark' })
  assert.deepEqual(firstPaint({ [THEME_KEY]: 'light' }, true), { theme: 'light', choice: 'light', meta: 'light' })
  assert.deepEqual(firstPaint({ [THEME_KEY]: 'system' }, true), { theme: 'dark', choice: 'system', meta: 'dark' })
  assert.deepEqual(firstPaint({ [THEME_KEY]: 'garbage' }, false), { theme: 'light', choice: 'system', meta: 'light' })
  // A storage that throws (private mode, blocked) is 기본.
  const m = html.match(/<script>([\s\S]*?)<\/script>/)!
  const attrs: Record<string, string> = {}
  new Function('window', 'document', 'localStorage', m[1])(
    { matchMedia: () => ({ matches: false }) },
    { documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v) }, querySelector: () => null },
    { getItem: () => { throw new Error('denied') } },
  )
  assert.equal(attrs['data-theme'], 'light')
})

test('the head script reads the key main.ts saves under in each edition (vite.config.ts fills it in)', () => {
  const cfg = read('../vite.config.ts')
  assert.match(cfg, /html\.replaceAll\('__THEME_KEY__', `\$\{publicEdition \? 'pub_' : ''\}phone_theme`\)/)
  assert.equal(THEME_KEY, 'phone_theme')
  assert.match(read('../src/main.ts'), /const KEY = \(key: string\) => \(EDITION === 'public' \? `pub_\$\{key\}` : key\)/)
  assert.deepEqual(firstPaint({ pub_phone_theme: 'dark' }, false, 'pub_phone_theme').theme, 'dark')
})

test('one dark palette, used only through data-theme (no second dark theme under a media query)', () => {
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'))
  assert.equal(css.match(/prefers-color-scheme/g), null)
  assert.equal(css.match(/:root\[data-theme='dark'\]/g)?.length, 1)
  const dark = css.slice(css.indexOf(":root[data-theme='dark']"))
  assert.match(dark, /color-scheme: dark;/)
  assert.match(dark, /--base: #000000;/, '검정: a black page')
  // Light stays exactly as it was (the owner's phone is light).
  assert.match(css, /--base: #ffffff; --raised: #ffffff; --fill: #f2f4f6;/)
  assert.match(css, /--accent: #0b4f5a;/)
})

test('the choice is kept the way the other phone settings are, and read again at start', () => {
  const phone = read('../src/phone.ts')
  assert.match(phone, /host\.save\(THEME_KEY, c\)/, 'kept: the Even app\'s storage and localStorage (main.ts save)')
  assert.match(phone, /host\.load\(THEME_KEY\)/, 'read at start: the Even app\'s storage first (main.ts load)')
  assert.match(phone, /if \(themePicked \|\| parseTheme\(v\) === themeChoice\(\)\) return/, 'a tap before that read is not undone by it')
  assert.match(html, /<section id="themebox" class="rows"><\/section>/)
})

test('a choice saved on one start is the theme of the next (the same storage, a new page)', async () => {
  // main.ts load/save over the two stores; a new start = a new page over the same stores.
  const even = new Map<string, string>()
  const local = new Map<string, string>()
  const save = async (k: string, v: string) => { local.set(k, v); even.set(k, v) }
  const load = async (k: string) => even.get(k) || local.get(k) || ''
  for (const c of THEMES) {
    await save(THEME_KEY, c)
    assert.equal(parseTheme(await load(THEME_KEY)), c)
    assert.equal(firstPaint(Object.fromEntries(local), true).choice, c, 'the page copy is there before the first paint')
  }
  // The page's copy was cleared (a WebView reset) but the Even app kept it: setupPhone applies it after the read.
  local.clear()
  await save(THEME_KEY, 'dark')
  local.clear()
  assert.equal(firstPaint(Object.fromEntries(local), false).theme, 'light', 'a short flash is possible here')
  assert.equal(parseTheme(await load(THEME_KEY)), 'dark')
})
