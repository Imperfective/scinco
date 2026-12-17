// Wake word ("헤이 신코" / "Hey Scinco"), on the phone only.
//
// The glasses microphone already streams 16 kHz s16le PCM into this WebView. While the wake word is
// on, nothing of it leaves the phone: an energy detector cuts the stream into short utterances
// (0.3-2.2 s), each is turned into MFCC frames and compared (DTW) with the owner's own recordings of
// the phrase (3, made in the settings on the phone or the glasses; only their MFCC frames are kept, not the audio). A close
// enough match starts listening exactly like a long press; only that speech goes to the PC.
//
// This is speaker-dependent template matching (the classic small keyword spotter): no model to
// download, a few kB of code, milliseconds of CPU per utterance. It knows the owner's voice saying
// the phrase, not the phrase in general; that is the trade-off for running in a WebView.

export const RATE = 16000
const FRAME = 400 // 25 ms
const HOP = 160 // 10 ms
const NFFT = 512
const NMEL = 26
const NCEP = 13
const MIN_MS = 300
const MAX_MS = 2200

/** s16le bytes -> float samples in [-1, 1). */
export function samples(pcm: Uint8Array): Float32Array {
  const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const out = new Float32Array(pcm.byteLength >> 1)
  for (let i = 0; i < out.length; i++) out[i] = v.getInt16(i * 2, true) / 32768
  return out
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

let melBank: Float64Array[] | null = null
function mel(): Float64Array[] {
  if (melBank) return melBank
  const toMel = (f: number) => 2595 * Math.log10(1 + f / 700)
  const fromMel = (m: number) => 700 * (10 ** (m / 2595) - 1)
  const lo = toMel(60)
  const hi = toMel(RATE / 2 - 200)
  const pts = Array.from({ length: NMEL + 2 }, (_, i) => Math.floor(((NFFT + 1) * fromMel(lo + ((hi - lo) * i) / (NMEL + 1))) / RATE))
  melBank = []
  for (let m = 1; m <= NMEL; m++) {
    const f = new Float64Array(NFFT / 2 + 1)
    for (let k = pts[m - 1]; k < pts[m]; k++) f[k] = (k - pts[m - 1]) / Math.max(1, pts[m] - pts[m - 1])
    for (let k = pts[m]; k < pts[m + 1]; k++) f[k] = (pts[m + 1] - k) / Math.max(1, pts[m + 1] - pts[m])
    melBank.push(f)
  }
  return melBank
}

/** MFCC frames (c1..c12 + log energy), mean-normalized per utterance (cancels the microphone). */
export function mfcc(x: Float32Array): number[][] {
  const bank = mel()
  const frames: number[][] = []
  const win = Float64Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)))
  for (let s = 0; s + FRAME <= x.length; s += HOP) {
    const re = new Float64Array(NFFT)
    const im = new Float64Array(NFFT)
    let e = 0
    for (let i = 0; i < FRAME; i++) {
      const v = (x[s + i] - 0.97 * (s + i > 0 ? x[s + i - 1] : 0)) * win[i]
      re[i] = v
      e += v * v
    }
    fft(re, im)
    const pow = new Float64Array(NFFT / 2 + 1)
    for (let k = 0; k <= NFFT / 2; k++) pow[k] = (re[k] * re[k] + im[k] * im[k]) / NFFT
    const logMel = bank.map((f) => Math.log(1e-10 + f.reduce((a, w, k) => a + w * pow[k], 0)))
    const c: number[] = []
    for (let n = 1; n < NCEP; n++) {
      let sum = 0
      for (let m = 0; m < NMEL; m++) sum += logMel[m] * Math.cos((Math.PI * n * (m + 0.5)) / NMEL)
      c.push(sum)
    }
    c.push(Math.log(1e-10 + e))
    frames.push(c)
  }
  if (!frames.length) return frames
  const mean = frames[0].map((_, j) => frames.reduce((a, f) => a + f[j], 0) / frames.length)
  return frames.map((f) => f.map((v, j) => v - mean[j]))
}

/** DTW distance between two MFCC sequences, normalized by the path length. */
export function dtw(a: number[][], b: number[][]): number {
  const n = a.length
  const m = b.length
  if (!n || !m) return Infinity
  // A band keeps it fast and stops absurd warps (a 3x faster or slower phrase is not a match).
  const band = Math.max(Math.abs(n - m), Math.ceil(Math.max(n, m) * 0.35))
  let prev = new Float64Array(m + 1).fill(Infinity)
  let prevLen = new Float64Array(m + 1)
  prev[0] = 0
  for (let i = 1; i <= n; i++) {
    const cur = new Float64Array(m + 1).fill(Infinity)
    const curLen = new Float64Array(m + 1)
    const j0 = Math.max(1, Math.floor((i * m) / n) - band)
    const j1 = Math.min(m, Math.ceil((i * m) / n) + band)
    for (let j = j0; j <= j1; j++) {
      let d = 0
      const x = a[i - 1]
      const y = b[j - 1]
      for (let k = 0; k < x.length; k++) d += (x[k] - y[k]) ** 2
      d = Math.sqrt(d)
      let best = prev[j - 1]
      let len = prevLen[j - 1]
      if (prev[j] < best) (best = prev[j]), (len = prevLen[j])
      if (cur[j - 1] < best) (best = cur[j - 1]), (len = curLen[j - 1])
      cur[j] = best + d
      curLen[j] = len + 1
    }
    prev = cur
    prevLen = curLen
  }
  return prev[m] / Math.max(1, prevLen[m])
}

