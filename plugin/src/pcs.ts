// Every PC in one place (docs/design/multi-pc.md): the level above the bots, PC → bot → session.
// The phone may be paired with several bridges ("links"). Each answers GET /pcs with its own card
// (`here`) and the PCs its Orca reaches; mergePcs() turns all of that into one list. A PC registered
// directly is just another bridge's own card, so both ways look and work the same from here on.

import type { BotCard } from './screens.ts'

/** One line of the PC list (bridge GET /pcs; `key`, `link` and kind `direct` are added here). */
export interface PcCard {
  id: string
  name: string
  kind: 'here' | 'env' | 'client' | 'ssh' | 'saved' | 'direct'
  /** on: everything works; limited: only talking to the bots it exposes; off: last known state. */
  state: 'on' | 'limited' | 'off'
  note?: string
  lastSeen?: number
  lastBot?: string
  bots: BotCard[]
  live: number
  asks: number
}

/**
 * 1.0.8: the owner's switch for a paired PC's limits, on the hub that reaches it (bridge GET /pcs/limits, pc-limits.ts).
 * Off: the hub keeps and shows none of them. `pc`: what the hub saw of that PC since it was turned off: `stopped` (it
 * heard it, at `at`), `sends` (an add-pc from before 1.0.8 there still sends, last at `at`; the hub drops it).
 */
export interface LimitSwitch {
  id: string
  on: boolean
  pc?: 'stopped' | 'sends'
  at?: number
  /** Off: since when (1.0.8, after review 29). */
  since?: number
}

export interface MergedPc extends PcCard {
  /** `<link>:<id>`, unique in the list. */
  key: string
  /** The bridge that reaches it. */
  link: string
  /** The bridge that reaches it answers (else nothing on this PC can be opened live). */
  up: boolean
}

/** A bridge this phone is paired with. The token only ever goes to this url, after its id was checked. */
export interface PcLink {
  /** The bridge id; `main` for the one paired first. */
  id: string
  name: string
  url: string
  token: string
  addr?: string
}

/** What one bridge said last, and whether it answers now. */
export interface LinkReport {
  link: string
  up: boolean
  /** When it last answered. */
  at: number
  cards: PcCard[]
}

/** The same PC under two links has the same name, give or take case and spaces. */
export const pcKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ')
/** The bridge's own PC (its bots are made, turned off and set up here); others are used, not managed. */
export const ownPc = (c?: Pick<PcCard, 'kind'>) => !c || c.kind === 'here' || c.kind === 'direct'

const STATE = { on: 0, limited: 1, off: 2 } as const
/** A PC seen two ways: the link that works best, and its own bridge before the hub. */
const rank = (c: MergedPc) => STATE[c.state] * 10 + (ownPc(c) ? 0 : 1)

/** One list from every bridge's report; `reports[0]` is the bridge paired first. */
export function mergePcs(reports: LinkReport[]): MergedPc[] {
  const best = new Map<string, MergedPc>()
  reports.forEach((r, i) => {
    for (const c of r.cards) {
      const card: MergedPc = {
        ...c, key: `${r.link}:${c.id}`, link: r.link, up: r.up, kind: c.kind === 'here' && i ? 'direct' : c.kind,
        // A bridge that does not answer: everything behind it is last known, nothing runs or asks.
        ...(r.up ? {} : { state: 'off' as const, live: 0, asks: 0, note: undefined, lastSeen: c.lastSeen ?? r.at, bots: c.bots.map((b) => ({ ...b, state: 'idle' as const, live: 0, asks: 0 })) }),
      }
      const name = pcKey(c.name)
      const was = best.get(name)
      if (!was || rank(card) < rank(was)) best.set(name, card)
    }
  })
  // What waits for the owner comes first, then the first bridge's own PC, then by state.
  return [...best.values()].sort((a, b) =>
    Number(b.asks > 0) - Number(a.asks > 0) || Number(b.kind === 'here') - Number(a.kind === 'here') || STATE[a.state] - STATE[b.state] || a.name.localeCompare(b.name))
}

/** Bots that started asking, or said something on their own, since `prev` (for the banners). */
export function pcNews(prev: MergedPc[] | undefined, now: MergedPc[]): Array<{ pc: MergedPc; bot: BotCard; kind: 'answer' | 'notice' }> {
  if (!prev) return []
  const out: ReturnType<typeof pcNews> = []
  for (const pc of now) {
    if (pc.state === 'off') continue
    const old = prev.find((p) => pcKey(p.name) === pcKey(pc.name))
    if (!old || old.state === 'off') continue // it just came on: not news
    for (const bot of pc.bots) {
      const was = old.bots.find((b) => b.id === bot.id)
      if (bot.state === 'answer' && was?.state !== 'answer') out.push({ pc, bot, kind: 'answer' })
      else if (was && bot.notice && bot.notice.turnId !== was.notice?.turnId) out.push({ pc, bot, kind: 'notice' })
    }
  }
  return out
}

/** The links kept on the phone, as JSON (a broken value is an empty list). */
export function parseLinks(json: string): PcLink[] {
  try {
    const list = JSON.parse(json || '[]') as PcLink[]
    return Array.isArray(list) ? list.filter((l) => l && typeof l.id === 'string' && typeof l.url === 'string' && typeof l.token === 'string') : []
  } catch {
    return []
  }
}
