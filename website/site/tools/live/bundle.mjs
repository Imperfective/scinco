#!/usr/bin/env node
// Bundles the live glasses screen (index.ts + the app's own plugin/src/screens.ts) to public/live.js, which the pages load
// and build.mjs imports. The app's code comes from a fixed commit, not from this checkout: the homepage shows what people can
// install. After a release, change APP to its tag and run this again; live.test.mjs fails when live.js is out of date.
// usage: node bundle.mjs [out] [--full-metrics]   (needs `npm ci` in plugin/)
import { execFileSync } from 'node:child_process'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// v0.8.10 and the one change after it that names the buttons out of view in the footer ("▼ 7 작업 멈추기" instead of "▼ 더").
const APP = '1efac304d19b'
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../../..')
const { rolldown } = await import(pathToFileURL(join(root, 'plugin/node_modules/rolldown/dist/index.mjs')).href)
/** A file of the app at that commit. */
function released(path) {
  try { return execFileSync('git', ['show', `${APP}:${path}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }) } catch (e) {
    throw new Error(`${path} of ${APP} is not in this clone (git fetch --tags): ${e.stderr}`)
  }
}
const edition = JSON.parse(released('edition.json'))
const { version } = JSON.parse(released('plugin/app.json'))
const str = JSON.stringify

/**
 * The firmware font's metrics, cut to what the demo can show: no Cyrillic, Greek or emoji, and the CJK font as "every
 * ideograph, kana and syllable has its usual width" plus the exact symbols. live.test.mjs checks the demo's texts against
 * the full tables.
 */
function metrics(code) {
  const from = code.indexOf('const fontData = ') + 17
  let depth = 0, to = from
  for (; ; to++) if (code[to] === '{') depth++; else if (code[to] === '}' && --depth === 0) break
  const data = JSON.parse(code.slice(from, to + 1))
  const cn = data.fonts.find((f) => f.name === 'cn')
  const has = (c) => cn.ranges.some(([a, b]) => c >= a && c <= b)
  const symbols = {}
  for (let c = 0x2000; c < 0x3000; c++) if (has(c)) symbols[c] = cn.exceptions[c] ?? cn.default_adv_w
  for (let c = 0xff00; c < 0xfff0; c++) if (has(c)) symbols[c] = cn.exceptions[c] ?? cn.default_adv_w
  const fonts = [
    data.fonts.find((f) => f.name === 'evenroster'),
    { name: 'symbols', glyphs: symbols },
    { name: 'cn', default_adv_w: cn.exceptions[0xac00], ranges: [[0xac00, 0xd7a3]] },
    { name: 'cn', default_adv_w: cn.default_adv_w, ranges: [[0x3000, 0x9fff]] },
  ]
  return code.slice(0, from) + str({ line_height: data.line_height, fonts }) + code.slice(to + 1)
}

const bundle = await rolldown({
  input: join(here, 'index.ts'),
  resolve: { alias: { '@evenrealities/pretext': join(root, 'plugin/node_modules/@evenrealities/pretext/dist/font_measure.js') } },
  plugins: [{
    name: 'released',
    load(id) {
      const path = relative(root, id).replaceAll('\\', '/')
      // draw.ts only draws the page the app made: this checkout's (it is newer than APP).
      if (path.startsWith('plugin/src/') && path !== 'plugin/src/draw.ts') return released(path)
    },
  }, {
    name: 'metrics', transform: (code, id) => (!process.argv.includes('--full-metrics') && id.endsWith('font_measure.js') ? metrics(code) : undefined),
  }],
  transform: { define: {
    // The public edition, as plugin/vite.config.ts sets it, and the app's own ?lang= switch, from this file's ?ui=.
    __EDITION__: str('public'), __APP_NAME__: str(edition.appName), __CLI__: str(edition.cli), __DEFAULT_BOT__: str(edition.defaultBotName),
    'location.search': '__UI', 'typeof location': str('object'), __VERSION__: str(version),
  } },
})
const { output } = await bundle.write({
  file: process.argv[2] ?? join(here, '../../public/live.js'), format: 'esm', minify: true,
  banner: 'const __UI="?lang="+new URL(import.meta.url).searchParams.get("ui");',
})
console.log(`live.js (${version}, ${APP.slice(0, 7)}) ${(output[0].code.length / 1024).toFixed(0)} KB`)
