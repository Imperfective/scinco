// Wake-word check with synthetic speech: scripts/public/wake-eval.sh makes the clips (piper TTS), this scores them.
import { readFileSync } from 'node:fs'
import { Segmenter, mfcc, train, score, WakeDetector } from "../plugin/src/wake.ts"
const dir = process.argv[2] ?? '/tmp/waketest/'
// Pad with 0.5 s of low noise on both sides, add background noise, scale level (like the glasses mic).
function clip(name: string, gain = 1, noise = 0.003): Uint8Array {
  const raw = readFileSync(dir + name)
  const pad = 8000
  const n = raw.length / 2 + pad * 2
  const out = new Uint8Array(n * 2)
  const v = new DataView(out.buffer)
  const r = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 2
  for (let i = 0; i < n; i++) {
    const s = i >= pad && i < n - pad ? r.getInt16((i - pad) * 2, true) * gain : 0
    v.setInt16(i * 2, Math.max(-32768, Math.min(32767, s + rnd() * noise * 32768)), true)
  }
  return out
}
function utter(name: string, gain = 1, noise = 0.003): Float32Array | null {
  const seg = new Segmenter()
  let got: Float32Array | null = null
  seg.onUtterance = (x) => (got ??= x)
  const pcm = clip(name, gain, noise)
  for (let i = 0; i < pcm.length; i += 3200) seg.push(pcm.subarray(i, i + 3200))
  return got
}
const model = train(['enroll-0.9.pcm', 'enroll-1.0.pcm', 'enroll-1.12.pcm'].map((f) => mfcc(utter(f)!)))
console.log('threshold', model.threshold.toFixed(2))
const fs = await import('node:fs')
const cases: Array<[string, number, number]> = [['pos-0.95.pcm', 1, 0.003], ['pos-1.05.pcm', 0.5, 0.003], ['pos-1.2.pcm', 1.5, 0.01], ['pos-1.05.pcm', 1, 0.02], ['other-voice.pcm', 1, 0.003]]
for (const f of fs.readdirSync(dir).filter((x: string) => x.startsWith('neg-')).sort()) cases.push([f, 1, 0.003], [f, 1, 0.02])
for (const [f, g, nz] of cases) {
  const u = utter(f, g, nz)
  console.log(f.padEnd(22), `gain ${g} noise ${nz}`.padEnd(20), u ? `${(u.length / 16000).toFixed(2)}s  d=${score(model, u).toFixed(2)} ${score(model, u) <= model.threshold ? 'WAKE' : '-'}` : 'no utterance')
}
// Streaming detector end-to-end.
const det = new WakeDetector(model)
let woke = 0
det.onWake = () => woke++
const s = clip('pos-1.05.pcm')
for (let i = 0; i < s.length; i += 640) det.push(s.subarray(i, i + 640))
console.log('detector woke', woke)
