// Continuity on the phone: the saved history (bridge GET /memory/snapshot) kept in the Even app's
// storage, so bots and sessions stay readable with the PC off or wiped. At most 2 MB, split into
// keys of at most 60 KB (the SDK documents no limit; real-device limits are still to be measured).

export interface MemMessage { role: 'user' | 'bot'; text: string; at: number }
export interface MemSession {
  id: string
  title: string
  pc: string
  updatedAt: number
  state?: 'answer' | 'working' | 'done'
  summary: string
  messages: MemMessage[]
  worker?: boolean
}
export interface MemBot { id: string; name: string; purpose: string; agent?: string; sessions: MemSession[]; elsewhere?: string }
export interface MemorySnapshot { at: number; pc: string; repo?: string; lastSync?: string; bots: MemBot[] }

export const CACHE_MAX = 2 * 1024 * 1024
const PART = 60 * 1024
const KEY = 'mem'

const size = (s: MemorySnapshot) => new TextEncoder().encode(JSON.stringify(s)).length

/** Drops the oldest messages of the oldest sessions (summaries stay) until it fits. */
export function trimSnapshot(s: MemorySnapshot, max = CACHE_MAX): MemorySnapshot {
  const out: MemorySnapshot = JSON.parse(JSON.stringify(s))
  if (size(out) <= max) return out
  const sessions = out.bots.flatMap((b) => b.sessions).sort((a, b) => a.updatedAt - b.updatedAt)
  for (const sess of sessions) {
    while (sess.messages.length) {
      sess.messages.shift()
      if (sess.messages.length % 5 === 0 && size(out) <= max) return out
    }
    if (size(out) <= max) return out
  }
  // Still too big: drop the oldest sessions entirely.
  while (size(out) > max) {
    const oldest = out.bots.flatMap((b) => b.sessions.map((x) => ({ b, x }))).sort((p, q) => p.x.updatedAt - q.x.updatedAt)[0]
    if (!oldest) break
    oldest.b.sessions = oldest.b.sessions.filter((x) => x !== oldest.x)
  }
  return out
}

type Get = (key: string) => Promise<string>
type Set = (key: string, value: string) => Promise<void>

export async function saveMemory(set: Set, s: MemorySnapshot): Promise<number> {
  const json = JSON.stringify(trimSnapshot(s))
  const parts = Math.ceil(json.length / PART) || 1
  for (let i = 0; i < parts; i++) await set(`${KEY}_${i}`, json.slice(i * PART, (i + 1) * PART))
  await set(`${KEY}_n`, String(parts))
  return json.length
}

export async function loadMemory(get: Get): Promise<MemorySnapshot | undefined> {
  const n = Number(await get(`${KEY}_n`).catch(() => '')) || 0
  if (!n) return undefined
  let json = ''
  for (let i = 0; i < n; i++) json += await get(`${KEY}_${i}`).catch(() => '')
  try {
    const s = JSON.parse(json) as MemorySnapshot
    return Array.isArray(s.bots) ? s : undefined
  } catch {
    return undefined
  }
}

/** A session as text for the read screen (newest at the end, like a chat). */
export function sessionText(s: MemSession, botName: string): string[] {
  const out: string[] = []
  if (s.summary) out.push(s.summary.replace(/\s+\n/g, '\n').trim(), '')
  for (const m of s.messages) {
    out.push(`${m.role === 'user' ? '나' : botName} · ${stamp(m.at)}`)
    out.push(m.text.trim(), '')
  }
  return out.length ? out : ['(기록 없음)']
}

export function stamp(t: number): string {
  if (!t) return ''
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
