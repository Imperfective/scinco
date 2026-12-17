// The wake word's recordings and switch: every way out leaves the microphone off.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RATE } from '../src/wake.ts'
import { WakeControl, type WakeHost } from '../src/wake-control.ts'

/** Quiet, half a second of sound, quiet: one utterance. */
function said(): Uint8Array {
  const n = Math.round(RATE * 1.5), b = new Uint8Array(n * 2), v = new DataView(b.buffer)
  for (let i = 0; i < n; i++) {
    const t = i / RATE, on = t > 0.4 && t < 0.95
    v.setInt16(i * 2, Math.round((on ? 0.3 * Math.sin(2 * Math.PI * 180 * t) + 0.1 * Math.sin(2 * Math.PI * 1400 * t) : 0) * 32767 + ((i * 7919) % 13) - 6), true)
  }
  return b
}

function world(o: { speech?: boolean; mic?: boolean; stored?: Record<string, string> } = {}) {
  const w = {
    mic: false, opened: 0, idle: true, speech: o.speech ?? true, store: { ...o.stored } as Record<string, string>, phases: [] as string[],
    ctl: null as unknown as WakeControl,
  }
  const host: WakeHost = {
    load: async (k) => w.store[k] ?? '',
    save: async (k, v) => void (w.store[k] = v),
    microphone: async (on) => {
      if (on && o.mic === false) return false
      if (on) w.opened++
      w.mic = on
      return true
    },
    onAudio: (fn) => {
      const t = w.speech ? setTimeout(() => fn(said()), 5) : undefined
      return () => clearTimeout(t)
    },
    idle: () => w.idle,
    speaking: () => false,
    wake: () => {},
    changed: () => {
      const r = w.ctl?.view.rec
      const s = r ? `${r.phase} ${r.n}` : 'closed'
      if (w.phases.at(-1) !== s) w.phases.push(s)
    },
  }
  w.ctl = new WakeControl(host, '헤이 신코', { ready: 5, listen: 80, got: 5 })
  return w
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 400; i++) {
    if (f()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('timed out')
}

test('three takes in a row, then the microphone is off and nothing but their features is kept', async () => {
  const w = world()
  await w.ctl.load()
  await w.ctl.record()
  assert.deepEqual(w.phases.filter((p) => p !== 'closed'), ['ready 1', 'listen 1', 'got 1', 'ready 2', 'listen 2', 'got 2', 'ready 3', 'listen 3', 'got 3'])
  assert.deepEqual(w.ctl.view, { on: false, takes: 3, phrase: '헤이 신코' })
  assert.equal(w.mic, false)
  const kept = JSON.parse(w.store.wake_templates)
  assert.equal(kept.length, 3)
  assert.equal(kept[0][0].length < 30, true, 'frames of a few numbers, not audio')
})

test('a take that was not heard: says so, microphone off; once more goes on from there', async () => {
  const w = world({ speech: false })
  await w.ctl.load()
  await w.ctl.record()
  assert.deepEqual(w.ctl.view.rec, { phase: 'missed', n: 1 })
  assert.equal(w.mic, false)
  w.speech = true
  await w.ctl.again()
  assert.equal(w.ctl.view.takes, 3)
  assert.equal(w.mic, false)
})

test('no microphone: says so', async () => {
  const w = world({ mic: false })
  await w.ctl.load()
  await w.ctl.record()
  assert.deepEqual(w.ctl.view.rec, { phase: 'nomic', n: 1 })
  assert.equal(w.mic, false)
})

test('cancelling and leaving the app stop a recording at any point, with the microphone off', async () => {
  for (const at of ['ready 1', 'listen 1', 'got 1']) for (const stop of ['cancel', 'away'] as const) {
    const w = world({ speech: at === 'got 1' })
    await w.ctl.load()
    const run = w.ctl.record()
    await until(() => w.phases.includes(at))
    await (stop === 'cancel' ? w.ctl.cancel() : w.ctl.away(true))
    await run
    assert.equal(w.mic, false, `${stop} at ${at}`)
    assert.equal(w.ctl.view.rec, undefined, `${stop} at ${at}`)
    const n = w.opened
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(w.opened, n, 'no further take starts')
  }
})

test('turning it on without recordings records them first, then it is on', async () => {
  const w = world()
  await w.ctl.load()
  assert.equal(await w.ctl.setOn(true), 'record')
  assert.equal(w.ctl.view.on, false)
  await until(() => w.ctl.view.on)
  assert.equal(w.store.wake_on, '1')
  assert.equal(w.mic, false)
})

test('turning it on and cancelling the recording leaves it off', async () => {
  const w = world({ speech: false })
  await w.ctl.load()
  await w.ctl.setOn(true)
  await until(() => w.phases.includes('listen 1'))
  await w.ctl.cancel()
  assert.equal(w.ctl.view.on, false)
  w.speech = true
  await w.ctl.record()
  assert.equal(w.ctl.view.on, false, 'a later recording does not turn it on by itself')
})

test('it listens only while on, idle and open; off, delete and leaving turn the microphone off', async () => {
  const first = world()
  await first.ctl.load()
  await first.ctl.record()
  for (const stop of ['off', 'clear', 'away', 'busy', 'hidden'] as const) {
    const w = world({ stored: { ...first.store, wake_on: '1' } })
    await w.ctl.load()
    assert.deepEqual([w.ctl.view.on, w.ctl.view.takes], [true, 3])
    await w.ctl.tick()
    assert.equal(w.mic, true)
    if (stop === 'off') await w.ctl.setOn(false)
    else if (stop === 'clear') await w.ctl.clear()
    else if (stop === 'away') await w.ctl.away(true)
    else {
      if (stop === 'busy') w.idle = false
      await w.ctl.tick(stop === 'hidden')
    }
    assert.equal(w.mic, false, stop)
    if (stop === 'clear') assert.deepEqual([w.ctl.view.on, w.ctl.view.takes, w.store.wake_templates, w.store.wake_on], [false, 0, '[]', ''])
    if (stop === 'away') {
      await w.ctl.tick()
      assert.equal(w.mic, false, 'not while away')
      await w.ctl.away(false)
      await w.ctl.tick()
      assert.equal(w.mic, true, 'back')
    }
  }
})
