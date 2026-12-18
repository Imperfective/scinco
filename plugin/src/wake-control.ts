// The wake word's settings and its microphone, one state for the phone page and the glasses: whether it is on, how many
// of the three recordings exist, and a recording in progress. No DOM and no SDK here (public.ts wires both).
//
// Privacy: the audio stays in this WebView. Of a recording only its MFCC frames are kept (wake.ts). The microphone is
// on only while a take is heard, or while the app waits for the phrase (`tick`); every way out of either turns it off.

import { t as tr } from './i18n.ts'
import { WakeDetector, recordOnce, train, type WakeModel } from './wake.ts'

/** Recordings needed (and kept: the newest ones). */
export const TAKES = 3

export interface WakeRec {
  /** ready: the microphone opens. listen: say it now. got / missed: how that went. nomic: no microphone. */
  phase: 'ready' | 'listen' | 'got' | 'missed' | 'nomic'
  /** This take, 1 to TAKES. */
  n: number
}

export interface WakeView {
  on: boolean
  takes: number
  phrase: string
  rec?: WakeRec
}

export interface WakeHost {
  load(key: string): Promise<string>
  save(key: string, value: string): Promise<void>
  microphone(on: boolean): Promise<boolean>
  onAudio(fn: (pcm: Uint8Array) => void): () => void
  /** The app may listen for the phrase now (connected, nothing asked, the voice screens closed). */
  idle(): boolean
  /** The voice screens have the microphone. */
  speaking(): boolean
  /** The phrase was heard. */
  wake(): void
  changed(): void
}

/** The wake word can start voice input: switched on, and its three recordings exist. */
export function wakeActive(v: WakeView | undefined): boolean {
  return !!v && v.on && v.takes >= TAKES
}

/** Under the switch: on or off, how many of the three recordings exist, and what is next when some are missing. */
export function wakeState(on: boolean, takes: number): string {
  if (takes >= TAKES) return on ? tr('켜짐 · 목소리 {0}/3 등록됨', takes) : tr('꺼짐 · 목소리 {0}/3 등록됨', takes)
  return on ? tr('켜짐 · 목소리 {0}/3 · 녹음을 마치면 들어요', takes) : tr('꺼짐 · 목소리 {0}/3 · 켜면 남은 녹음부터 해요', takes)
}

/** The phone's microphone button: grey while the wake word is off, accent while the voice input it started listens. */
export type MicState = 'off' | 'ready' | 'listening'
export function micState(v: WakeView, listening: boolean): MicState {
  if (!wakeActive(v)) return 'off'
  return listening ? 'listening' : 'ready'
}

export interface WakeTiming { ready: number; listen: number; got: number }
/** `ready` also lets the sound of the tap on the glasses pass. */
const TIMING: WakeTiming = { ready: 500, listen: 5000, got: 1400 }

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((done) => {
  if (signal.aborted) return done()
  const t = setTimeout(done, ms)
  signal.addEventListener('abort', () => (clearTimeout(t), done()), { once: true })
})

export class WakeControl {
  private host: WakeHost
  private timing: WakeTiming
  private phrase: string
  private enabled = false
  private templates: number[][][] = []
  private model: WakeModel | null = null
  private detector: WakeDetector | null = null
  /** The microphone is on for the wake word. */
  private listening = false
  private rec: WakeRec | undefined
  /** Turn it on once the recordings are complete (it was switched on without them). */
  private thenOn = false
  private ctl: AbortController | null = null
  private run: Promise<void> = Promise.resolve()
  private seq = 0
  private gone = false

  constructor(host: WakeHost, phrase: string, timing: WakeTiming = TIMING) {
    this.host = host
    this.phrase = phrase
    this.timing = timing
  }

  get view(): WakeView {
    return { on: this.enabled, takes: Math.min(TAKES, this.templates.length), phrase: this.phrase, ...(this.rec ? { rec: { ...this.rec } } : {}) }
  }

  async load(): Promise<void> {
    this.enabled = (await this.host.load('wake_on')) === '1'
    try {
      const saved = JSON.parse((await this.host.load('wake_templates')) || '[]')
      this.templates = Array.isArray(saved) ? saved : []
    } catch {
      this.templates = []
    }
    this.rebuild()
    this.host.changed()
  }

  /** On or off. On without its recordings starts recording them, and turns it on after the last one. */
  async setOn(on: boolean): Promise<'on' | 'off' | 'record'> {
    if (on && !this.model) {
      void this.record(true)
      return 'record'
    }
    this.enabled = on
    if (!on) this.thenOn = false
    this.host.changed()
    await this.save()
    if (!on) await this.stopListening()
    return on ? 'on' : 'off'
  }

  /** Records what is missing, or all three again; resolves when it ends, is cancelled or a take was not heard. */
  record(thenOn = false): Promise<void> {
    return this.start(this.templates.length < TAKES ? this.templates.length + 1 : 1, thenOn)
  }

