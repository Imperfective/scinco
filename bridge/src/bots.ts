// Several bots (0.7.0). Each bot is its own long-lived agent conversation with its own turns,
// sessions and model settings: one TurnManager + one adapter per bot. Glass is the default bot and
// cannot be removed. The list (and the last bot the owner used) lives in bots.json.
//
// The backend decides what a bot is (BotBackend): on this server's Orca, a chat in the bot's own
// home folder (like Glass in glass-home); in the fake backend, a scripted adapter. A later backend
// (Orca on the owner's home PC) only has to implement the same interface.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile } from './platform.ts'
import type { NotifySource } from './notify.ts'
import type { OtherSessions } from './others.ts'
import { moveToTrash } from './trash.ts'
import type { TurnManager } from './turns.ts'
import { HttpError, type SessionInfo } from './types.ts'

export interface BotSpec {
  id: string
  name: string
  /** One line: what the bot is for. */
  purpose: string
  /** The bot's home folder (Orca backend). */
  home?: string
  /** Glass: the bot old clients talk to, never removed. */
  isDefault?: boolean
  createdAt: number
  /** Removed from the list ("봇 끄기"); its folder and turns are kept, it can be made again. */
  off?: boolean
  /** Scinco integrations: the agent this bot runs on (`claude-code`, `codex`, `acp:<agent>`). */
  provider?: string
  /** Scinco integrations: the project folder the agent works in (never trashed, unlike `home`). */
  folder?: string
}

/** One card of the bot list (GET /bots). */
export interface BotCard {
  id: string
  /** Scinco integrations: the agent the bot runs on (`claude-code`, `codex`, `acp:<agent>`). */
  agent?: string
  name: string
  purpose: string
  default: boolean
  /** answer: the bot or one of its sessions waits for the owner; working: it or a session works. */
  state: 'answer' | 'working' | 'idle'
  /** Live sessions it started (needs-answer + working). */
  live: number
  asks: number
  /** Its latest reply (or what it is doing), one line. */
  last: string
  updatedAt?: number
  /** The newest message it sent on its own (for banners: "<bot> 새 알림"). */
  notice?: { turnId: string; at: number }
  /**
   * 0.7.2: not a bot but a group of sessions no bridge bot started (one per coordinator elsewhere,
   * e.g. "Even2 (Mac)"). No conversation: opening it shows its sessions.
   */
  group?: boolean
  /** Groups: finished sessions on its list. */
  past?: number
  /** A bot on another PC (pcs.ts): `id` is `pc-<hex8>.<bot>`. */
  remote?: boolean
  /** Groups (0.7.4): can its bot be talked to from here; `reason` (one line) when not. */
  reach?: { ok: boolean; reason?: string; open?: string }
  /** Its Orca Items in "Needs you" are not (all) counted here: why, one line. */
  itemsNote?: string
}

/** What makes and drives bots on one backend. */
export interface BotBackend {
  readonly name: string
  /** Prepares a new bot (its home folder, rules, ...). Absent: this backend cannot make bots. */
  prepare?(bot: BotSpec): Promise<BotSpec>
  /** The first message a new bot gets (it introduces itself; on Orca it also makes its Run). */
  firstMessage?(bot: BotSpec): string
  /** "봇 삭제": unregisters the bot in the backend (Orca: hides its folder). Files are not touched. */
  forget?(bot: BotSpec): Promise<{ warning?: string }>
}

export interface RegistryOptions {
  backend: BotBackend
  /** Glass. */
  defaultBot: Omit<BotSpec, 'createdAt' | 'isDefault'>
  /** bots.json (optional: without it the list is in memory only). */
  file?: string
  /** New bots' ids start with this (shared Orca: never the same run tag as another bridge's bot). */
  idPrefix?: string
  /** Builds the conversation of one bot (its adapter, state files). */
  make: (bot: BotSpec) => TurnManager
  /** "봇 삭제" moves the bot's folder and these files to `<trashDir>/<id>-<time>/` (kept 7 days). */
  trashDir?: string
  stateFiles?: (bot: BotSpec) => string[]
  /** 0.7.2: sessions no bot started, as group cards after the bots. */
  others?: OtherSessions
}

