// The hero in a real browser: bringing a control into view (screen readers, find in page, automation) moves nothing.
// usage: node --test website/site/tools/hero.browser.test.mjs   (Chrome, Chromium or Edge; CHROME=<path> for another place)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = mkdtempSync(join(tmpdir(), 'scinco-site-'))
const { env } = process
const chrome = [env.CHROME, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe')]),
].find((p) => p && existsSync(p))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.avif': 'image/avif', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' }
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

let server, browser, profile, ws, url, id = 0
const waiting = new Map()
const call = (method, params = {}, sessionId) => new Promise((done, fail) => {
  waiting.set(++id, [done, fail])
  ws.send(JSON.stringify({ id, method, params, sessionId }))
})
async function open({ w, h, mobile = false, reduced = false }) {
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => call(method, params, sessionId)
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile })
  if (reduced) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const until = async (what, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await run(`!!(${what})`)) return
    throw new Error(`waited in vain for ${what}`)
  }
  await send('Page.navigate', { url })
  await until("document.querySelector('.hero.ready') && document.fonts.status === 'loaded'")
  return { run, until, close: () => call('Target.closeTarget', { targetId }) }
}

before(async () => {
  if (!chrome) return
  execFileSync(process.execPath, [join(site, 'build.mjs'), dist], { stdio: 'ignore' })
  const policy = readFileSync(join(dist, '_headers'), 'utf8').match(/Content-Security-Policy: (.*)/)[1]
  server = createServer((q, r) => {
    const path = new URL(q.url, 'http://x').pathname, file = join(dist, path.endsWith('/') ? path + 'index.html' : path)
    if (!existsSync(file)) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': policy }).end(readFileSync(file))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}/`
  profile = mkdtempSync(join(tmpdir(), 'scinco-hero-'))
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise((done, fail) => {
    let text = ''
    browser.stderr.on('data', (d) => { const m = /ws:\/\/\S+/.exec(text += d); if (m) done(m[0]) })
    setTimeout(() => fail(new Error('the browser did not start: ' + text)), 20000).unref()
  })
  ws = new WebSocket(address)
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), [done, fail] = waiting.get(m.id) ?? []
    if (done) m.error ? fail(new Error(m.error.message)) : done(m.result)
  }
  await new Promise((done) => { ws.onopen = done })
})
after(async () => {
  if (browser) {
    const gone = new Promise((done) => browser.once('exit', done))
    await call('Browser.close').catch(() => {})
    await Promise.race([gone, sleep(5000)])
    ws.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  server?.close()
  rmSync(dist, { recursive: true, force: true })
})

/** What has moved, if anything: the page, the stage, a layer in it; and whether the way out can be seen and pressed. */
const STATE = `(() => {
  const stage = document.querySelector('.hero-stage'), off = document.querySelector('.off'), r = off.getBoundingClientRect(), s = stage.getBoundingClientRect()
  const layers = [stage, ...stage.querySelectorAll('*')].filter((e) => !e.closest('code, .diff') && (e.scrollTop || e.scrollLeft)).map((e) => e.className + ' ' + e.scrollTop)
  return { stage: stage.scrollTop, layers, top: Math.round(s.top), inside: stage.parentElement.matches('.arrived'),
    off: r.top >= 68 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.off') === off }
})()`
/** Every control that can be seen in `root`, brought into view in every way; then time for the camera to follow. */
async function bring(page, root, inside) {
  const list = `[...document.querySelectorAll('${root} :is(a, button, [tabindex])')].filter((e) => e.getClientRects().length)`
  const count = await page.run(`${list}.length`)
  for (let i = 0; i < count; i++) for (const block of ['start', 'center', 'end', 'nearest', 'focus']) {
    const name = await page.run(`(() => { const e = ${list}[${i}]; ${block === 'focus' ? 'e.focus()' : `e.scrollIntoView({ block: '${block}', behavior: 'instant' })`}; return (e.textContent.trim() || e.className).slice(0, 30) })()`)
    for (const ms of [60, 320]) { // at once, and after the pause in which a half-way camera would set off
      await sleep(ms)
      assert.deepEqual(await page.run(STATE), { stage: 0, layers: [], top: 68, inside, off: inside }, `${block}: ${name}`)
    }
  }
  return count
}

for (const [name, view] of [['a wide window', { w: 1544, h: 784 }], ['a phone', { w: 390, h: 844, mobile: true }], ['a low phone', { w: 360, h: 640, mobile: true }], ['reduced motion', { w: 1440, h: 900, reduced: true }]]) {
  test(`${name}: bringing a control into view leaves the stage where it is`, { skip: !chrome && 'no Chrome here (CHROME=<path>)', timeout: 180000 }, async () => {
    const page = await open(view)
    await sleep(300)
    assert.ok(await bring(page, '.out', false) >= 6)
    await page.run("document.querySelector('.try').click()")
    await page.until("document.querySelector('.arrived .keys .hint')") // the question is there
    assert.ok(await bring(page, '.worn', true) >= 6)
    await page.run("document.querySelector('[data-g=tap]').click()")
    await page.until("!document.querySelector('.payoff').hidden")
    await sleep(700)
    assert.ok(await bring(page, '.worn', true) >= 8)
    // The stage cannot be scrolled at all, whoever tries.
    assert.equal(await page.run("(() => { const s = document.querySelector('.hero-stage'); s.scrollTop = 99; return s.scrollTop })()"), 0)
    await page.run("document.querySelector('.off').click()")
    await page.until("!document.querySelector('.hero.inside') && scrollY === 0")
    await page.close()
  })
}
