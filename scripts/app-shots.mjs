#!/usr/bin/env node
// The app's pictures for the README, the docs and the Even Hub listing, Korean and English, with made-up content
// (plugin/src/promo-fixtures.ts, the phone-* fixtures in plugin/src/fixtures.ts). Runs on Windows, macOS and Linux.
//   glasses: the Even Hub simulator's own captures of `?fixture=promo-*` (576x288)
//     website/store/screenshots/<lang>/NN-*.png  the capture byte for byte (RGBA, transparent: Even Hub rejects black)
//     website/screens/<lang>/*.png, images/<lang>/NN-*.png  the same flattened on black (docs, README)
//   phone: the real phone page in Chrome with the fixtures, light and black theme → website/screens/<lang>/phone-*.png
//   widget: the Widget's board as the relay fills it (relay/worker.js widgetFields) in the app's layout
//     (plugin/public/widget/layout.json), drawn by the app's screen code (plugin/src/draw.ts) → website/screens/<lang>/widget.png
// The README shows the phone and the Widget from website/screens too (one copy of the larger pictures).
// usage: node scripts/app-shots.mjs [glasses] [phone] [widget]   (default: all; needs `npm ci` in plugin/, Python with
//   Pillow as $PY (default python3), and Chrome or Edge ($CHROME). Linux: the simulator through scripts/sim.sh.)
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const plugin = join(root, 'plugin')
const want = process.argv.slice(2)
const doing = (part) => !want.length || want.includes(part)
const LANGS = ['ko', 'en']
const VP = Number(process.env.VITE_PORT ?? 5231)
const SIM_PORT = Number(process.env.SIM_PORT ?? 9931)
const PY = process.env.PY ?? 'python3'
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const children = []
const tmp = mkdtempSync(join(tmpdir(), 'scinco-shots-'))
process.on('exit', () => {
  for (const c of children) try { c.kill() } catch {}
  try { rmSync(tmp, { recursive: true, force: true }) } catch {} // Chrome may hold a file a moment longer
})
const up = async (url, what) => {
  for (let i = 0; i < 80; i++, await sleep(500)) if (await fetch(url).then((r) => r.ok, () => false)) return
  throw new Error(`${what} did not come up (${url})`)
}
const save = (rel, bytes) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), bytes)
  console.log('saved', rel)
}
/** The capture flattened on black (Pillow, as the docs and the README have always had them). */
function flat(from, ...to) {
  execFileSync(PY, ['-c', `import sys
from PIL import Image
raw = Image.open(sys.argv[1]).convert('RGBA')
assert raw.size == (576, 288), raw.size
flat = Image.new('RGB', raw.size, (0, 0, 0))
flat.paste(raw, (0, 0), raw.getchannel('A'))
for p in sys.argv[2:]: flat.save(p, optimize=True)`, from, ...to.map((p) => join(root, p))])
  for (const p of to) console.log('saved', p)
}

