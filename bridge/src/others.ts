// Sessions no bridge bot started (0.7.2). The bot list showed, per bot, only the workers that bot
// started; workers a coordinator elsewhere started on this server's Orca (the owner's Mac-side bot
// running `orchestration worker-start --on` here, a deleted bot's leftovers, ...) were never shown.
// They now get group cards on the bot list, one per coordinator ("Even2 (Mac)"), or one
// "다른 곳에서 시작된 세션" card when the coordinator cannot be named.
//
// A group is not a conversation: it has no chat, no turns, no model. It only lists its sessions
// (live first, then finished) with the same session screens: view the content, "직접 지시" (typed
// into the worker's terminal / sent to its chat), and "세션 끄기/닫기" after the second tap on that
// one session. Nothing here stops or closes a session on its own: no bulk close, and "봇 삭제" of
// any bot never touches them.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { OrcaAdapter, type OrcaDirectory, type OrcaRunner, type WorkerRow } from './adapters/orca.ts'
import type { BotCard } from './bots.ts'
import { HttpError, OLD_SESSION_MS, type Adapter, type SessionInfo } from './types.ts'

/** One group: its card on the bot list, and the adapter that lists / stops / messages its workers. */
export interface GroupDef {
  id: string
  name: string
  purpose: string
  adapter: Pick<Adapter, 'sessions' | 'stopSession' | 'direct' | 'sessionSettings' | 'setSessionSettings'>
  /**
   * 0.7.4: can the bot behind this group be talked to from this server (its computer connected, the
   * bot shared)? Absent: never (leftovers of gone bots).
   */
  reach?: () => Promise<Reach>
}

/** Whether a group's bot can be reached from here; `reason` is one short line when it cannot. */
export interface Reach {
  ok: boolean
  reason?: string
  /** Sends the owner's words to that bot (only when ok). */
  send?: (text: string) => Promise<void>
}

/** The groups there are right now (a coordinator with no worker left here has no group). */
export type GroupSource = () => Promise<GroupDef[]>

/** Card name when the coordinator cannot be named. */
export const ELSEWHERE = '다른 곳에서 시작된 세션'

const flat = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()

/** A stable, URL-safe group id for a coordinator ("from-1a2b3c4d"). */
export function groupId(coordinator: string | null): string {
  return coordinator ? `from-${createHash('sha256').update(coordinator.replace(/\u00a0/g, ' ').trim()).digest('hex').slice(0, 8)}` : 'elsewhere'
}

/**
 * Names for coordinators, from `GLASS_COORDINATOR_NAMES` ("<coordinatedFrom>=<card name>", several
 * separated by `;` or new lines), e.g. "홍길동의 MacBook Pro=Even2 (Mac)".
 */
export function parseCoordinatorNames(spec: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of (spec ?? '').split(/[;\n]/)) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const from = part.slice(0, i).replace(/ /g, ' ').trim()
    const name = part.slice(i + 1).trim()
    if (from && name) out.set(from, name)
  }
  return out
}

/** The card name of a coordinator: its configured name, else the machine it runs on. */
export function coordinatorName(from: string | null, names: ReadonlyMap<string, string>): string {
  if (!from) return ELSEWHERE
  const key = from.replace(/ /g, ' ').trim()
  return names.get(key) ?? key
}

/** The sessions of one group, with what the owner closed kept off the list. */
export class SessionGroup {
  readonly id: string
  name: string
  purpose: string
  adapter: GroupDef['adapter']
  reachFn?: GroupDef['reach']
  private dismissed: Set<string>
  private save: () => void

  constructor(def: GroupDef, dismissed: Set<string>, save: () => void) {
    this.id = def.id
    this.name = def.name
    this.purpose = def.purpose
    this.adapter = def.adapter
    this.reachFn = def.reach
    this.dismissed = dismissed
    this.save = save
  }

  private isDismissed(s: SessionInfo): boolean {
    return this.dismissed.has(s.id) || (!!s.dispatchId && this.dismissed.has(s.dispatchId))
  }