/**
 * Cuts a PCM stream into utterances: speech = frame energy well above the running noise floor;
 * an utterance ends after 300 ms of quiet. Too short or too long ones are dropped.
 */
export class Segmenter {
  private floor = 0.004
  private buf: number[] = []
  private speaking = false
  private quiet = 0
  private pending = new Float32Array(0)
  onUtterance: (x: Float32Array) => void = () => {}

  push(pcm: Uint8Array): void {
    const x = samples(pcm)
    const all = new Float32Array(this.pending.length + x.length)
    all.set(this.pending)
    all.set(x, this.pending.length)
    let s = 0
    for (; s + HOP <= all.length; s += HOP) this.frame(all.subarray(s, s + HOP))
    this.pending = all.slice(s)
  }

  private frame(f: Float32Array): void {
    let e = 0
    for (const v of f) e += v * v
    const rms = Math.sqrt(e / f.length)
    const loud = rms > Math.max(0.01, this.floor * 3.5)
    if (!this.speaking) {
      // Slowly follow the background level while nobody speaks.
      this.floor = this.floor * 0.97 + rms * 0.03
      // Keep 150 ms of lead-in so the first consonant is not cut.
      this.buf.push(...f)
      if (this.buf.length > RATE * 0.15) this.buf.splice(0, this.buf.length - RATE * 0.15)
      if (loud) {
        this.speaking = true
        this.quiet = 0
      }
      return
    }
    this.buf.push(...f)
    this.quiet = loud ? 0 : this.quiet + 1
    const ms = (this.buf.length / RATE) * 1000
    if (this.quiet >= 30 || ms > MAX_MS + 400) {
      const keep = this.buf.slice(0, Math.max(0, this.buf.length - HOP * (this.quiet - 5)))
      this.speaking = false
      this.buf = []
      const len = (keep.length / RATE) * 1000
      if (len >= MIN_MS && len <= MAX_MS) this.onUtterance(Float32Array.from(keep))
    }
  }

  reset(): void {
    this.buf = []
    this.speaking = false
    this.quiet = 0
    this.pending = new Float32Array(0)
  }
}

export interface WakeModel {
  templates: number[][][]
  threshold: number
  /** Frames: an utterance much shorter or longer than the recordings is not the phrase. */
  minFrames: number
  maxFrames: number
}

/**
 * The threshold from the owner's own recordings: about as far as they are from each other (their
 * mean pairwise DTW distance). A short two-word phrase ("헤이 신코") sits close to look-alikes
 * ("신코", "헤이 미키"), so it is not loosened beyond that (scripts/public/wake-eval.sh).
 */
export function train(templates: number[][][]): WakeModel {
  const d: number[] = []
  for (let i = 0; i < templates.length; i++) for (let j = i + 1; j < templates.length; j++) d.push(dtw(templates[i], templates[j]))
  const mean = d.length ? d.reduce((a, b) => a + b, 0) / d.length : 10
  const lens = templates.map((t) => t.length)
  const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length)
  return { templates, threshold: Math.min(Math.max(mean * 1.05, 5), 16), minFrames: Math.floor(avg * 0.6), maxFrames: Math.ceil(avg * 1.7) }
}

/** Distance of an utterance to the model (the closest recording); Infinity when its length is off. */
export function score(model: WakeModel, x: Float32Array): number {
  const f = mfcc(x)
  if (model.minFrames && (f.length < model.minFrames || f.length > model.maxFrames)) return Infinity
  return Math.min(...model.templates.map((t) => dtw(f, t)))
}

export class WakeDetector {
  private seg = new Segmenter()
  private model: WakeModel
  private last = 0
  onWake: (distance: number) => void = () => {}

  constructor(model: WakeModel) {
    this.model = model
    this.seg.onUtterance = (x) => {
      const d = score(this.model, x)
      if (d <= this.model.threshold && Date.now() - this.last > 3000) {
        this.last = Date.now()
        this.onWake(d)
      }
    }
  }

  push(pcm: Uint8Array): void {
    this.seg.push(pcm)
  }

  reset(): void {
    this.seg.reset()
  }
}

/** Records one utterance for enrollment (the first one heard within `ms`); null when none was, or on abort. */
export function recordOnce(feed: (fn: (pcm: Uint8Array) => void) => () => void, ms = 4000, signal?: AbortSignal): Promise<number[][] | null> {
  return new Promise((resolve) => {
    const seg = new Segmenter()
    let stop = () => {}
    let ended = false
    const end = (frames: number[][] | null) => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      stop()
      resolve(frames)
    }
    const timer = setTimeout(() => end(null), ms)
    if (signal?.aborted) return end(null)
    signal?.addEventListener('abort', () => end(null), { once: true })
    seg.onUtterance = (x) => end(mfcc(x))
    stop = feed((pcm) => seg.push(pcm))
  })
}