  /** The take that was not heard, once more. */
  again(): Promise<void> {
    return this.rec ? this.start(this.rec.n, this.thenOn) : this.record(this.thenOn)
  }

  /** Stops recording (what was recorded stays); resolves with the microphone off. */
  async cancel(): Promise<void> {
    const was = !!this.rec
    this.seq++
    this.ctl?.abort()
    this.ctl = null
    this.rec = undefined
    this.thenOn = false
    if (was) this.host.changed()
    await this.run
  }

  /** Deletes the recordings; without them it is off. */
  async clear(): Promise<void> {
    await this.cancel()
    this.templates = []
    this.enabled = false
    this.rebuild()
    this.host.changed()
    await this.stopListening()
    await this.save()
  }

  /** The phrase could be heard now: on, recorded, no recording running, the app in front and idle. */
  private could(hidden = false): boolean {
    return this.enabled && !!this.detector && !this.rec && !hidden && !this.gone && this.host.idle()
  }

  /**
   * The phone's microphone button: what hearing the phrase does (`host.wake`), whenever the phrase could be heard now.
   * When it could not (off, a recording, a voice input already open, not connected), nothing happens, as with the phrase.
   */
  tap(): boolean {
    if (!this.could()) return false
    this.host.wake()
    return true
  }

  /** Once a second: the microphone follows whether the app may listen for the phrase. */
  async tick(hidden = false): Promise<void> {
    const want = this.could(hidden)
    if (want && !this.listening) {
      this.listening = true
      const on = await this.host.microphone(true).catch(() => false)
      if (!on) this.listening = false
      this.detector?.reset()
    } else if (!want) await this.stopListening()
  }

  /** The app was left: nothing records or listens until it is back. */
  async away(gone: boolean): Promise<void> {
    this.gone = gone
    if (!gone) return
    await this.cancel()
    await this.stopListening()
  }

  /** PCM nobody else uses: to the detector while it listens, never anywhere else. */
  push(pcm: Uint8Array): void {
    if (this.listening && !this.rec) this.detector?.push(pcm)
  }

  private async start(n: number, thenOn: boolean): Promise<void> {
    const closed = this.cancel()
    const mine = this.seq
    this.show('ready', n) // at once: the recording screen is there before the microphone is
    await closed
    if (mine !== this.seq) return // another tap started or cancelled meanwhile
    const ctl = (this.ctl = new AbortController())
    this.thenOn = thenOn
    this.run = this.takes(n, ctl.signal).catch(() => {})
    await this.run
  }

  private show(phase: WakeRec['phase'], n: number): void {
    this.rec = { phase, n }
    this.host.changed()
  }

  private async takes(n: number, signal: AbortSignal): Promise<void> {
    if (this.host.speaking()) return this.show('nomic', n)
    this.show('ready', n)
    await this.stopListening()
    let mic = false
    const off = async () => {
      if (!mic) return
      mic = false
      await this.host.microphone(false).catch(() => false)
    }
    try {
      for (; !signal.aborted; n++) {
        this.show('ready', n)
        mic = true
        const on = await this.host.microphone(true).catch(() => false)
        if (signal.aborted) return
        if (!on) return this.show('nomic', n)
        await sleep(this.timing.ready, signal)
        if (signal.aborted) return
        this.show('listen', n)
        const heard = await recordOnce((fn) => this.host.onAudio(fn), this.timing.listen, signal)
        await off()
        if (signal.aborted) return
        if (!heard) return this.show('missed', n)
        this.templates = [...this.templates, heard].slice(-TAKES)
        this.rebuild()
        this.show('got', n)
        await this.save()
        await sleep(this.timing.got, signal)
        if (signal.aborted) return
        if (n >= TAKES) {
          this.rec = undefined
          if (this.thenOn) this.enabled = true
          this.thenOn = false
          this.host.changed()
          await this.save()
          return
        }
      }
    } finally {
      await off()
    }
  }

  private async stopListening(): Promise<void> {
    if (!this.listening) return
    this.listening = false
    this.detector?.reset()
    // The voice screens own the microphone once they are open, and turn it off themselves.
    if (!this.host.speaking()) await this.host.microphone(false).catch(() => false)
  }

  private async save(): Promise<void> {
    await this.host.save('wake_on', this.enabled ? '1' : '')
    // Only MFCC frames are kept (not the audio), rounded to keep the storage small.
    await this.host.save('wake_templates', JSON.stringify(this.templates.map((t) => t.map((f) => f.map((v) => Math.round(v * 100) / 100)))))
  }

  private rebuild(): void {
    this.model = this.templates.length >= TAKES ? train(this.templates.slice(-TAKES)) : null
    this.detector = this.model ? new WakeDetector(this.model) : null
    if (this.detector) this.detector.onWake = () => this.host.wake()
  }
}