  /** Live first (needs-answer, working), then finished; newest first inside each. */
  async sessions(): Promise<SessionInfo[]> {
    const now = Date.now()
    const rank = { answer: 0, working: 1, done: 2 }
    const rows = this.adapter.sessions ? await this.adapter.sessions().catch(() => []) : []
    return rows
      .filter((s) => !s.main && !s.test && !this.isDismissed(s))
      .map((s) => (s.state === 'done' && now - (s.updatedAt ?? 0) > OLD_SESSION_MS ? { ...s, old: true } : s))
      .sort((a, b) => rank[a.state] - rank[b.state] || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  }

  private async one(id: string): Promise<SessionInfo> {
    const s = (await this.sessions()).find((x) => x.id === id || x.dispatchId === id)
    if (!s) throw new HttpError(404, `no session ${id}`)
    return s
  }

  /**
   * The owner closed this one session (second tap on it). Live: that worker is stopped (it stays
   * listed, as finished). Finished: what Orca still holds for it is released, and it leaves this
   * list (only this list: the worker and its records stay in Orca).
   */
  async closeSession(id: string): Promise<{ id: string; action: 'stopped' | 'released' | 'dismissed'; warning?: string }> {
    const s = await this.one(id)
    if (s.state !== 'done') {
      if (!s.canStop || !this.adapter.stopSession) throw new HttpError(409, `${s.name} 은(는) 여기서 끌 수 없어요`)
      const r = await this.adapter.stopSession(s.id)
      return { id: s.id, action: r.action }
    }
    let action: 'released' | 'dismissed' = 'dismissed'
    let warning: string | undefined
    if (s.canStop && this.adapter.stopSession) {
      try {
        action = (await this.adapter.stopSession(s.id)).action === 'released' ? 'released' : 'dismissed'
      } catch (err) {
        warning = String(err instanceof Error ? err.message : err).slice(0, 200)
      }
    }
    this.dismissed.add(s.id)
    if (s.dispatchId) this.dismissed.add(s.dispatchId)
    this.save()
    return { id: s.id, action, ...(warning ? { warning } : {}) }
  }

  /** "직접 지시": straight into that worker. No bot carries it when its input is gone (409). */
  async direct(id: string, text: string): Promise<{ id: string; via: 'chat' | 'terminal' }> {
    const s = await this.one(id)
    if (!s.dispatchId || !this.adapter.direct) throw new HttpError(409, `${s.name} 에는 직접 보낼 수 없어요`)
    const r = await this.adapter.direct(s.id, text)
    if (r.via === 'glass') throw new HttpError(409, `${s.name} 의 입력이 닫혀 있어 보낼 수 없어요`)
    return { id: s.id, via: r.via }
  }

  /** 0.8.5: one session's model / effort, and changing it (same as a bot's session). */
  async sessionSettings(id: string) {
    const s = await this.one(id)
    if (!s.settings || !this.adapter.sessionSettings) throw new HttpError(409, `${s.name} 은(는) 여기서 모델을 바꿀 수 없어요`)
    return this.adapter.sessionSettings(s.id)
  }

  async setSessionSettings(id: string, change: { model?: string; effort?: string }) {
    const s = await this.one(id)
    if (!s.settings || !this.adapter.setSessionSettings) throw new HttpError(409, `${s.name} 은(는) 여기서 모델을 바꿀 수 없어요`)
    return this.adapter.setSessionSettings(s.id, change)
  }

  /** 0.7.4: can its bot be talked to from here (and if not, why, in one line). */
  async reach(): Promise<Reach> {
    if (!this.reachFn) return { ok: false, reason: '이 세션들을 띄운 봇이 꺼졌거나 삭제돼 말할 곳이 없어요' }
    return this.reachFn().catch((err) => ({ ok: false, reason: `연결을 확인하지 못했어요: ${String(err instanceof Error ? err.message : err).slice(0, 80)}` }))
  }

  /** "직접 말하기" to the group's bot (409 with the reason when it cannot be reached). */
  async talk(text: string): Promise<{ sent: true; to: string }> {
    const r = await this.reach()
    if (!r.ok || !r.send) throw new HttpError(409, r.reason ?? `${this.name} 에게는 여기서 말할 수 없어요`)
    await r.send(text)
    return { sent: true, to: this.name }
  }

  /**
   * "봇 끄기" on a group (0.7.4): the bot itself runs elsewhere and cannot be turned off from here;
   * its sessions running on this server are stopped (finished ones and their records stay).
   */
  async stopLive(): Promise<{ stopped: number; warnings: string[] }> {
    let stopped = 0
    const warnings: string[] = []
    for (const s of await this.sessions()) {
      if (s.state === 'done' || !s.canStop || !this.adapter.stopSession) continue
      try {
        await this.adapter.stopSession(s.id)
        stopped++
      } catch (err) {
        warnings.push(`${s.name}: ${String(err instanceof Error ? err.message : err).slice(0, 160)}`)
      }
    }
    return { stopped, warnings }
  }

  /** The group's card: live sessions, finished ones, and the newest session's words. */
  async card(): Promise<BotCard> {
    const [rows, reach] = await Promise.all([this.sessions(), this.reach()])
    const live = rows.filter((s) => s.state !== 'done')
    const asks = live.filter((s) => s.state === 'answer').length
    const newest = [...rows].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
    const updatedAt = newest?.updatedAt
    return {
      id: this.id, name: this.name, purpose: this.purpose, default: false, group: true,
      state: asks ? 'answer' : live.length ? 'working' : 'idle', live: live.length, asks, past: rows.length - live.length,
      last: newest ? flat(`${newest.name}: ${newest.summary}`).slice(0, 160) : '',
      ...(updatedAt ? { updatedAt } : {}),
      reach: { ok: reach.ok, ...(reach.reason ? { reason: reach.reason } : {}) },
    }
  }
}

/** Every group, kept by id across refreshes; one dismissed list (others-dismissed.json) for all. */
export class OtherSessions {
  private source: GroupSource
  private file?: string
  private groups = new Map<string, SessionGroup>()
  private order: string[] = []
  private dismissed = new Set<string>()

