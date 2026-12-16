// Voice replies: the plugin streams microphone PCM (16 kHz s16le mono) here; a faster-whisper
// worker (stt/stt_worker.py) turns it into text. While the owner speaks, the whole clip so far is
// re-transcribed whenever enough new audio arrived (live transcript); `end` runs a final pass.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { WIN } from './platform.ts'
import { HttpError } from './types.ts'

/** What the worker heard. `text` is '' when the clip held no usable speech (silence, noise or
 * only Whisper's made-up YouTube lines); `dropped` says what was thrown away and why. */
export interface SttResult {
  text: string
  seconds?: number
  dbfs?: number
  dropped?: string
}

export interface SttEngine {
  transcribe(pcm: Buffer, final: boolean): Promise<SttResult | string>
}

const BYTES_PER_S = 16000 * 2
/** Re-transcribe for the live view after this much new audio. */
const PARTIAL_EVERY = 1.2 * BYTES_PER_S
const MAX_CLIP = 60 * BYTES_PER_S
const IDLE_MS = 5 * 60_000

/** faster-whisper in a long-lived Python process; one request at a time, in order. */
export class WhisperWorker implements SttEngine {
  private proc: ChildProcessWithoutNullStreams | null = null
  private waiting = new Map<string, { resolve: (r: SttResult) => void; reject: (e: Error) => void }>()
  private dir = mkdtempSync(join(tmpdir(), 'glass-stt-'))
  private ready: Promise<void> | null = null

  private python: string
  private script: string
  private env: Record<string, string>

  constructor(python: string, script: string, env: Record<string, string> = {}) {
    this.python = python
    this.script = script
    this.env = env
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const proc = spawn(this.python, [this.script], {
      // Python on Windows reads and writes pipes in the PC's old code page: Korean text would not survive.
      env: { ...process.env, ...(WIN ? { PYTHONUTF8: '1' } : {}), ...this.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    this.proc = proc
    proc.stderr.on('data', () => {}) // model download / HF warnings
    this.ready = new Promise((resolve, reject) => {
      createInterface({ input: proc.stdout }).on('line', (line) => {
        let msg: Partial<SttResult> & { ready?: boolean; id?: string; error?: string }
        try {
          msg = JSON.parse(line)
        } catch {
          return
        }
        if (msg.ready) return resolve()
        const w = msg.id ? this.waiting.get(msg.id) : undefined
        if (!w) return
        this.waiting.delete(msg.id!)
        if (msg.error) w.reject(new Error(msg.error))
        else w.resolve({ text: msg.text ?? '', seconds: msg.seconds, dbfs: msg.dbfs, dropped: msg.dropped })
      })
      proc.on('exit', (code) => {
        const err = new Error(`stt worker exited (${code})`)
        reject(err)
        for (const w of this.waiting.values()) w.reject(err)
        this.waiting.clear()
        this.proc = null
        this.ready = null
      })
    })
    return this.ready
  }

  async transcribe(pcm: Buffer, final: boolean): Promise<SttResult> {
    await this.start()
    const id = randomBytes(6).toString('hex')
    const path = join(this.dir, `${id}.pcm`)
    writeFileSync(path, pcm)
    try {
      return await new Promise<SttResult>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject })
        this.proc!.stdin.write(JSON.stringify({ id, path, final }) + '\n')
      })
    } finally {
      rmSync(path, { force: true })
    }
  }

  /** Loads the model ahead of the first request (the first load takes a few seconds). */
  warm(): void {
    void this.start().catch(() => {})
  }
}

function asResult(r: SttResult | string): SttResult {
  return typeof r === 'string' ? { text: r } : r
}

interface Clip {
  chunks: Buffer[]
  bytes: number
  transcribedAt: number
  text: string
  busy: Promise<void> | null
  touched: number
}

export class VoiceManager {
  private clips = new Map<string, Clip>()

  private engine: SttEngine | null

  constructor(engine: SttEngine | null) {
    this.engine = engine
  }

  get enabled(): boolean {
    return this.engine !== null
  }

  private clip(id: string): Clip {
    const c = this.clips.get(id)
    if (!c) throw new HttpError(404, `unknown voice clip ${id}`)
    c.touched = Date.now()
    return c
  }

  open(): { id: string } {
    if (!this.engine) throw new HttpError(503, 'speech-to-text is not configured on the bridge (BRIDGE_STT_PYTHON)')
    for (const [id, c] of this.clips) if (Date.now() - c.touched > IDLE_MS) this.clips.delete(id)
    const id = randomBytes(9).toString('base64url')
    this.clips.set(id, { chunks: [], bytes: 0, transcribedAt: 0, text: '', busy: null, touched: Date.now() })
    return { id }
  }

  /** Appends PCM; kicks a live re-transcription when enough new audio arrived and none is running. */
  append(id: string, pcm: Buffer): { text: string; seconds: number } {
    const c = this.clip(id)
    if (c.bytes + pcm.length <= MAX_CLIP) {
      c.chunks.push(pcm)
      c.bytes += pcm.length
    }
    if (!c.busy && c.bytes - c.transcribedAt >= PARTIAL_EVERY) {
      const upto = c.bytes
      c.busy = this.engine!.transcribe(Buffer.concat(c.chunks), false)
        .then((r) => {
          if (upto >= c.transcribedAt) c.text = asResult(r).text
          c.transcribedAt = upto
        })
        .catch(() => {})
        .finally(() => (c.busy = null))
    }
    return { text: c.text, seconds: c.bytes / BYTES_PER_S }
  }

  peek(id: string): { text: string; seconds: number } {
    const c = this.clip(id)
    return { text: c.text, seconds: c.bytes / BYTES_PER_S }
  }

  async end(id: string): Promise<{ text: string; seconds: number }> {
    const c = this.clip(id)
    await c.busy
    this.clips.delete(id)
    const seconds = c.bytes / BYTES_PER_S
    const r = c.bytes > BYTES_PER_S / 4 ? asResult(await this.engine!.transcribe(Buffer.concat(c.chunks), true)) : { text: '', dropped: 'short' }
    // One line per finished clip, so a strange transcript can be traced to the audio behind it.
    const level = r.dbfs === undefined ? '' : ` ${r.dbfs}dBFS`
    console.log(`voice ${id} ${seconds.toFixed(1)}s${level} → ${r.text ? `${[...r.text].length} chars` : 'nothing'}${r.dropped ? ` (dropped: ${r.dropped})` : ''}`)
    return { text: r.text, seconds }
  }

  cancel(id: string): void {
    this.clips.delete(id)
  }
}
