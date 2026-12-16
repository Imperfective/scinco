// Wake word: segmenting a stream into utterances and matching it against recordings (synthetic
// vowel-like sounds; scripts/public/wake-eval.sh does the same with synthetic speech).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RATE, Segmenter, WakeDetector, mfcc, score, train } from '../src/wake.ts'

/** A "word": a sequence of (pitch, formant) vowels, each `ms` long, with a little noise. */
function word(parts: Array<[number, number]>, ms = 220, speed = 1, seed = 1): Float32Array {
  const per = Math.round((RATE * ms * speed) / 1000)
  const out = new Float32Array(per * parts.length)
  let s = seed
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5)
  parts.forEach(([f0, formant], p) => {
    for (let i = 0; i < per; i++) {
      const t = i / RATE
      let v = 0
      for (let h = 1; h * f0 < 4000; h++) v += Math.sin(2 * Math.PI * h * f0 * t) * Math.exp(-(((h * f0 - formant) / 400) ** 2))
      out[p * per + i] = 0.2 * v * Math.sin((Math.PI * i) / per) + rnd() * 0.004
    }
  })
  return out
}

function pcm(x: Float32Array, padMs = 400): Uint8Array {
  const pad = Math.round((RATE * padMs) / 1000)
  const b = new Uint8Array((x.length + pad * 2) * 2)
  const v = new DataView(b.buffer)
  for (let i = 0; i < x.length; i++) v.setInt16((pad + i) * 2, Math.round(x[i] * 32767), true)
  return b
}

/** What enrollment keeps: the utterance as the segmenter cut it (lead-in included). */
function cut(x: Float32Array): Float32Array {
  const seg = new Segmenter()
  let got: Float32Array | null = null
  seg.onUtterance = (u) => (got ??= u)
  seg.push(pcm(x))
  return got!
}

const WAKE: Array<[number, number]> = [[140, 700], [140, 2300], [130, 500], [150, 1200]]
const OTHER: Array<[number, number]> = [[140, 300], [140, 900], [130, 2600], [150, 600]]

test('segmenter: one utterance out of a stream with silence around it', () => {
  const seg = new Segmenter()
  const got: Float32Array[] = []
  seg.onUtterance = (x) => got.push(x)
  const stream = pcm(word(WAKE))
  for (let i = 0; i < stream.length; i += 640) seg.push(stream.subarray(i, i + 640))
  assert.equal(got.length, 1)
  assert.ok(Math.abs(got[0].length / RATE - 0.88) < 0.3, `length ${got[0].length / RATE}`)
})

test('wake: the recorded phrase (other speed, other take) wakes, another phrase does not', () => {
  const model = train([word(WAKE, 220, 0.92, 1), word(WAKE, 220, 1, 2), word(WAKE, 220, 1.1, 3)].map((w) => mfcc(cut(w))))
  assert.ok(score(model, cut(word(WAKE, 220, 1.05, 9))) <= model.threshold)
  assert.ok(score(model, cut(word(OTHER, 220, 1, 9))) > model.threshold)
  const det = new WakeDetector(model)
  let woke = 0
  det.onWake = () => woke++
  for (const w of [word(OTHER, 220, 1, 4), word(WAKE, 220, 0.97, 5)]) {
    const s = pcm(w)
    for (let i = 0; i < s.length; i += 640) det.push(s.subarray(i, i + 640))
  }
  assert.equal(woke, 1)
})
