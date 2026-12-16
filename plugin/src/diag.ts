// Light device diagnostics for the bridge's GET /client-log: what the app sees on the real phone
// (screen, cards, SSE open/error, errors). No tokens or message text beyond short summaries.

type Entry = Record<string, unknown> & { at: number; ev: string }
const queue: Entry[] = []

export function diag(ev: string, data: Record<string, unknown> = {}): void {
  queue.push({ at: Date.now(), ev, ...data })
  if (queue.length > 120) queue.splice(0, queue.length - 120)
}

/** Posts the queue every `ms` with a snapshot; `flushSoon` sends early (screen changes, errors). */
export function startDiag(post: (entries: Entry[]) => Promise<unknown>, snapshot: () => Record<string, unknown>, ms = 5000) {
  let busy = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = async () => {
    if (busy) return
    busy = true
    const batch = queue.splice(0, queue.length)
    batch.push({ at: Date.now(), ev: 'tick', ...snapshot() })
    try {
      await post(batch.slice(-50))
    } catch {
      // bridge unreachable: keep the newest few for next time
      queue.unshift(...batch.filter((e) => e.ev !== 'tick').slice(-30))
    } finally {
      busy = false
    }
  }
  setInterval(() => void flush(), ms)
  return {
    flushSoon() {
      clearTimeout(timer)
      timer = setTimeout(() => void flush(), 300)
    },
  }
}