// The app page, the public edition, as the simulator and Chrome load it.
const vite = spawn(process.execPath, [join(plugin, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(VP), '--strictPort'],
  { cwd: plugin, env: { ...process.env, GLASS_EDITION: 'public' }, stdio: 'ignore' })
children.push(vite)
await up(`http://127.0.0.1:${VP}/`, 'vite')
const page = (q) => `http://127.0.0.1:${VP}/?${q}`

// ── Glasses ──────────────────────────────────────────────────────────────────────────────────
// fixture, name on the docs' and README's pages, number in the store and the README ('' = not there)
const GLASSES = [
  ['promo-1-chat', 'chat', '01'], ['promo-2-choice', 'choice', '02'], ['promo-3-sessions', 'sessions', '03'], ['promo-4-session', 'session', ''],
  ['promo-5-bots', 'bots', '04'], ['promo-6-speak', 'speak', '05'], ['promo-7-model', 'model', ''], ['promo-8-pcs', 'pcs', '06'],
]
let sim
async function simulate(url) {
  if (process.platform === 'linux') {
    execFileSync(join(root, 'scripts/sim.sh'), [url], { env: { ...process.env, SIM_PORT: String(SIM_PORT) }, stdio: 'ignore' })
  } else {
    sim?.kill()
    await sleep(500)
    const pkg = join(plugin, `node_modules/@evenrealities/sim-${process.platform}-${process.arch}/bin/evenhub-simulator${process.platform === 'win32' ? '.exe' : ''}`)
    sim = spawn(pkg, ['--automation-port', String(SIM_PORT), url], { cwd: tmp, stdio: 'ignore' })
    children.push(sim)
    await up(`http://127.0.0.1:${SIM_PORT}/api/ping`, 'the simulator')
  }
  await sleep(4500)
}
if (doing('glasses')) {
  for (const lang of LANGS) {
    for (const [fixture, name, n] of GLASSES) {
      await simulate(page(`fixture=${fixture}&lang=${lang}`))
      const shot = Buffer.from(await (await fetch(`http://127.0.0.1:${SIM_PORT}/api/screenshot/glasses`)).arrayBuffer())
      const raw = join(tmp, `${lang}-${name}.png`)
      writeFileSync(raw, shot)
      if (n) save(`website/store/screenshots/${lang}/${n}-${name}.png`, shot)
      flat(raw, ...(name === 'pcs' ? [] : [`website/screens/${lang}/${name}.png`]), ...(n ? [`images/${lang}/${n}-${name}.png`] : []))
    }
  }
  if (process.platform === 'linux') execFileSync(join(root, 'scripts/sim.sh'), ['stop'], { env: { ...process.env, SIM_PORT: String(SIM_PORT) } })
  else sim?.kill()
  execFileSync(process.execPath, [join(root, 'scripts/check-store-shots.mjs')], { stdio: 'inherit' })
}

// ── Chrome (the phone page, the Widget) ──────────────────────────────────────────────────────
const { env } = process
const chrome = [env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe')]),
].find((p) => p && existsSync(p))
let ws, id = 0
const waiting = new Map()
const call = (method, params = {}, sessionId) => new Promise((done, fail) => {
  waiting.set(++id, [done, fail])
  ws.send(JSON.stringify({ id, method, params, sessionId }))
})
async function browser() {
  if (ws) return
  if (!chrome) throw new Error('no Chrome or Edge: set CHROME')
  const b = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(tmp, 'chrome')}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  children.push(b)
  const address = await new Promise((done, fail) => {
    let text = ''
    b.stderr.on('data', (d) => { const m = /ws:\/\/\S+/.exec(text += d); if (m) done(m[0]) })
    setTimeout(() => fail(new Error('the browser did not start: ' + text)), 20000).unref()
  })
  ws = new WebSocket(address)
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), [done, fail] = waiting.get(m.id) ?? []
    if (done) m.error ? fail(new Error(m.error.message)) : done(m.result)
  }
  await new Promise((done) => { ws.onopen = done })
}
/**
 * No block cut in half at an edge: the chat opens at its end, so its top edge (under the top bar); settings and the
 * switcher open at their start, so their bottom edge. Such a block is moved out of the cut by making the phone a little
 * taller or shorter (the content stays as the app draws it): 0, or [CSS pixels to add, to take off].
 */
const UNCUT = (part) => `(() => {
  const chat = ${JSON.stringify(part)} === 'chat'
  const box = document.getElementById(chat ? 'log' : ${JSON.stringify(part)})
  if (!box || !box.offsetParent) return 0
  if (chat) box.scrollTop = box.scrollHeight
  const b = box.getBoundingClientRect()
  const top = chat ? document.getElementById('chrome').getBoundingClientRect().bottom : b.top
  const bottom = chat ? document.getElementById('composer').getBoundingClientRect().top : Math.min(b.bottom, innerHeight)
  const edge = chat ? top : bottom
  const cut = [...box.querySelectorAll('*')].map((e) => e.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.top < edge - 0.5 && r.bottom > edge + 0.5 && r.height < (bottom - top) * 0.4)
  if (!cut.length) return 0
  const r = cut.reduce((a, c) => (c.height > a.height ? c : a))
  return chat ? [Math.ceil(edge - r.top) + 8, -(Math.ceil(r.bottom - edge) + 8)] : [Math.ceil(r.bottom - edge) + 8, -(Math.ceil(edge - r.top) + 8)]
})()`
/** A tab of w x h CSS pixels at `scale`: opens `url`, waits for `ready`, returns a PNG of the viewport (`uncut`: the part of the phone page, see UNCUT). */
async function capture(url, { w, h, scale, ready = 'true', before = '', uncut = '' }) {
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => call(method, params, sessionId)
  const run = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: true })
  // `before` runs in the page before its own scripts (the theme is read in <head>).
  await send('Page.enable')
  if (before) await send('Page.addScriptToEvaluateOnNewDocument', { source: before })
  await send('Page.navigate', { url })
  for (let i = 0; i < 100 && !(await run(`!!(${ready}) && document.fonts.status === 'loaded'`)); i++) await sleep(100)
  await sleep(800)
  // Taller or shorter, one way only (a block just above may sit closer than 8 px), within 80 px of `h`.
  const size = async (to) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: to, deviceScaleFactor: scale, mobile: true })
    await sleep(400)
  }
  if (uncut && await run(UNCUT(uncut))) {
    const first = await run(UNCUT(uncut)), ways = first[0] <= -first[1] ? [0, 1] : [1, 0], from = h
    find: for (const way of ways) {
      for (let to = from, d; Math.abs(to - from) <= 80; await size(to)) {
        if (!(d = await run(UNCUT(uncut)))) { h = to; break find }
        to += d[way]
      }
      await size(from)
      if (way === ways[1]) throw new Error(`${url}: a block stays cut at an edge`)
    }
    console.log(`  ${w}x${h}`)
  }
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  await call('Target.closeTarget', { targetId })
  return Buffer.from(data, 'base64')
}

