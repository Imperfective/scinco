// GET /memory/snapshot: what the phone keeps so history stays readable with the PC off or wiped
// (the plugin caches it, at most 2 MB, in the Even app's storage). Plain text over the paired
// channel: the phone never needs the repo key.
//
// Sources: this PC's bots and their finished turns, their worker sessions, and the sessions that
// came from other PCs at restore (continuity/archive.json, decrypted once by `scinco restore`).

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, paths, readJson } from './config.ts'
import { redact } from './redact.ts'

export interface SnapMessage { role: 'user' | 'bot'; text: string; at: number }
export interface SnapSession {
  id: string
  title: string
  /** PC name (or id) the session ran on. */
  pc: string
  updatedAt: number
  state?: 'answer' | 'working' | 'done'
  summary: string
  messages: SnapMessage[]
  worker?: boolean
}
export interface SnapBot { id: string; name: string; purpose: string; agent?: string; sessions: SnapSession[]; elsewhere?: string }
export interface Snapshot { at: number; pc: string; repo?: string; lastSync?: string; bots: SnapBot[] }

export interface WorkerInfo { id: string; name: string; state: 'answer' | 'working' | 'done'; summary: string; text?: string; updatedAt?: number }

interface SavedTurn { id: string; prompt: string; startedAt: number; events: Array<{ type: string; text?: string; at?: number }> }

export interface SnapshotBot { id: string; name: string; purpose: string; provider?: string; turnsFile?: string; off?: boolean; isDefault?: boolean }

const MAX_MESSAGES = 40
const MAX_TEXT = 4000
const clip = (s: string) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + ' …' : s)

export async function buildSnapshot(o: {
  stateDir: string
  bots: SnapshotBot[]
  workers?: (botId: string) => Promise<WorkerInfo[]>
  pcName?: string
}): Promise<Snapshot> {
  const config = loadConfig(o.stateDir)
  const p = paths(o.stateDir)
  const status = readJson<{ at?: string; elsewhere?: Record<string, string> }>(p.status, {})
  const archive = readJson<Record<string, SnapSession[]>>(join(p.root, 'archive.json'), {})
  const pc = config?.pcName ?? o.pcName ?? 'this PC'
  const bots: SnapBot[] = []
  for (const b of o.bots.filter((x) => !x.off)) {
    const sessions: SnapSession[] = []
    const turns = b.turnsFile && existsSync(b.turnsFile) ? readJson<SavedTurn[]>(b.turnsFile, []) : []
    const done = turns.filter((t) => t.events.some((e) => e.type === 'done'))
    if (done.length) {
      const messages: SnapMessage[] = done.flatMap((t) => {
        const d = t.events.find((e) => e.type === 'done')!
        return [
          { role: 'user' as const, text: clip(redact(t.prompt)), at: t.startedAt },
          { role: 'bot' as const, text: clip(redact((d.text ?? '').trim())), at: d.at ?? t.startedAt },
        ]
      }).slice(-MAX_MESSAGES)
      const last = messages.at(-1)!
      sessions.push({ id: `${config?.pcId ?? 'local'}-main`, title: `${b.name} · ${pc}`, pc, updatedAt: last.at, summary: oneLine(last.text), messages })
    }
    for (const w of (await o.workers?.(b.id).catch(() => [])) ?? []) {
      sessions.push({
        id: `${config?.pcId ?? 'local'}-w-${w.id.slice(0, 8)}`, title: w.name, pc, updatedAt: w.updatedAt ?? 0, state: w.state, worker: true,
        summary: clip(redact(w.summary)), messages: w.text ? [{ role: 'bot', text: clip(redact(w.text)), at: w.updatedAt ?? 0 }] : [],
      })
    }
    sessions.push(...(archive[b.id] ?? (b.isDefault ? archive.default : undefined) ?? []))
    sessions.sort((x, y) => y.updatedAt - x.updatedAt)
    bots.push({ id: b.id, name: b.name, purpose: b.purpose, ...(b.provider ? { agent: b.provider } : {}), sessions, ...(status.elsewhere?.[b.id] ? { elsewhere: status.elsewhere[b.id] } : {}) })
  }
  return { at: Date.now(), pc, ...(config ? { repo: config.repo } : {}), ...(status.at ? { lastSync: status.at } : {}), bots }
}

const oneLine = (s: string) => s.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? ''

/** Transcript Markdown (writer.renderTurn) back into messages. */
export function parseTranscript(md: string, bot: string): SnapMessage[] {
  const out: SnapMessage[] = []
  const re = /^### (.+?) · (\d{4}-\d{2}-\d{2} \d{2}:\d{2})[^\n]*\n\n([\s\S]*?)(?=\n### |\s*$)/gm
  for (const m of md.matchAll(re)) {
    const at = Date.parse(m[2].replace(' ', 'T') + ':00Z') || 0
    out.push({ role: m[1] === bot ? 'bot' : 'user', text: m[3].trim(), at })
  }
  return out
}

export function readArchive(stateDir: string): Record<string, SnapSession[]> {
  return readJson(join(paths(stateDir).root, 'archive.json'), {})
}

export const archiveFile = (stateDir: string) => join(paths(stateDir).root, 'archive.json')

export function fileText(f: string): string {
  return existsSync(f) ? readFileSync(f, 'utf8') : ''
}