  constructor(source: GroupSource, dismissedFile?: string) {
    this.source = source
    this.file = dismissedFile
    if (dismissedFile && existsSync(dismissedFile)) {
      try {
        const saved = JSON.parse(readFileSync(dismissedFile, 'utf8'))
        for (const id of Array.isArray(saved) ? saved : []) if (typeof id === 'string') this.dismissed.add(id)
      } catch (err) {
        console.warn(`could not load ${dismissedFile}: ${err}`)
      }
    }
  }

  private save = (): void => {
    if (!this.file) return
    try {
      writeFileSync(this.file + '.tmp', JSON.stringify([...this.dismissed].slice(-2000)), { mode: 0o600 })
      renameSync(this.file + '.tmp', this.file)
    } catch (err) {
      console.warn(`could not save ${this.file}: ${err}`)
    }
  }

  /** Reads the groups there are now. A group that disappears stays reachable until the next one. */
  async refresh(): Promise<SessionGroup[]> {
    const defs = await this.source().catch((err) => {
      console.warn(`other sessions: ${err instanceof Error ? err.message : err}`)
      return null
    })
    if (!defs) return this.order.map((id) => this.groups.get(id)!).filter(Boolean)
    for (const d of defs) {
      const g = this.groups.get(d.id)
      if (g) Object.assign(g, { name: d.name, purpose: d.purpose, adapter: d.adapter, reachFn: d.reach })
      else this.groups.set(d.id, new SessionGroup(d, this.dismissed, this.save))
    }
    this.order = defs.map((d) => d.id)
    return this.order.map((id) => this.groups.get(id)!)
  }

  /** The group with this id (refreshing once when it is not known yet). */
  async get(id: string): Promise<SessionGroup | undefined> {
    if (!this.groups.has(id)) await this.refresh()
    return this.groups.get(id)
  }

  /** Is this a group id (`from-…` / `elsewhere`)? Bot ids never look like that. */
  static isGroupId(id: string | null | undefined): boolean {
    return !!id && (id === 'elsewhere' || /^from-[0-9a-f]{8}$/.test(id))
  }

