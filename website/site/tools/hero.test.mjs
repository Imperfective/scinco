// The homepage's hero: the photo, the camera, the copy and what the build writes.
// usage: node --test website/site/tools/hero.test.mjs   (builds the site into a temporary folder)
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGS } from '../content/index.mjs'
import { camera, horizon, parts } from '../public/hero/camera.js'
import * as photo from '../public/hero/photo.js'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = mkdtempSync(join(tmpdir(), 'scinco-site-'))
after(() => rmSync(dist, { recursive: true, force: true }))
execFileSync(process.execPath, [join(site, 'build.mjs'), dist], { stdio: 'ignore' })
const read = (path) => readFileSync(join(dist, path), 'utf8')
const pages = LANGS.map((l) => [l.code, read(join(l.path, 'index.html')), l])
const count = (text, re) => [...text.matchAll(re)].length

test('the skink beside the guide is the brand kit’s', () => {
  const cells = (text) => [...text.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#\w+)"/g)].map((m) => m.slice(1).join())
  const kit = cells(readFileSync(join(site, '../brand/logo/scinco-mark.svg'), 'utf8'))
  assert.ok(kit.length > 20)
  for (const [, html] of pages) assert.deepEqual(cells(html.match(/<div class="pet">(.*?)<\/div>/)[1]).slice(0, kit.length), kit)
})

test('the camera starts at the photo, ends in the lens and never goes back on the way', () => {
  for (const [home, end] of [[{ s: 0.8, x: 700, y: 60 }, { s: 7, x: 720, y: 380 }], [{ s: 0.4, x: 20, y: 200 }, { s: 3.3, x: 195, y: 250 }]]) {
    for (const [k, want] of [[0, home], [1, end]]) {
      const at = camera(k, home, end)
      for (const i of ['s', 'x', 'y']) assert.ok(Math.abs(at[i] - want[i]) < 1e-9, `${i} at ${k}`)
    }
    let last = camera(0, home, end)
    for (let k = 0.01; k <= 1; k += 0.01) {
      const at = camera(k, home, end)
      assert.ok(at.s > last.s && Math.sign(end.x - home.x) * (at.x - last.x) >= 0 && Math.sign(end.y - home.y) * (at.y - last.y) >= 0, `at ${k}`)
      last = at
    }
  }
})

test('the pictures take turns: first only the photo, at the end only the view and the frame', () => {
  assert.deepEqual(parts(0), { view: 0, frame: 0, haze: 0, screen: 0 })
  assert.deepEqual(parts(1), { view: 1, frame: 1, haze: 1, screen: 1 })
  for (let k = 0; k <= 1; k += 0.01) {
    const p = parts(k)
    if (p.haze > 0) assert.ok(p.view === 1 && p.frame === 1, `the face goes only once the lenses show the view (${k})`)
    if (p.screen > 0) assert.ok(p.haze > 0.8, `the app comes after the face has gone (${k})`)
  }
})

test('the view fills the lens, and out of focus the stage, in every window', () => {
  const { VIEW } = photo
  for (const [W, H, lens] of [[1440, 832, { y: 404, h: 720 }], [2560, 1232, { y: 590, h: 1080 }], [390, 776, { y: 280, h: 317 }], [360, 572, { y: 240, h: 290 }], [740, 320, { y: 160, h: 300 }]]) {
    const { y, s, haze } = horizon(W, H, lens, VIEW), up = VIEW.horizon * VIEW.h
    assert.ok(y > lens.y && y < lens.y + lens.h / 2, 'the horizon is in the lower half of the lens')
    assert.ok(y - up * s <= lens.y - lens.h / 2 && y + (VIEW.h - up) * s >= lens.y + lens.h / 2 && VIEW.w * s >= W, `lens ${W}`)
    assert.ok(y - up * haze <= 0 && y + (VIEW.h - up) * haze >= H && VIEW.w * haze >= W, `stage ${W}`)
  }
})

test('the lenses and the larger pictures lie on the glasses of the photo', () => {
  const { WIDE, TALL, CLOSE, GLASSES, FRAME, LENS, OTHER_LENS } = photo
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
  const box = (l) => ({ x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h })
  for (const l of [LENS, OTHER_LENS]) {
    for (const p of [WIDE, TALL, CLOSE, GLASSES]) assert.ok(inside(box(l), p))
    const at = [...l.path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [+m[1], +m[2]])
    for (const [i, edge, far] of [[0, l.x, l.w], [1, l.y, l.h]]) {
      assert.ok(Math.abs(Math.min(...at.map((p) => p[i])) - (edge - far / 2)) < 2 && Math.abs(Math.max(...at.map((p) => p[i])) - (edge + far / 2)) < 2)
    }
  }
  assert.ok(inside(box(LENS), FRAME) && Math.abs(LENS.x - OTHER_LENS.x) > LENS.w && Math.abs(LENS.w - OTHER_LENS.w) < LENS.w * 0.1)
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
  test(`${code}: without the script there are the man, the way in, every command and the question`, () => {
    const hero = html.slice(html.indexOf('<section class="hero"'), html.indexOf('</section>'))
    assert.match(hero, /<img src="\/hero\/wide-1280\.jpg\?v=\w{10}" width="\d+" height="\d+" alt="[^"]{20,}"/)
    assert.equal(count(hero, /<source type="image\/(?:avif|webp)"[^>]* srcset="[^"]+" sizes="[^"]+" width="\d+" height="\d+">/g), 4)
    // The picture is not of a person who exists, and nobody should think so.
    for (const text of [l.wear.personAlt, l.wear.note]) assert.match(text, { ko: /AI로 만든 이미지이고,? 실존 인물이 아니에요/, en: /AI-generated image, not a real person/, ja: /AIで生成した画像で、実在の人物ではありません/, 'zh-Hans': /由 AI 生成，并非真实人物/ }[code])
    assert.match(l.wear.note, { ko: /시뮬레이션/, en: /simulation/, ja: /シミュレーション/, 'zh-Hans': /模拟/ }[code])
    assert.ok(html.includes(l.wear.note) && html.includes(`alt="${l.wear.personAlt}"`))
    assert.match(hero, /<a class="btn btn-primary try" href="#glasses">/)
    assert.ok(hero.includes('id="glasses"'))
    const top = hero.slice(hero.indexOf('<div id="install">'), hero.indexOf('id="glasses"'))
    assert.equal(count(top, /role="tab"/g), 3)
    assert.equal(count(top, /<div class="os-panel"(?![^>]*hidden)/g), 3)
    assert.equal(count(top, /class="badge badge-beta"/g), 2)
    for (const name of ['install.sh | sh', 'install.ps1 | iex</code>', 'powershell -ExecutionPolicy Bypass']) assert.ok(top.includes(name), name)
    assert.ok(count(hero, /<text/g) > 10, 'the question on the glasses')
    assert.ok(hero.includes(l.wear.tag))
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

test('the first view stays light, and every picture has a second format', () => {
  const kb = (f) => statSync(join(dist, 'hero', f)).size / 1024
  const all = readdirSync(join(dist, 'hero')).filter((f) => !f.endsWith('.js'))
  for (const f of all.filter((f) => f.endsWith('.avif'))) assert.ok(all.includes(f.replace('.avif', '.webp')), f)
  for (const f of all.filter((f) => f.startsWith('tall-'))) assert.ok(kb(f) < 130, `${f} ${kb(f)}`) // a phone's first view
  for (const f of all.filter((f) => f.startsWith('wide-'))) assert.ok(kb(f) < 250, `${f} ${kb(f)}`)
  for (const kind of ['avif', 'webp']) assert.ok(['close', 'glasses', 'frame', 'view', 'haze'].reduce((sum, f) => sum + kb(`${f}.${kind}`), 0) < 360, kind) // what follows
  // Nothing is there that no page asks for.
  const asked = read('index.html') + read('site.css') + read('hero/hero.js')
  for (const f of all) assert.ok(asked.includes(`/hero/${f}?v=`), f)
})

test('scripts ask for the modules they load by the hash of the file', () => {
  assert.match(read('site.js'), /import\('\/hero\/hero\.js\?v=\w{10}'\)/)
  for (const f of ['camera', 'photo']) assert.match(read('hero/hero.js'), new RegExp(`from '/hero/${f}\\.js\\?v=\\w{10}'`))
  assert.equal(count(read('hero/hero.js'), /'\/hero\/\w+\.(?:avif|webp)\?v=\w{10}'/g), 10)
  assert.match(read('hero/hero.js'), /import\(`\/live\.js\?v=\w{10}&ui=\$\{ui\}`\)/)
  assert.match(read('site.css'), /url\("\/hero\/view\.webp\?v=\w{10}"\)/)
})

test('the stage cannot be scrolled inside (hero.browser.test.mjs tries it in a browser)', () => {
  const clipped = [...read('site.css').matchAll(/(?:^|\})\s*([^{}]*(?:\.hero-stage|\.out|\.worn|\.sr))\s*\{([^}]*overflow: hidden;[^}]*)\}/gm)]
  assert.ok(clipped.length >= 3)
  for (const [, selector, rule] of clipped) assert.match(rule, /overflow: hidden; overflow: clip;/, selector)
})

test('the security policy allows no more than this site', () => {
  const policy = read('_headers').match(/Content-Security-Policy: (.*)/)[1]
  assert.equal(policy, "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  assert.ok(!existsSync(join(dist, 'wearer')) && !readdirSync(dist, { recursive: true }).some((f) => /\.(mp4|webm)$/.test(String(f))), 'no footage')
})
