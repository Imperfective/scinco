// Glasses notifications and the Widget, the phone's side (docs/design/notifications.md). Every PC paired
// through the relay gives this phone a code; the codes are kept where the Even app reads the Widget's
// settings, and the Even app sends them with the Widget's data request. Which kinds notify is kept here
// and told to every PC. What the owner sees in the app is reported, so it does not pop up again.

import type { PcLink } from './pcs.ts'

export type NotifyKind = 'answer' | 'failed' | 'done' | 'report'
export const NOTIFY_KINDS: readonly NotifyKind[] = ['answer', 'failed', 'done', 'report']

export interface BindReply { code: string | null; relay: string | null; kinds?: NotifyKind[]; bound?: boolean; polled?: number | null }
export interface SeenItem { bot: string; session: string; kind?: NotifyKind }

/** The codes by link, as kept on the phone. */
export function parseCodes(json: string): Record<string, string> {
  try {
    const o = JSON.parse(json || '{}') as Record<string, unknown>
    return o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1])) : {}
  } catch {
    return {}
  }
}

/** All kinds until the owner turned some off. All of them off is saved as "none", since "" is "never saved". */
export function parseKinds(saved: string): NotifyKind[] {
  if (!saved) return [...NOTIFY_KINDS]
  const on = saved.split(',')
  return NOTIFY_KINDS.filter((k) => on.includes(k))
}

export interface SyncHost {
  links: () => PcLink[]
  /** Only links that just answered (and were checked to be the paired PC) get a request. */
  up: (link: string) => boolean
  relay: string
  lang: string
  kinds: () => NotifyKind[]
  bind: (link: string, body: { code?: string; lang: string; kinds: NotifyKind[]; peers: string[] }) => Promise<BindReply>
}
export interface SyncState { codes: Record<string, string>; polled: number | null; bound: boolean; note: 'ok' | 'norelay' | 'old' | 'none' }

/** Asks every PC for its code. A PC that is off keeps the code it gave before; a removed one loses it. */
export async function syncCodes(h: SyncHost, before: Record<string, string>): Promise<SyncState> {
  const codes: Record<string, string> = {}
  let polled: number | null = null
  let bound = false
  let note: SyncState['note'] = 'none'
  const links = h.links().filter((l) => l.token)
  await Promise.all(links.map(async (l) => {
    if (!h.up(l.id)) {
      if (before[l.id]) codes[l.id] = before[l.id]
      return
    }
    try {
      // A PC whose name is not known yet still counts: with several PCs each title says which one it is.
      const peers = links.filter((x) => x.id !== l.id).map((x) => x.name || `?${x.id}`)
      const r = await h.bind(l.id, { ...(before[l.id] ? { code: before[l.id] } : {}), lang: h.lang, kinds: h.kinds(), peers })
      // The Even app asks one fixed relay: a PC on another relay (or none) cannot be reached by it.
      if (!r.code || r.relay?.replace(/\/+$/, '') !== h.relay.replace(/\/+$/, '')) return void (note = note === 'none' ? 'norelay' : note)
      codes[l.id] = r.code
      if (r.polled) polled = Math.max(polled ?? 0, r.polled)
      bound ||= !!r.bound
    } catch (err) {
      if (/404|no route|no notifications/.test(String(err))) note = note === 'none' ? 'old' : note
      else if (before[l.id]) codes[l.id] = before[l.id]
    }
  }))
  if (Object.keys(codes).length) note = 'ok'
  return { codes, polled, bound, note }
}

/** What the Widget's data request carries: always in the same order, so nothing is asked again in vain. */
export const codeValue = (codes: Record<string, string>) => Object.values(codes).sort().join(',')
