// The homepage's hero: the drawing, the camera, the copy and what the build writes.
// usage: node --test website/site/tools/hero.test.mjs   (builds the site into a temporary folder)
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGS } from '../content/index.mjs'
import * as art from '../public/hero/art.js'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = mkdtempSync(join(tmpdir(), 'scinco-site-'))
after(() => rmSync(dist, { recursive: true, force: true }))
execFileSync(process.execPath, [join(site, 'build.mjs'), dist], { stdio: 'ignore' })
const read = (path) => readFileSync(join(dist, path), 'utf8')
const pages = LANGS.map((l) => [l.code, read(join(l.path, 'index.html')), l])
const count = (text, re) => [...text.matchAll(re)].length
/** Every number in a scene, however deep. */
const numbers = (x) => (typeof x === 'number' ? [x] : x && typeof x === 'object' ? Object.values(x).flatMap(numbers) : [])

test('the skink on the shoulder is the brand kit’s, cell for cell', () => {
  const cells = (text) => {
    const out = new Map()
    for (const [, x, y, w, h, fill] of text.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#\w+)"/g)) {
      for (let i = 0; i < +w; i++) for (let j = 0; j < +h; j++) out.set(`${+x + i},${+y + j}`, fill.toUpperCase())
    }
    return out
  }
  const kit = cells(readFileSync(join(site, '../brand/logo/scinco-mark.svg'), 'utf8'))
  const mine = new Map()
  for (const { d, f } of art.sprite()) for (const [, x, y] of d.matchAll(/M(\d+) (\d+)h/g)) mine.set(`${x},${y}`, f.toUpperCase())
  assert.ok(kit.size > 80)
  assert.deepEqual([...mine].sort(), [...kit].sort())
})

test('the camera starts at the character, ends in the lens and never goes back on the way', () => {
  for (const [home, end] of [[{ s: 0.8, x: 700, y: 60 }, { s: 7, x: 720, y: 380 }], [{ s: 0.4, x: 20, y: 200 }, { s: 3.3, x: 195, y: 250 }]]) {
    for (const [k, want] of [[0, home], [1, end]]) {
      const at = art.camera(k, home, end)
      for (const i of ['s', 'x', 'y']) assert.ok(Math.abs(at[i] - want[i]) < 1e-9, `${i} at ${k}`)
    }
    let last = art.camera(0, home, end)
    for (let k = 0.01; k <= 1; k += 0.01) {
      const at = art.camera(k, home, end)
      assert.ok(at.s > last.s && Math.sign(end.x - home.x) * (at.x - last.x) >= 0 && Math.sign(end.y - home.y) * (at.y - last.y) >= 0, `at ${k}`)
      last = at
    }
  }
})

test('the character can be drawn in every pose', () => {
  for (const turn of [-1, 0, 1]) for (const nod of [-1, 0, 1]) for (const blink of [0, 0.5, 1]) for (const smile of [0, 1]) {
    const pose = { turn, nod, blink, smile, lookX: turn, lookY: nod, tilt: art.TILT, breath: 1, sway: 1 }
    assert.ok(numbers(art.figure(pose)).every(Number.isFinite))
    assert.ok(!/NaN|undefined|Infinity/.test(art.svg(art.figure(pose), art.FIGURE.join(' '))))
    for (const side of [-1, 1]) assert.ok(numbers(art.lensOf(pose, side)).every(Number.isFinite))
  }
})

test('every language has the whole copy of the hero', () => {
  const keys = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, at + k + '.') : [at + k])).sort()
  const [first, ...rest] = LANGS
  for (const l of rest) assert.deepEqual(keys(l.wear), keys(first.wear), l.code)
  for (const l of LANGS) {
    assert.ok(l.wear.changed.includes('{a}') && l.wear.toAsk.includes('{g}'), l.code)
    assert.ok(Object.values(l.wear).flatMap((v) => (typeof v === 'object' ? Object.values(v) : v)).every((s) => s.trim()), l.code)
  }
})

test('every answer gives a result of its own', async () => {
  const { Demo, draw } = await import('../public/live.js?ui=en')
  for (const { code } of LANGS) {
    const ends = [0, 1, 2].map((answer) => {
      const d = new Demo(code === 'zh-Hans' ? 'zh' : code)
      d.tick(7000)
      for (let i = 0; i < answer; i++) d.gesture('down')
      d.gesture('tap')
      d.tick(6000)
      assert.equal(d.phase, 'done')
      return [draw(d.page()), d.diff.join('\n')]
    })
    for (const i of [0, 1]) assert.equal(new Set(ends.map((e) => e[i])).size, 3, code)
  }
})