  /** Cards of the groups that have sessions to show (live or finished). */
  async cards(): Promise<BotCard[]> {
    const list = await this.refresh()
    const cards = await Promise.all(list.map((g) => g.card()))
    return cards.filter((c) => c.live || c.past)
  }
}

/**
 * Demo groups for the fake backend: the owner's Mac-side bot with one live and two finished
 * workers on this server, plus one leftover of a removed bot.
 */
export function fakeGroups(): GroupSource {
  const t = Date.now()
  const mk = (rows: SessionInfo[]): GroupDef['adapter'] => ({
    async sessions() {
      return rows.map((s) => ({ ...s }))
    },
    async stopSession(id) {
      const s = rows.find((x) => x.id === id || x.dispatchId === id)
      if (!s) throw new Error(`no session ${id}`)
      const action = s.state === 'done' ? 'released' : 'stopped'
      Object.assign(s, { state: 'done', canStop: false, summary: '꺼짐 (소유자가 멈춤)', updatedAt: Date.now() })
      return { action }
    },
    async direct(id, text) {
      const s = rows.find((x) => x.id === id || x.dispatchId === id)
      if (!s) throw new Error(`no session ${id}`)
      if (s.state === 'done' && !s.canStop) return { via: 'glass' }
      Object.assign(s, { state: 'working', summary: `지시 받음: ${text}`.slice(0, 60), text: `${s.text ?? ''}\n\n소유자 지시: ${text}`.trim(), updatedAt: Date.now() })
      return { via: 'terminal' }
    },
  })
  const mac = mk([
    { id: 'fake-m1', dispatchId: 'ctx_mac1', canStop: true, name: 'scinco.dev 공식 사이트', state: 'working', summary: '랜딩 페이지 문구 다듬는 중', text: 'scinco.dev 랜딩 페이지를 만들고 있어요.\n[3/5] 문구 다듬는 중', updatedAt: t - 90_000 },
    { id: 'fake-m2', dispatchId: 'ctx_mac2', canStop: true, name: '브랜드 키트', state: 'answer', summary: '로고 시안 B 로 갈까요?', text: '로고 시안 3개를 만들었어요.\n\n확인 필요: 어느 시안으로 갈까요?\n- 시안 A\n- 시안 B (추천)\n- 시안 C', updatedAt: t - 30_000 },
    { id: 'fake-m3', dispatchId: 'ctx_mac3', canStop: false, name: 'G2 안경 연동 조사', state: 'done', summary: '조사 끝 · 보고서 정리함', text: 'G2 안경 연동 조사를 마쳤어요. hermes-agent 와 Orca 둘 다 가능해요.', updatedAt: t - 20 * 3600_000 },
    { id: 'fake-m4', dispatchId: 'ctx_mac4', canStop: true, name: 'README 줄 수 세기', state: 'done', summary: 'README.md 는 212줄', text: 'README.md 는 212줄이에요.', updatedAt: t - 40 * 60_000 },
  ])
  const left = mk([
    { id: 'fake-e1', dispatchId: 'ctx_old1', canStop: false, name: '삭제한 봇의 시험 세션', state: 'done', summary: '끝남 · stopped', text: '끝남 · stopped', updatedAt: t - 5 * 3600_000 },
  ])
  // FAKE_GROUP_REACH=1: the Mac-side bot can be talked to (its words land in its demo session).
  const macReach = async (): Promise<Reach> => process.env.FAKE_GROUP_REACH === '1'
    ? { ok: true, send: async (text) => void (await mac.direct!('fake-m1', text)) }
    : { ok: false, reason: 'Mac 이 이 서버에 연결돼 있지 않아요 (꺼졌거나 반납됨). 세션은 그대로 볼 수 있어요' }
  return async () => [
    { id: groupId('홍길동의 MacBook Pro'), name: 'Even2 (Mac)', purpose: '홍길동의 MacBook Pro 에서 시작한 이 서버의 세션', adapter: mac, reach: macReach },
    { id: groupId(null), name: ELSEWHERE, purpose: '어느 봇도 띄우지 않은 이 서버의 세션', adapter: left },
  ]
}

export interface OrcaGroupsOptions {
  directory: OrcaDirectory
  run: OrcaRunner
  /** Bots on the list (their workers are theirs) and every bot id ever made. */
  bots: () => { on: ReadonlySet<string>; known: ReadonlySet<string> }
  /** Coordinator names (GLASS_COORDINATOR_NAMES). */
  names?: ReadonlyMap<string, string>
}

/**
 * Which group a worker of this server's Orca belongs to, or null when a bot on the list started it.
 * A coordinator elsewhere (`coordinatedFrom`, e.g. the owner's Mac): its own group. A local worker
 * whose Run is tagged for a bot that is gone or off: "다른 곳에서 시작된 세션". Untagged local Runs
 * and unknown tags are Glass's (as before).
 */
export function groupOf(w: WorkerRow, tags: ReadonlyMap<string, string>, on: ReadonlySet<string>, known: ReadonlySet<string>): string | null {
  if (w.coordinatedFrom) return `from:${w.coordinatedFrom.replace(/\u00a0/g, ' ').trim()}`
  const tag = w.runId ? tags.get(w.runId) : undefined
  if (!tag || !known.has(tag) || on.has(tag)) return null
  return 'elsewhere'
}

/** The groups on this server's Orca: one per coordinator elsewhere, one for leftovers of gone bots. */
export function orcaGroups(o: OrcaGroupsOptions): GroupSource {
  const adapters = new Map<string, OrcaAdapter>()
  return async () => {
    const [rows, tags] = await Promise.all([o.directory.workers(), o.directory.runTags()])
    const { on, known } = o.bots()
    const keys = new Set<string>()
    for (const w of rows) {
      const k = groupOf(w, tags, on, known)
      if (k) keys.add(k)
    }
    // Remote coordinators by name, the leftovers last.
    const sorted = [...keys].sort((a, b) => Number(a === 'elsewhere') - Number(b === 'elsewhere') || a.localeCompare(b))
    return sorted.map((key) => {
      const from = key === 'elsewhere' ? null : key.slice(5)
      const id = groupId(from)
      let adapter = adapters.get(id)
      if (!adapter) {
        adapter = new OrcaAdapter({
          target: `group:${id}`, run: o.run, directory: o.directory,
          select: (w, t) => {
            const b = o.bots()
            return groupOf(w, t, b.on, b.known) === key
          },
        })
        adapters.set(id, adapter)
      }
      const name = coordinatorName(from, o.names ?? new Map())
      const purpose = from ? `${from} 에서 시작한 이 서버의 세션` : '목록에 없는 봇이 띄운 이 서버의 세션'
      return { id, name, purpose, adapter, ...(from ? { reach: () => reachOf(from, o.run) } : {}) }
    })
  }
}

/** `orca bot list --json` (the computers paired with this Orca and the bots they share), 15 s cache per runner. */
const botLists = new WeakMap<OrcaRunner, { at: number; value: Promise<any[]> }>()
async function pairedClients(run: OrcaRunner): Promise<Array<{ name: string; onClient: string; bots: Array<{ name?: string }> }>> {
  let c = botLists.get(run)
  if (!c || Date.now() - c.at > 15_000) {
    c = {
      at: Date.now(),
      value: run(['bot', 'list', '--json'], 20_000).then((r) => {
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).slice(0, 120))
        const j = JSON.parse(r.stdout)
        return (j.result ?? j).clients ?? []
      }),
    }
    botLists.set(run, c)
  }
  return c.value.catch((err) => {
    botLists.delete(run)
    throw err
  })
}

