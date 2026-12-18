// The phone's microphone by the message box: 헤이 신코 without saying it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RATE } from '../src/wake.ts'
import { TAKES, WakeControl, micState, wakeActive, type WakeHost, type WakeView } from '../src/wake-control.ts'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('../index.html')
const main = read('../src/main.ts')
const phone = read('../src/phone.ts')

/** Quiet, half a second of sound, quiet: one utterance. */
function said(): Uint8Array {
  const n = Math.round(RATE * 1.5), b = new Uint8Array(n * 2), v = new DataView(b.buffer)
  for (let i = 0; i < n; i++) {
    const t = i / RATE, on = t > 0.4 && t < 0.95
    v.setInt16(i * 2, Math.round((on ? 0.3 * Math.sin(2 * Math.PI * 180 * t) + 0.1 * Math.sin(2 * Math.PI * 1400 * t) : 0) * 32767 + ((i * 7919) % 13) - 6), true)
  }
  return b
}

function world(stored: Record<string, string> = {}) {
  const w = { mic: false, idle: true, woke: 0, store: { ...stored } as Record<string, string>, ctl: null as unknown as WakeControl }
  const host: WakeHost = {
    load: async (k) => w.store[k] ?? '',
    save: async (k, v) => void (w.store[k] = v),
    microphone: async (on) => ((w.mic = on), true),
    onAudio: (fn) => {
      const t = setTimeout(() => fn(said()), 5)
      return () => clearTimeout(t)
    },
    idle: () => w.idle,
    speaking: () => false,
    wake: () => void w.woke++,
    changed: () => {},
  }
  w.ctl = new WakeControl(host, '헤이 신코', { ready: 5, listen: 80, got: 5 })
  return w
}

/** Three recorded takes, as saved by the settings. */
async function recorded(): Promise<Record<string, string>> {
  const first = world()
  await first.ctl.load()
  await first.ctl.record()
  assert.equal(first.ctl.view.takes, TAKES)
  return first.store
}

const view = (on: boolean, takes: number): WakeView => ({ on, takes, phrase: '헤이 신코' })

test('the button is enabled only with the switch on and all three takes recorded', () => {
  assert.equal(micState(view(false, 3), false), 'off', 'switch off')
  for (const takes of [0, 1, 2]) {
    assert.equal(micState(view(true, takes), false), 'off', `${takes} takes`)
    assert.equal(micState(view(false, takes), false), 'off', `${takes} takes, switch off`)
  }
  assert.equal(micState(view(true, 3), false), 'ready', 'both')
  assert.equal(micState(view(true, 3), true), 'listening', 'the voice input it started listens')
  assert.equal(micState(view(false, 3), true), 'off', 'turned off meanwhile: grey again')
  assert.equal(wakeActive(undefined), false, 'no wake word (private edition)')
})

test('a tap goes into the same entry point as hearing the phrase', async () => {
  const w = world({ ...(await recorded()), wake_on: '1' })
  await w.ctl.load()
  assert.equal(w.ctl.tap(), true)
  assert.equal(w.woke, 1, 'host.wake: what main.ts runs when the phrase is heard (wakeSpeak)')
  // The detector, on hearing the phrase, calls the very same host.wake.
  const detector = (w.ctl as unknown as { detector: { onWake: () => void } }).detector
  detector.onWake()
  assert.equal(w.woke, 2)
  // main.ts: one function for both, and the button reaches it through WakeControl.tap.
  assert.match(main, /\bwake: wakeSpeak,/)
  assert.match(main, /function micTap\(\): void \{\n  if \(wakeListening\(\)\) return void act\('cancel'\)\n  wake\?\.tap\(\)\n\}/)
  assert.match(main, /mic: \(\) => \(wake \? micState\(wake\.view, wakeListening\(\)\) : undefined\),\n    micTap,/)
  assert.match(phone, /\$\('mic'\)\.onclick = \(\) => host\.micTap\(\)/)
})

test('a tap does nothing where the phrase would not be heard either', async () => {
  const takes = await recorded()
  const off = world(takes)
  await off.ctl.load()
  assert.equal(off.ctl.tap(), false, 'switch off')
  const few = world({ wake_on: '1' })
  await few.ctl.load()
  assert.equal(few.ctl.tap(), false, 'no recordings')
  const busy = world({ ...takes, wake_on: '1' })
  await busy.ctl.load()
  busy.idle = false
  assert.equal(busy.ctl.tap(), false, 'not idle: not connected, a voice input open, a question on the glasses')
  const gone = world({ ...takes, wake_on: '1' })
  await gone.ctl.load()
  await gone.ctl.away(true)
  assert.equal(gone.ctl.tap(), false, 'the app was left')
  const rec = world({ ...takes, wake_on: '1' })
  await rec.ctl.load()
  const run = rec.ctl.record()
  assert.equal(rec.ctl.tap(), false, 'a recording runs')
  await rec.ctl.cancel()
  await run
  for (const w of [off, few, busy, gone, rec]) assert.equal(w.woke, 0)
})

test('the button follows the switch at once, and is hidden without a wake word', async () => {
  const w = world(await recorded())
  await w.ctl.load()
  assert.equal(micState(w.ctl.view, false), 'off')
  await w.ctl.setOn(true)
  assert.equal(micState(w.ctl.view, false), 'ready')
  await w.ctl.clear()
  assert.equal(micState(w.ctl.view, false), 'off', 'deleting the recordings')
  // phone.ts: hidden when the host has no state, really disabled (not only grey) and saying why.
  assert.match(phone, /b\.hidden = !state/)
  assert.match(phone, /b\.disabled = off \|\| \(!connected && state !== 'listening'\)/)
  assert.match(phone, /tr\('설정에서 헤이 신코를 켜면 쓸 수 있어요'\)/)
  assert.match(html, /<div id="box">\s*<textarea id="prompt"[^>]*><\/textarea>\s*<button id="mic" type="button" hidden>/)
})