for (const [code, html, l] of pages) {
  test(`${code}: without the script there are the character, the way in, every command and the question`, () => {
    const hero = html.slice(html.indexOf('<section class="hero"'), html.indexOf('</section>'))
    assert.match(hero, /<img src="\/hero\/person\.svg\?v=\w{10}"[^>]* alt="[^"]{20,}"/)
    assert.match(hero, /<a class="btn btn-primary try" href="#glasses">/)
    assert.ok(hero.includes('id="glasses"'))
    const top = hero.slice(hero.indexOf('<div id="install">'), hero.indexOf('id="glasses"'))
    assert.equal(count(top, /role="tab"/g), 3)
    assert.equal(count(top, /<div class="os-panel"(?![^>]*hidden)/g), 3)
    assert.equal(count(top, /class="badge badge-beta"/g), 2)
    for (const name of ['install.sh | sh', 'install.ps1 | iex</code>', 'powershell -ExecutionPolicy Bypass']) assert.ok(top.includes(name), name)
    assert.ok(count(hero, /<text/g) > 10, 'the question on the glasses')
    assert.ok(hero.includes(l.wear.tag) && html.includes('v0.8.10'))
  })

  test(`${code}: nothing from elsewhere, nothing the security policy would block`, () => {
    assert.equal(count(html, /\sstyle="/g), 0)
    assert.equal(count(html, /\son\w+="/g), 0)
    assert.equal(count(html, /<script(?![^>]*(?:src="\/|type="application\/json"))/g), 0)
    for (const [, url] of html.matchAll(/<(?:img|script|link rel="(?:stylesheet|preload|icon)")[^>]*?(?:src|href)="([^"]+)"/g)) assert.match(url, /^\/(?!\/)/)
    assert.ok(!/<video|<audio|<iframe/.test(html))
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
    assert.equal(new Set(ids).size, ids.length, 'an id twice')
  })
}

for (const [code, html] of pages) {
  test(`${code}: page translation leaves the glasses screens, code and commands alone, and nothing else`, () => {
    const tags = (re) => [...html.matchAll(re)].map((m) => m[0])
    const own = [...tags(/<svg class="g2"[^>]*>/g), ...tags(/<div class="lens[ "-][^>]*>/g), ...tags(/<code[^>]* data-prompt=[^>]*>/g), ...tags(/(?<=<pre class="diff">)<code[^>]*>/g), ...tags(/(?<=<div class="term[^>]*>)<pre[^>]*>/g)]
    assert.equal(own.length, 10 + 1 + 10 + 9 + 1 + 1) // the sections' and the hero's screens, their frames, the commands, the diff, the terminal
    for (const tag of own) assert.match(tag, / translate="no"/)
    assert.equal(count(html, /scinco add-pc/g), count(html, /<span translate="no">scinco add-pc<\/span>/g))
    assert.ok(!/<(?:html|body|main|section|h\d|p|li|button)\b[^>]* translate="no"/.test(html), 'the copy stays translatable')
  })
}

test('the script redraws inside the marked elements', () => {
  const js = read('hero/hero.js')
  assert.deepEqual([...js.matchAll(/(\S+)\.innerHTML =/g)].map((m) => m[1]).sort(), ['liveSvg', 's.el'])
  assert.ok(js.includes("liveSvg = $('[data-live]')") && js.includes("querySelectorAll('[data-scene]')].map((el) => ({ el,"))
  for (const [, html] of pages) for (const [tag] of html.matchAll(/<[^>]* data-(?:live|scene)\b[^>]*>/g)) assert.match(tag, /^<svg class="g2" translate="no"/)
})

test('no button fades its background while its text changes at once', () => {
  const css = read('site.css').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selector, rule] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/button|\.tab\b|\.off\b/.test(selector)) continue
    for (const [, what] of rule.matchAll(/transition:([^;]*)/g)) assert.ok(!/\b(?:all|background|color)\b/.test(what), selector.trim() + what)
  }
  // .btn does fade: its text has one colour in every state.
  for (const [, selector, rule] of css.matchAll(/([^{}]*\.btn[\w-]*:[^{}]*)\{([^{}]*)\}/g)) assert.ok(!/(?:^|[;\s])color:/.test(rule), selector.trim())
})

test('the drawings need nothing else and stay small', () => {
  for (const [f, kb] of [['person.svg', 40], ['city.svg', 40], ['view.svg', 40]]) {
    const svg = read(`hero/${f}`)
    assert.ok(svg.length < kb * 1024, `${f} ${svg.length}`)
    assert.ok(!/<script|<image|href="(?!#)/.test(svg), f)
  }
})

test('scripts ask for the modules they load by the hash of the file', () => {
  assert.match(read('site.js'), /import\('\/hero\/hero\.js\?v=\w{10}'\)/)
  assert.match(read('hero/hero.js'), /from '\/hero\/art\.js\?v=\w{10}'/)
  assert.match(read('hero/hero.js'), /import\(`\/live\.js\?v=\w{10}&ui=\$\{ui\}`\)/)
  assert.match(read('site.css'), /url\("\/hero\/view\.svg\?v=\w{10}"\)/)
})

test('the stage cannot be scrolled inside (hero.browser.test.mjs tries it in a browser)', () => {
  const clipped = [...read('site.css').matchAll(/(?:^|\})\s*([^{}]*(?:\.hero-stage|\.out|\.worn|\.sr))\s*\{([^}]*overflow: hidden;[^}]*)\}/gm)]
  assert.ok(clipped.length >= 3)
  for (const [, selector, rule] of clipped) assert.match(rule, /overflow: hidden; overflow: clip;/, selector)
})

test('the security policy allows no more than this site', () => {
  const policy = read('_headers').match(/Content-Security-Policy: (.*)/)[1]
  assert.equal(policy, "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  assert.ok(!existsSync(join(dist, 'wearer')) && !readdirSync(dist, { recursive: true }).some((f) => /\.(mp4|webm|jpe?g)$/.test(String(f))), 'no footage')
})