const norm = (t: string) => t.replace(/\u00a0/g, ' ').trim()

/**
 * 0.7.4: can the coordinator `from` (a computer name, e.g. the owner's Mac) be talked to from here?
 * Only when that computer is paired with this Orca right now and shares a bot; the owner's words
 * then go to that bot as a question (`orca orchestration send --to bot:<name> --on-client <id>`).
 */
export async function reachOf(from: string, run: OrcaRunner): Promise<Reach> {
  const client = (await pairedClients(run)).find((c) => norm(String(c.name ?? '')) === norm(from))
  if (!client) return { ok: false, reason: `${from} 이(가) 이 서버에 연결돼 있지 않아요 (꺼졌거나 반납됨). 세션은 그대로 볼 수 있어요` }
  const bot = (client.bots ?? []).map((b) => String(b.name ?? '')).find(Boolean)
  if (!bot) return { ok: false, reason: `${from} 은(는) 연결돼 있지만 이 서버에 내보인 봇이 없어 직접 말할 수 없어요` }
  return {
    ok: true,
    send: async (text) => {
      const r = await run(['orchestration', 'send', '--to', `bot:${bot}`, '--on-client', client.onClient, '--type', 'question',
        '--subject', `안경에서: ${text.slice(0, 60)}`, '--body', text, '--json'], 30_000)
      if (r.code !== 0) throw new HttpError(502, `${bot} 에게 보내지 못했어요: ${(r.stderr || r.stdout).slice(0, 160)}`)
    },
  }
}
