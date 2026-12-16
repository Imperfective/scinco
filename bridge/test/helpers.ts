import type { VoiceManager } from '../src/voice.ts'
import type { AddressInfo } from 'node:net'
import { createBridgeServer } from '../src/server.ts'
import { TurnManager, type TurnManagerOptions } from '../src/turns.ts'
import { readSse } from '../src/adapters/sse.ts'
import { DEFAULT_ALLOWLIST } from '../src/policy.ts'
import type { Adapter, BridgeEvent } from '../src/types.ts'

export const TOKEN = 'test-token-123'

export async function startBridge(adapter: Adapter, extra: Partial<TurnManagerOptions> = {}, staticDir?: string, downloadDir?: string, voice?: VoiceManager) {
  const manager = new TurnManager({ adapter, allowlist: DEFAULT_ALLOWLIST, ...extra })
  const server = createBridgeServer({ manager, token: TOKEN, heartbeatMs: 60_000, staticDir, downloadDir, voice })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const api = async (method: string, path: string, body?: unknown, token: string | null = TOKEN) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body && method !== 'GET' ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, json: (await res.json()) as any }
  }
  /** Collects SSE events until `until` returns true or the stream ends. */
  const events = async (turnId: string, onEvent?: (ev: BridgeEvent) => void | Promise<void>, query = '') => {
    const res = await fetch(`${base}/events?turn=${turnId}${query}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    })
    if (res.status !== 200) throw new Error(`events ${res.status}`)
    const got: BridgeEvent[] = []
    for await (const msg of readSse(res.body!)) {
      const ev = JSON.parse(msg.data) as BridgeEvent
      got.push(ev)
      await onEvent?.(ev)
    }
    return got
  }
  return { base, api, events, manager, close: () => new Promise((r) => server.close(r)) }
}