const flat = (t: string) => t.replace(/[#*`>|]/g, '').replace(/\s+/g, ' ').trim()

/** A folder-safe id from the name ("Research Bot" -> research-bot; Hangul only -> bot-<hex>). */
export function botId(name: string, taken: ReadonlySet<string>): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
  // Group ids of other sessions (0.7.2: "elsewhere", "from-<hex8>") are never bot ids.
  let id = slug.length >= 2 && !/^(elsewhere|from-[0-9a-f]{8})$/.test(slug) ? slug : `bot-${Math.random().toString(16).slice(2, 6)}`
  for (let n = 2; taken.has(id); n++) id = `${slug.length >= 2 ? slug : 'bot'}-${n}`
  return id
}

export class BotRegistry {
  private bots: BotSpec[] = []
  /** Deleted bots' ids: never reused, and their old Runs stay theirs (not Glass's). */
  private deleted: string[] = []
  private managers = new Map<string, TurnManager>()
  private opts: RegistryOptions
  /** The bot the owner used last: clients open there. */
  last: string

  constructor(opts: RegistryOptions) {
    this.opts = opts
    const def: BotSpec = { ...opts.defaultBot, isDefault: true, createdAt: 0 }
    let saved: { bots?: BotSpec[]; last?: string; deleted?: string[] } = {}
    if (opts.file && existsSync(opts.file)) {
      try {
        saved = JSON.parse(readFileSync(opts.file, 'utf8'))
      } catch (err) {
        console.warn(`could not load ${opts.file}: ${err}`)
      }
    }
    const others = (saved.bots ?? []).filter((b) => b && typeof b.id === 'string' && b.id !== def.id && !b.isDefault)
    this.bots = [def, ...others]
    this.deleted = (saved.deleted ?? []).filter((x) => typeof x === 'string')
    this.last = saved.last && this.on(saved.last) ? saved.last : def.id
  }

  /** One bot over a given conversation (tests, and the server's single-manager form). */
  static single(manager: TurnManager): BotRegistry {
    const r = new BotRegistry({ backend: { name: manager.adapterName }, defaultBot: { id: 'glass', name: manager.bot, purpose: '' }, make: () => manager })
    return r
  }

  get defaultId(): string {
    return this.bots[0].id
  }

  get canCreate(): boolean {
    return !!this.opts.backend.prepare
  }

  get adapterName(): string {
    return this.manager().adapterName
  }

  /** Bots on the list, Glass first, then in the order they were made. */
  list(): BotSpec[] {
    return this.bots.filter((b) => !b.off)
  }

  /** Every bot, turned-off ones too (Continuity saves them; deleted ones are gone). */
  all(): readonly BotSpec[] {
    return this.bots
  }

  /** Ids of every bot ever made (removed ones too): their Runs stay theirs. */
  known(): ReadonlySet<string> {
    return new Set([...this.bots.map((b) => b.id), ...this.deleted])
  }

  private on(id: string): BotSpec | undefined {
    return this.bots.find((b) => b.id === id && !b.off)
  }

  spec(id?: string | null): BotSpec {
    const b = this.on(id || this.defaultId)
    if (!b) throw new HttpError(404, `no bot ${id}`)
    return b
  }

  /** The conversation of one bot (default: Glass). Started on first use. */
  manager(id?: string | null): TurnManager {
    const bot = this.spec(id)
    let m = this.managers.get(bot.id)
    if (!m) {
      m = this.opts.make(bot)
      this.managers.set(bot.id, m)
    }
    return m
  }

  /** Starts every bot on the list (their watchers hear worker reports from the start). */
  startAll(): void {
    for (const b of this.list()) this.manager(b.id)
  }

  /** The bot that owns a turn (turn ids are unique across bots). */
  forTurn(turnId: string | null | undefined): TurnManager | undefined {
    if (!turnId) return undefined
    for (const m of this.managers.values()) if (m.has(turnId)) return m
    return undefined
  }

  private save(): void {
    const file = this.opts.file
    if (!file) return
    try {
      const bots = this.bots.filter((b) => !b.isDefault)
      writeFileSync(file + '.tmp', JSON.stringify({ bots, last: this.last, ...(this.deleted.length ? { deleted: this.deleted } : {}) }, null, 1), { mode: 0o600 })
      replaceFile(file + '.tmp', file)
    } catch (err) {
      console.warn(`could not save ${file}: ${err}`)
    }
  }

  /** The owner opened this bot (clients open there next time). */
  open(id: string): BotSpec {
    const bot = this.spec(id)
    if (this.last !== bot.id) {
      this.last = bot.id
      this.save()
    }
    return bot
  }

  /** 0.7.2: the groups of sessions no bot started (absent: none). */
  get others(): OtherSessions | undefined {
    return this.opts.others
  }

  /** Every bot and every group of other sessions, for notifications (notify.ts). */
  async notifySources(): Promise<NotifySource[]> {
    const groups = (await this.opts.others?.refresh().catch(() => [])) ?? []
    return [
      ...this.list().map((b) => {
        const m = this.manager(b.id)
        return { ref: b.id, name: b.name, news: () => m.news(), main: () => m.mainSession(), sessions: () => m.backendSessions() }
      }),
      ...groups.map((g) => ({ ref: g.id, name: g.name, sessions: () => g.sessions() })),
    ]
  }

  /** The bot list with each bot's state, live sessions and latest words; then the groups (0.7.2). */
  async cards(): Promise<BotCard[]> {
    const [bots, groups] = await Promise.all([this.botCards(), this.opts.others?.cards().catch(() => []) ?? []])
    return [...bots, ...groups]
  }

  private async botCards(): Promise<BotCard[]> {
    return Promise.all(this.list().map(async (bot) => {
      const m = this.manager(bot.id)
      const rows: SessionInfo[] = await m.sessions().catch(() => [m.mainSession()])
      const main = rows.find((s) => s.main) ?? m.mainSession()
      const workers = rows.filter((s) => !s.main && !s.test && !s.item)
      const items = rows.filter((s) => s.item)
      const live = workers.filter((s) => s.state !== 'done')
      const asks = live.filter((s) => s.state === 'answer').length + (main.state === 'answer' || rows.some((s) => s.test) ? 1 : 0) + items.length
      const state: BotCard['state'] = asks ? 'answer' : main.state === 'working' || live.length ? 'working' : 'idle'
      const notice = m.lastNotice()
      const updatedAt = Math.max(main.updatedAt ?? 0, ...[...workers, ...items].map((s) => s.updatedAt ?? 0)) || undefined
      const note = m.itemsNote
      return {
        id: bot.id, name: bot.name, purpose: bot.purpose, default: !!bot.isDefault, state, ...(bot.provider ? { agent: bot.provider } : {}), live: live.length, asks,
        last: flat(main.summary ?? '').slice(0, 160), ...(updatedAt ? { updatedAt } : {}),
        ...(notice ? { notice: { turnId: notice.turnId, at: notice.at } } : {}), ...(note ? { itemsNote: note } : {}),
      }
    }))
  }

  /**
   * "+ 새 봇": prepares the bot (Orca: its home folder with rules copied from Glass), starts its
   * conversation and sends its first message. A removed bot of the same name comes back instead.
   */
  async create(name: string, purpose: string, extra: Pick<BotSpec, 'provider' | 'folder'> = {}): Promise<{ bot: BotSpec; turnId: string | null; revived: boolean }> {
    if (!this.opts.backend.prepare) throw new HttpError(501, `${this.opts.backend.name} 백엔드는 새 봇을 만들 수 없어요`)
    name = flat(name).replace(/^["'“”‘’]+|["'“”‘’.]+$/g, '').slice(0, 24).trim()
    purpose = flat(purpose).slice(0, 200)
    if (!name) throw new HttpError(400, '봇 이름이 필요해요')
    if (!purpose) throw new HttpError(400, '봇이 할 일이 필요해요')
    const same = (b: BotSpec) => b.name.toLowerCase() === name.toLowerCase()
    if (this.list().some(same)) throw new HttpError(409, `${name} 봇이 이미 있어요`)
    const old = this.bots.find((b) => b.off && same(b))
    const draft: BotSpec = old
      ? { ...old, purpose, off: false, ...extra }
      : { id: botId(this.opts.idPrefix ? `${this.opts.idPrefix} ${name}` : name, this.known()), name, purpose, createdAt: Date.now(), ...extra }
    let bot: BotSpec
    try {
      bot = await this.opts.backend.prepare(draft)
    } catch (err) {
      throw err instanceof HttpError ? err : new HttpError(502, `봇을 만들지 못했어요: ${String(err instanceof Error ? err.message : err).slice(0, 200)}`)
    }
    if (old) Object.assign(old, bot, { off: false })
    else this.bots.push(bot)
    this.last = bot.id
    this.save()
    const m = this.manager(bot.id)
    const first = this.opts.backend.firstMessage?.(bot)
    const turnId = first ? m.startTurn(first) : null
    return { bot, turnId, revived: !!old }
  }

  /** Stops every live session `m` started (only those; finished ones and other bots' stay). */
  private async stopLive(m: TurnManager, warnings: string[]): Promise<number> {
    const why = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 200)
    let stopped = 0
    const rows = await m.sessions().catch((err) => (warnings.push(`세션 목록: ${why(err)}`), []))
    for (const s of rows) {
      if (s.main || s.test || s.state === 'done' || !s.canStop) continue
      try {
        await m.closeSession(s.id)
        stopped++
      } catch (err) {
        warnings.push(`${s.name}: ${why(err)}`)
      }
    }
    return stopped
  }

  /**
   * "봇 끄기" (0.7.3, from the bot screen after a confirm): stops what the bot is doing and every
   * session it runs, and keeps everything (folder, notes, conversation, finished sessions). A bot
   * made with "+ 새 봇" also has its chat closed and leaves the list (it comes back by making it
   * again with the same name); Glass, the default bot, stays on the list with its chat, idle, and
   * wakes up on the next message.
   */
  async turnOff(id: string): Promise<{ id: string; name: string; stopped: number; kept: boolean; warnings: string[] }> {
    const bot = this.spec(id)
    const warnings: string[] = []
    const m = this.manager(bot.id)
    await m.stop().catch((err) => warnings.push(`대화 멈추기: ${String(err?.message ?? err).slice(0, 200)}`))
    const stopped = await this.stopLive(m, warnings)
    if (bot.isDefault) return { id: bot.id, name: bot.name, stopped, kept: true, warnings }
    const r = await this.remove(bot.id)
    if (r.warning) warnings.push(`채팅 닫기: ${r.warning}`)
    return { id: bot.id, name: bot.name, stopped, kept: false, warnings }
  }

  /**
   * Continuity restore: a bot that came from another PC (already in bots.json, its home files in
   * place) is registered in the backend and gets its first message on this PC (a new session that
   * reads CONTINUE.md). The default bot only gets the message.
   */
  async adopt(id: string, message: string): Promise<string | null> {
    const bot = this.spec(id)
    if (!bot.isDefault && this.opts.backend.prepare) {
      Object.assign(bot, await this.opts.backend.prepare(bot))
      this.save()
    }
    return this.manager(bot.id).startTurn(message)
  }

  /** "봇 끄기" (0.7.0): ends the bot's conversation and takes it off the list; its folder stays. */
  async remove(id: string): Promise<{ id: string; warning?: string }> {
    const bot = this.spec(id)
    if (bot.isDefault) throw new HttpError(409, `${bot.name} 은(는) 기본 봇이라 끌 수 없어요`)
    const m = this.managers.get(bot.id)
    let warning: string | undefined
    if (m) {
      warning = (await m.closeBot().catch((err) => ({ warning: String(err?.message ?? err) }))).warning
      this.managers.delete(bot.id)
    }
    bot.off = true
    if (this.last === bot.id) this.last = this.defaultId
    this.save()
    return { id: bot.id, ...(warning ? { warning } : {}) }
  }

  /**
   * "봇 삭제" (0.7.1): stops the bot's own running sessions (nothing of other bots), ends its chat,
   * unregisters it in the backend, and moves its home folder and its state files (turns, session,
   * dismissed) to the trash, where they stay 7 days. The bot leaves the list for good; its id is
   * never given to a new bot. Glass cannot be deleted. Works for a bot that was turned off too.
   */
  async delete(id: string): Promise<{ id: string; name: string; stopped: number; trash?: string; warnings: string[] }> {
    const bot = this.bots.find((b) => b.id === id)
    if (!bot) throw new HttpError(404, `no bot ${id}`)
    if (bot.isDefault) throw new HttpError(409, `${bot.name} 은(는) 기본 봇이라 삭제할 수 없어요`)
    const warnings: string[] = []
    const why = (err: unknown) => String(err instanceof Error ? err.message : err).slice(0, 200)
    // An off bot has no conversation running: build one just to find and stop its sessions.
    const m = this.managers.get(bot.id) ?? this.opts.make(bot)
    const stopped = await this.stopLive(m, warnings)
    const closed = await m.closeBot().catch((err) => ({ warning: why(err) }))
    if (closed.warning) warnings.push(`채팅 닫기: ${closed.warning}`)
    this.managers.delete(bot.id)
    if (this.opts.backend.forget) {
      const r = await this.opts.backend.forget(bot).catch((err) => ({ warning: why(err) }))
      if (r.warning) warnings.push(`Orca 등록 해제: ${r.warning}`)
    }
    let trash: string | undefined
    const files = [...(bot.home ? [bot.home] : []), ...(this.opts.stateFiles?.(bot) ?? [])]
    if (this.opts.trashDir && files.some((f) => existsSync(f))) {
      try {
        trash = moveToTrash(this.opts.trashDir, bot.id, files, `봇 삭제: ${bot.name} (${bot.id}) · 할 일: ${bot.purpose}`)
      } catch (err) {
        warnings.push(`휴지통으로 옮기기: ${why(err)}`)
      }
    }
    this.bots = this.bots.filter((b) => b !== bot)
    if (!this.deleted.includes(bot.id)) this.deleted.push(bot.id)
    if (this.last === bot.id) this.last = this.defaultId
    this.save()
    return { id: bot.id, name: bot.name, stopped, ...(trash ? { trash } : {}), warnings }
  }
}