// fixture, part of the page, theme, file
const PHONE = [
  ['phone-4-question', 'chat', 'light', 'phone-chat'],
  ['phone-3-approval', 'chat', 'dark', 'phone-black'],
  // On a connected PC: 이 PC 의 설정 with 한도 보내기 on.
  ['phone-7-limits-on', 'settings', 'light', 'phone-settings'],
  // PC·봇 바꾸기 with several PCs: PC › 봇.
  ['phone-11-switch-pcs', 'sheet', 'light', 'phone-switcher'],
]
if (doing('phone')) {
  await browser()
  for (const lang of LANGS) {
    for (const [fixture, part, theme, file] of PHONE) {
      const png = await capture(page(`fixture=${fixture}&phone=${part}&lang=${lang}`), {
        w: 390, h: 760, scale: 2, ready: "document.readyState === 'complete'",
        before: `localStorage.setItem('pub_phone_theme', '${theme}')`, uncut: part,
      })
      save(`website/screens/${lang}/${file}.png`, png)
    }
  }
}

// ── The Widget ───────────────────────────────────────────────────────────────────────────────
if (doing('widget')) {
  await browser()
  const { widgetFields } = await import(pathToFileURL(join(root, 'relay/worker.js')).href)
  const { drawBoxes } = await import(pathToFileURL(join(plugin, 'src/draw.ts')).href)
  const layout = JSON.parse(readFileSync(join(plugin, 'public/widget/layout.json'), 'utf8'))
  const { version } = JSON.parse(readFileSync(join(plugin, 'app.json'), 'utf8'))
  const font = pathToFileURL(join(root, 'website/site/public/fonts/Pretendard-Regular.woff2')).href
  const M = 60_000, H = 60 * M, now = Date.now()
  for (const lang of LANGS) {
    const T = (ko, en) => (lang === 'ko' ? ko : en)
    // What a bridge sends (bridge/src/notify.ts WidgetView): made-up works, the account's limit on the last line.
    const view = {
      lang, pc: T('작업실 PC', 'Studio PC'), now, counts: { answer: 1, working: 2, done: 3 },
      rows: [
        { state: 'answer', title: T('결제 모듈', 'Payments'), line: T('재시도는 몇 번으로 할까요?', 'How many retries?'), at: now - 4 * M },
        { state: 'working', title: T('다크 모드', 'Dark mode'), line: T('설정 화면 색을 바꾸고 있어요.', 'Recoloring the settings screen.'), at: now - M, since: now - 12 * M },
        { state: 'working', title: T('로그인 버그', 'Login bug'), line: T('테스트를 돌리고 있어요.', 'Running the tests.'), at: now - 2 * M, since: now - 31 * M },
        { state: 'done', title: T('README 정리', 'README cleanup'), line: T('설치와 사용법 절을 다시 썼어요.', 'Rewrote install and usage.'), at: now - 9 * M },
        { state: 'done', title: T('배포', 'Deploy'), line: T('staging 에 올렸어요.', 'Shipped to staging.'), at: now - 40 * M },
        { state: 'done', title: T('리서치', 'Research'), line: T('논문 5편 요약을 끝냈어요.', 'Summarized 5 papers.'), at: now - 2 * H },
      ],
      limit: { kind: 'weekly', left: 62, minutes: 10080, resetsAt: now + 3 * 24 * H, at: now },
    }
    const f = widgetFields([view], 0, lang, version)
    // One box a line: the layout's containers are 28 px a line (224 = 8 lines), so the columns stay on the same lines.
    const svg = (v, w) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 288" width="${w}" height="288">${drawBoxes(layout[v].textObject.flatMap((b) =>
      (f[b.containerName] ?? '').split('\n').map((text, i) => ({ name: b.containerName, x: b.xPosition, y: b.yPosition + i * 28, w: b.width, h: 28, text, color: 4, border: false })),
    ))}</svg>`
    const html = `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:P;src:url(${font})}
      html,body{margin:0;background:#000}body{display:flex;gap:24px;width:${352 + 24 + 576}px}
      svg{display:block;fill:#39FF5C;font:400 19.5px P;text-anchor:middle}svg text{white-space:pre}</style>${svg('card', 352)}${svg('expanded', 576)}`
    const file = join(tmp, `widget-${lang}.html`)
    writeFileSync(file, html)
    const png = await capture(pathToFileURL(file).href, { w: 352 + 24 + 576, h: 288, scale: 1 })
    save(`website/screens/${lang}/widget.png`, png)
  }
}
if (ws) {
  await call('Browser.close').catch(() => {})
  await sleep(1000)
}
process.exit(0)
