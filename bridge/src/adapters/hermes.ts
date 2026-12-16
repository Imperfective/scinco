// hermes-agent api_server backend (gateway/platforms/api_server_runs.py):
//   POST /v1/runs {input, session_id}           -> {run_id}
//   GET  /v1/runs/{id}/events                    -> SSE of {event, run_id, ...}
//   POST /v1/runs/{id}/approval {choice, request_id?}
//   POST /v1/runs/{id}/stop
// Auth is `Authorization: Bearer <API_SERVER_KEY>`. The api_server platform must be enabled in
// hermes config; this adapter changes nothing on the hermes side.

import { readSse } from './sse.ts'
import { HttpError, type Adapter, type ApprovalChoice, type Emit, type TurnHandle } from '../types.ts'

export interface HermesOptions {
  baseUrl: string // e.g. http://127.0.0.1:8642
  apiKey: string
  /** Reusing one session id keeps the hermes conversation (and its prompt cache) across turns. */
  sessionId?: string
  fetchImpl?: typeof fetch
}

interface HermesRun {
  runId?: string
  ready: Promise<string>
  abort: AbortController
}

const TERMINAL: Record<string, 'completed' | 'failed' | 'cancelled'> = {
  'run.completed': 'completed',
  'run.failed': 'failed',
  'run.cancelled': 'cancelled',
  'run.interrupted': 'cancelled',
  'run.stopped': 'cancelled',
}

export class HermesAdapter implements Adapter {
  readonly name = 'hermes'
  private runs = new Map<string, HermesRun>()
  private opts: HermesOptions
  private fetch: typeof fetch

  constructor(opts: HermesOptions) {
    this.opts = { ...opts, baseUrl: opts.baseUrl.replace(/\/+$/, '') }
    this.fetch = opts.fetchImpl ?? fetch
  }

  private async call(path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const res = await this.fetch(`${this.opts.baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${this.opts.apiKey}`,
        ...(body === undefined ? { accept: 'text/event-stream' } : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
    if (!res.ok) throw new HttpError(502, `hermes ${path} -> ${res.status} ${await res.text().catch(() => '')}`)
    return res
  }

  start(turnId: string, text: string, emit: Emit): TurnHandle {
    const abort = new AbortController()
    let setReady!: (id: string) => void
    const run: HermesRun = { abort, ready: new Promise((r) => (setReady = r)) }
    this.runs.set(turnId, run)
    const finished = (async () => {
      const body: Record<string, unknown> = { input: text }
      if (this.opts.sessionId) body.session_id = this.opts.sessionId
      const created = (await (await this.call('/v1/runs', body, abort.signal)).json()) as { run_id?: string }
      if (!created.run_id) throw new Error('hermes did not return run_id')
      run.runId = created.run_id
      setReady(created.run_id)
      const stream = await this.call(`/v1/runs/${created.run_id}/events`, undefined, abort.signal)
      let ended = false
      for await (const msg of readSse(stream.body!)) {
        let ev: Record<string, unknown>
        try {
          ev = JSON.parse(msg.data)
        } catch {
          continue
        }
        ended = this.translate(ev, emit) || ended
        if (ended) break
      }
      if (!ended) emit({ type: 'done', status: 'failed', text: 'hermes event stream closed early' })
    })()
      .catch((err: unknown) => {
        emit({ type: 'done', status: abort.signal.aborted ? 'cancelled' : 'failed', text: String(err) })
      })
      .finally(() => this.runs.delete(turnId))
    return { finished }
  }

  /** Maps one hermes run event to bridge events. Returns true on the terminal event. */
  private translate(ev: Record<string, unknown>, emit: Emit): boolean {
    const name = String(ev.event ?? '')
    const str = (k: string) => (typeof ev[k] === 'string' ? (ev[k] as string) : undefined)
    if (name === 'message.delta') emit({ type: 'delta', text: str('delta') ?? '' })
    else if (name === 'tool.started') emit({ type: 'tool', name: str('tool') ?? 'tool', detail: str('preview'), phase: 'start' })
    else if (name === 'tool.completed') emit({ type: 'tool', name: str('tool') ?? 'tool', detail: str('preview'), phase: 'end' })
    else if (name === 'approval.request') {
      const command = str('command')
      const choices = (Array.isArray(ev.choices) ? ev.choices : ['once', 'deny']) as ApprovalChoice[]
      emit({
        type: 'approval_request',
        // request_id lets two queued approvals be answered individually; fall back to FIFO.
        id: str('request_id') ?? `${ev.run_id}:${ev.timestamp}`,
        summary: str('description') ?? command ?? 'approval needed',
        choices, command,
      })
    } else if (name in TERMINAL) {
      emit({ type: 'done', status: TERMINAL[name], text: str('output') ?? str('error') })
      return true
    }
    return false
  }

  async approve(turnId: string, approvalId: string, choice: ApprovalChoice): Promise<void> {
    const run = this.runs.get(turnId)
    if (!run) throw new HttpError(409, 'turn is not running')
    const runId = await run.ready
    const body: Record<string, unknown> = { choice }
    // Synthetic ids (no request_id from hermes) resolve the oldest pending approval.
    if (!approvalId.includes(':')) body.request_id = approvalId
    await this.call(`/v1/runs/${runId}/approval`, body)
  }

  async stop(turnId: string): Promise<void> {
    const run = this.runs.get(turnId)
    if (!run) return
    if (run.runId) {
      // Graceful: hermes emits run.cancelled/interrupted and the stream ends on its own.
      await this.call(`/v1/runs/${run.runId}/stop`, {}).catch(() => run.abort.abort())
    } else {
      run.abort.abort()
    }
  }
}
