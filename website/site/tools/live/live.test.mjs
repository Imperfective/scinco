// The homepage's live glasses screen. usage: node --test website/site/tools/live/live.test.mjs   (needs `npm ci` in plugin/)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const committed = join(here, '../../public/live.js')
const tmp = mkdtempSync(join(tmpdir(), 'scinco-live-'))
const bundle = (name, ...args) => {
  const out = join(tmp, name)
  execFileSync(process.execPath, [join(here, 'bundle.mjs'), out, ...args], { stdio: 'ignore' })
  return out
}
const load = (file, ui) => import(`${pathToFileURL(file).href}?ui=${ui}`)
const full = bundle('full.mjs', '--full-metrics')

test('public/live.js is what the app and the demo give now (else run bundle.mjs)', () => {
  assert.equal(readFileSync(bundle('now.mjs'), 'utf8'), readFileSync(committed, 'utf8'))
})

for (const [says, ui] of [['ko', 'ko'], ['en', 'en'], ['ja', 'en'], ['zh', 'en']]) {
  const at = async (file) => load(file, ui)

  test(`${says}: every screen measures the same with the cut font tables as with the full ones`, async () => {
    const [a, b] = [await at(committed), await at(full)]
    for (const name of Object.keys(a.scenes)) {
      const [x, y] = [a.sceneOf(name, says), b.sceneOf(name, says)]
      for (let t = 0; t < x.ms; t += 200) assert.equal(a.draw(a.pageOf(x.ui(t))), b.draw(b.pageOf(y.ui(t))), `${name} at ${t}`)
    }
    for (const answer of [0, 1, 2]) {
      const [x, y] = [new a.Demo(says), new b.Demo(says)]
      for (let t = 0; t < 16000; t += 200) {
        for (const d of [x, y]) {
          if (t === 7000) for (let i = 0; i < answer; i++) d.gesture('down')
          if (t === 7200) d.gesture('tap')
          d.tick(200)
        }
        assert.equal(a.draw(x.page()), b.draw(y.page()), `answer ${answer} at ${t}`)
      }
    }
  })

  test(`${says}: request, question, answer, result`, async () => {
    const { Demo } = await at(committed)
    for (const answer of [0, 1, 2]) {
      const d = new Demo(says)
      d.tick(7000)
      assert.ok(d.asking)
      for (let i = 0; i < answer; i++) d.gesture('down')
      d.gesture('tap')
      assert.equal(d.phase, 'work')
      assert.equal(d.pick, answer)
      d.tick(6000)
      assert.equal(d.phase, 'done')
      assert.equal(d.ui.screen, 'result')
    }
  })

  test(`${says}: from anywhere, double taps reach the top and the hints reach the question`, async () => {
    const { Demo } = await at(committed)
    let seed = 7
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
    const screens = new Set()
    for (let run = 0; run < 150; run++) {
      const d = new Demo(says)
      if (run % 2) d.tick(7000)
      for (let i = 0; i < 25; i++) {
        d.gesture(['up', 'down', 'down', 'tap', 'tap', 'double'][rnd(6)])
        d.page()
        screens.add(d.ui.screen)
      }
      if (d.phase === 'start') d.tick(7000)
      if (d.phase === 'ask') {
        for (let i = 0; d.hint() && i < 12; i++) d.gesture(d.hint())
        assert.ok(d.asking, `stuck on ${d.ui.screen}`)
      }
      let n = 0
      while (d.gesture('double') !== 'exit') assert.ok(++n < 6, `no way up from ${d.ui.screen}`)
    }
    for (const s of ['bots', 'convo', 'result', 'full', 'list', 'session']) assert.ok(screens.has(s), s)
  })

  test(`${says}: the app asks for a second tap before the deploy`, async () => {
    const { sceneOf, needsTwoTaps } = await at(committed)
    assert.ok(needsTwoTaps(sceneOf('twice', says).ui(0)))
    assert.ok(needsTwoTaps(sceneOf('pcs', says).ui(7000)))
  })
}
