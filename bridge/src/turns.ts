// Turn lifecycle: one active turn at a time, an append-only event log per turn, SSE fan-out,
// and the approval policy sitting between the adapter and the glasses.

import { answerFor, parseQuestion, type ConfirmRequest } from './confirm.ts'
import { answerMessage, isItemId, itemRow, optionText, unasked, type OwnerItems, type Settled } from './items.ts'
import { T, W } from './lang.ts'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { replaceFile } from './platform.ts'
import { dirname, join } from 'node:path'
import { classify } from './policy.ts'
import type { TurnNews } from './notify.ts'
import { summarize, type TurnSummary } from './summary.ts'
import type { SessionInfo } from './types.ts'
import {
  HttpError,
  OLD_SESSION_MS,
  type Adapter,
  type AdapterEvent,
  type ApprovalChoice,
  type BridgeEvent,
  type TurnFacts,
} from './types.ts'

interface Turn {
  id: string
  prompt: string
  startedAt: number
  events: BridgeEvent[]
  listeners: Set<(ev: BridgeEvent) => void>
  pending: Map<string, NodeJS.Timeout | undefined>
  /** Option labels of pending bot confirm questions, by approval id. */
  options: Map<string, string[]>
  /** Inferred (free-form) questions: on timeout the turn ends without an answer. */
  soft: Set<string>
  /** A notice that asks the owner something: answered by the bridge itself (a new turn). */
  ask?: ConfirmRequest & { text: string }
  /** A button test from /chat: answered by the bridge itself, never sent to the backend. */
  test?: boolean
  /** An inferred question timed out unanswered: reopen it as a Glass question once the turn ends. */
  reask?: boolean
  closed: boolean
}

export interface TurnManagerOptions {
  adapter: Adapter
  allowlist: readonly string[]
  /** Unanswered approvals are denied after this long (ms). 0 disables. */
  approvalTimeoutMs?: number
  /** Fills changed files / diff from the working tree when the backend did not report them. */
  facts?: () => Promise<TurnFacts>
  keepTurns?: number
  /** JSON file for finished turns, so they survive a bridge restart (optional). */
  stateFile?: string
  /**
   * JSON list of the sessions the owner closed (0.6.0), so they stay off the list after a restart.
   * Default: `dismissed.json` next to `stateFile`.
   */
  dismissedFile?: string
  /** The bot this conversation is (0.7.0: several bots). Default "Glass". */
  botName?: string
  /** The bot's Orca Items that wait on the owner (items.ts). */
  items?: OwnerItems
}

export const NOTICE_PROMPT = '(Glass 알림)'
/** "(<bot> 알림)": the prompt of a message the bot sent on its own. */
export const noticePrompt = (bot = 'Glass') => `(${bot} ${W.notice})`
export const isNoticePrompt = (prompt: string) => /^\(.+ (?:알림|notice)\)$/.test(prompt)
export const TEST_PROMPT = '(버튼 시험)'
export const testQuestion = (bot = 'Glass') => [
  `보기 버튼 시험입니다. ${bot} 에게는 아무것도 보내지 않습니다.`,
  '',
  '확인 필요: [시험] 번호 버튼이 보이나요?',
  '- 잘 보여요 (추천)',
  '- 일부만 보여요',
  '- 안 보여요',
].join('\n')
export const TEST_QUESTION = testQuestion()

let counter = 0
const newId = () => `t${Date.now().toString(36)}${(counter++).toString(36)}`

export class TurnManager {
  private turns: Turn[] = []
  private opts: TurnManagerOptions

  /** Session ids / dispatch ids the owner closed: never listed again. */
  private dismissed = new Set<string>()
  /** The bot's name in prompts, errors and its own row. */
  readonly bot: string

  constructor(opts: TurnManagerOptions) {
    this.opts = opts
    this.bot = opts.botName ?? 'Glass'
    this.load()
    this.loadDismissed()
    opts.adapter.watch?.((text) => this.publishNotice(text))
  }

  private newTurn(prompt: string): Turn {
    return {
      id: newId(), prompt, startedAt: Date.now(), events: [], listeners: new Set(),
      pending: new Map(), options: new Map(), soft: new Set(), closed: false,
    }
  }

  /**
   * A message the backend sent on its own: stored as a closed turn so every client can show it.
   * When it ends with a question (Glass asks after a worker finished), the notice stays open with
   * the question as buttons; the owner's answer is sent to the backend as a new turn.
   */
  publishNotice(text: string): string {
    const turn = this.newTurn(noticePrompt(this.bot))
    const running = this.active()
    const ask = running?.ask ? (this.dismiss(running), parseQuestion(text)) : running ? null : parseQuestion(text)
    // Keep a running turn last so active()/approvals still address it.
    if (this.active()) this.turns.splice(this.turns.length - 1, 0, turn)
    else this.turns.push(turn)
    this.trim()
    if (!ask) {
      this.record(turn, { type: 'done', status: 'completed', text })
      return turn.id
    }
    turn.ask = { ...ask, text }
    if (ask.preface) this.record(turn, { type: 'delta', text: ask.preface + '\n' })
    void this.onAdapterEvent(turn, {
      type: 'approval_request', id: `${turn.id}-n`, summary: ask.question, choices: ['once', 'deny'], options: ask.options,
      ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}),
      ...(ask.command ? { command: ask.command } : {}), ...(ask.source !== 'convention' ? { soft: true } : {}),
    })
    return turn.id
  }

  /**
   * A fake Glass question to check the buttons on the glasses / phone / chat. It looks exactly like
   * a notice question (the Glass row turns "답변 필요"), but the answer stays in the bridge. Refused
   * while Glass is working or its own question is open, so it never gets in the way of real work.
   */
  testQuestion(): string {
    const busy = this.active()
    if (busy?.test) this.dismiss(busy)
    else if (busy?.ask) throw new HttpError(409, `${this.bot} 의 질문이 이미 열려 있어요. 그 질문으로 확인하세요`)
    else if (busy) throw new HttpError(409, `${this.bot} 가 일하는 중이에요. 끝난 뒤에 시험하세요`)
    const text = testQuestion(this.bot)
    const ask = parseQuestion(text)!
    const turn = this.newTurn(TEST_PROMPT)
    turn.test = true
    turn.ask = { ...ask, text }
    this.turns.push(turn)
    this.trim()
    if (ask.preface) this.record(turn, { type: 'delta', text: ask.preface + '\n' })
    void this.onAdapterEvent(turn, {
      type: 'approval_request', id: `${turn.id}-n`, summary: ask.question, choices: ['once', 'deny'], options: ask.options,
      ...(ask.recommended !== undefined ? { recommended: ask.recommended } : {}), test: true,
    })
    return turn.id
  }

  /** The open button test as its own list card (top of the list), or none. */
  testSession(): SessionInfo | null {
    const turn = this.active()
    if (!turn?.test) return null
    const ask = turn.events.findLast((e) => e.type === 'approval_request')
    return {
      id: 'test', name: '버튼 시험', state: 'answer', test: true,
      summary: ask?.type === 'approval_request' ? ask.summary : '번호 버튼이 보이나요?', updatedAt: ask?.at ?? turn.startedAt,
    }
  }

  /** Closes an open notice question without answering it (the owner moved on). */
  private dismiss(turn: Turn): void {
    for (const t of turn.pending.values()) clearTimeout(t)
    turn.pending.clear()
    this.record(turn, { type: 'done', status: 'completed', text: turn.ask?.text ?? '' })
  }

  private load(): void {
    const file = this.opts.stateFile
    if (!file || !existsSync(file)) return
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as Array<Pick<Turn, 'id' | 'prompt' | 'startedAt' | 'events'>>
      for (const t of saved) {
        this.turns.push({ ...this.newTurn(t.prompt), id: t.id, startedAt: t.startedAt, events: t.events, closed: true })
      }
    } catch (err) {
      console.warn(`could not load ${file}: ${err}`)
    }
  }

  /** Finished turns only (not the button test); open questions are not restored. */
  private save(): void {
    const file = this.opts.stateFile
    if (!file) return
    const keep = this.turns.filter((t) => t.closed && !t.test).slice(-20)
      .map((t) => ({ id: t.id, prompt: t.prompt, startedAt: t.startedAt, events: t.events }))
    try {
      writeFileSync(file + '.tmp', JSON.stringify(keep), { mode: 0o600 })
      replaceFile(file + '.tmp', file)
    } catch (err) {
      console.warn(`could not save ${file}: ${err}`)
    }
  }

  private trim(): void {
    const keep = this.opts.keepTurns ?? 50
    if (this.turns.length > keep) this.turns.splice(0, this.turns.length - keep)
  }

  get adapterName(): string {
    return this.opts.adapter.name
  }

  active(): Turn | undefined {
    const last = this.turns.at(-1)
    return last && !last.closed ? last : undefined
  }

  get(turnId: string | null | undefined): Turn {
    const turn = turnId ? this.turns.find((t) => t.id === turnId) : this.turns.at(-1)
    if (!turn) throw new HttpError(404, turnId ? `unknown turn ${turnId}` : 'no turns yet')
    return turn
  }

  startTurn(text: string): string {
    const busy = this.active()
    if (busy?.ask) this.dismiss(busy) // a new request instead of answering Glass's notice question
    else if (busy) throw new HttpError(409, `turn ${busy.id} is still running`)
    const turn = this.newTurn(text)
    this.turns.push(turn)
    this.trim()
    const emit = (ev: AdapterEvent) => void this.onAdapterEvent(turn, ev)
    try {
      this.opts.adapter.start(turn.id, text, emit).finished.catch((err: unknown) => {
        if (!turn.closed) this.record(turn, { type: 'done', status: 'failed', text: String(err) })
      })
    } catch (err) {
      this.record(turn, { type: 'done', status: 'failed', text: String(err) })
    }
    return turn.id
  }

  private async onAdapterEvent(turn: Turn, ev: AdapterEvent): Promise<void> {
    if (turn.closed) return
    // A bot's own confirm question (options) is always the owner's call, never the allowlist's.
    if (ev.type === 'approval_request' && !ev.options && classify(ev.command, this.opts.allowlist) === 'auto-approve') {
      this.record(turn, { type: 'tool', name: 'auto-approve', detail: ev.command })
      await this.opts.adapter.approve(turn.id, ev.id, 'once').catch((err: unknown) =>
        this.record(turn, { type: 'error', message: `auto-approve failed: ${err}` }))
      this.record(turn, { type: 'approval_resolved', id: ev.id, choice: 'once', by: 'policy' })
      return
    }
    if (ev.type === 'approval_request') {
      const id = ev.id
      const ms = this.opts.approvalTimeoutMs ?? 0
      const timer = ms > 0 ? setTimeout(() => void this.resolve(turn, id, 'deny', 'timeout'), ms) : undefined
      turn.pending.set(id, timer)
      if (ev.options?.length) turn.options.set(id, ev.options)
      if (ev.soft) turn.soft.add(id)
    }
    if (ev.type === 'done') {
      for (const t of turn.pending.values()) clearTimeout(t)
      turn.pending.clear()
      turn.options.clear()
      if (this.opts.facts && !ev.facts?.diff) {
        const facts = await this.opts.facts().catch(() => ({}) as TurnFacts)
        ev = { ...ev, facts: { ...facts, ...ev.facts, diff: facts.diff } }
      }
    }
    this.record(turn, ev)
    // The turn ended on a question nobody answered in time (Glass is not blocked on it): keep it
    // answerable as an open Glass question (답변 필요) instead of a finished result.
    if (ev.type === 'done' && turn.reask && ev.status === 'completed' && ev.text && parseQuestion(ev.text)) {
      turn.reask = false
      if (!this.active()) this.publishNotice(ev.text)
    }
  }

  private record(turn: Turn, ev: AdapterEvent): void {
    if (turn.closed) return
    const stamped = { ...ev, seq: turn.events.length + 1, turnId: turn.id, at: Date.now() } as BridgeEvent
    turn.events.push(stamped)
    if (ev.type === 'done') turn.closed = true
    for (const fn of turn.listeners) fn(stamped)
    if (turn.closed) {
      turn.listeners.clear()
      if (!turn.test) this.save()
    }
  }

  /**
   * `free`: `option` is the owner's own words (a spoken or typed answer), not one of the labels.
   * Returns the turn that carries on: the same one, or for a notice question the new turn that
   * sends the answer to the backend.
   */
  async approve(approvalId: string, choice: ApprovalChoice, option?: string, free = false): Promise<{ turnId: string }> {
    const turn = this.turns.findLast((t) => t.pending.has(approvalId))
    if (!turn) throw new HttpError(404, `no pending approval ${approvalId}`)
    const options = turn.options.get(approvalId)
    // A backend permission request has no answer options. Free text must never be
    // interpreted as the affirmative `once` choice (this is especially easy to hit
    // from the phone keyboard or voice input). Deny it, then make the caller choose
    // an explicit Allow/Deny button. Bot/Glass questions (`turn.ask`) retain their
    // long-standing free-form answer behaviour.
    if (free && option !== undefined && !options && !turn.ask) {
      await this.resolve(turn, approvalId, 'deny', 'user')
      throw new HttpError(409, 'Free text cannot allow this command; choose Allow or Deny')
    }
    if (option !== undefined && !free && !options?.includes(option)) {
      throw new HttpError(400, options ? `option must be one of: ${options.join(' | ')}` : 'this approval takes no option')
    }
    const asked = turn.events.findLast((e) => e.type === 'approval_request' && e.id === approvalId)
    const next = await this.resolve(turn, approvalId, choice, 'user', option)
    // The bot may have put the same question on one of its Orca Items: answered here, not asked twice.
    if (!turn.test && asked?.type === 'approval_request') this.opts.items?.answeredInChat(asked.summary, this.settled(next ?? turn.id))
    return { turnId: next ?? turn.id }
  }

  private async resolve(turn: Turn, id: string, choice: ApprovalChoice, by: 'user' | 'timeout', option?: string): Promise<string | undefined> {
    if (!turn.pending.has(id)) return
    const options = turn.options.get(id)
    if (by === 'timeout' && (turn.soft.has(id) || turn.ask)) {
      // Nobody answered an inferred question or a notice question: nothing is sent; it just ends.
      option = undefined
      choice = 'deny'
    } else if (options) {
      // Tap = first option ("yes"), double tap / timeout = last option ("no"); any label by name.
      option ??= choice === 'deny' ? options.at(-1)! : options[0]
      choice = option === options.at(-1) && options.length > 1 ? 'deny' : 'once'
    }
    clearTimeout(turn.pending.get(id))
    turn.pending.delete(id)
    if (turn.ask) {
      // Glass's notice question: close the notice, then send the answer as a new turn.
      turn.options.delete(id)
      this.record(turn, { type: 'approval_resolved', id, choice, ...(option ? { option } : {}), by })
      if (turn.test) {
        const text = `시험 응답: ${option ?? '(없음)'}\n버튼이 동작합니다. ${this.bot} 에게는 보내지 않았습니다.`
        this.record(turn, { type: 'done', status: 'completed', text })
        return
      }
      this.record(turn, { type: 'done', status: 'completed', text: turn.ask.text })
      return option === undefined ? undefined : this.startTurn(answerFor(turn.ask, option))
    }
    if (option === undefined && by === 'timeout' && turn.soft.has(id)) {
      // The adapter ends the turn right away: record the timeout before its "done".
      turn.options.delete(id)
      turn.reask = !turn.ask
      this.record(turn, { type: 'approval_resolved', id, choice, by })
      await this.opts.adapter.approve(turn.id, id, choice).catch(() => {})
      return
    }
    try {
      await this.opts.adapter.approve(turn.id, id, choice, option)
    } catch (err) {
      turn.pending.set(id, undefined) // still pending on the backend; let the user retry
      throw err instanceof HttpError ? err : new HttpError(502, `backend refused approval: ${err}`)
    }
    turn.options.delete(id)
    this.record(turn, { type: 'approval_resolved', id, choice, ...(option ? { option } : {}), by })
  }

  /** Owner's instruction while a turn runs: steer it if the backend can, else start a new turn. */
  async steer(text: string): Promise<{ turnId: string; steered: boolean }> {
    const turn = this.active()
    if (!turn || turn.ask) return { turnId: this.startTurn(text), steered: false }
    if (!this.opts.adapter.steer) throw new HttpError(409, `turn ${turn.id} is still running`)
    await this.opts.adapter.steer(turn.id, text)
    this.record(turn, { type: 'tool', name: T('지시 전달', 'Instruction'), detail: text })
    return { turnId: turn.id, steered: true }
  }

  /** Why the bot's Orca Items may be missing from the list; none when they were read. */
  get itemsNote(): string | undefined {
    return this.opts.items?.note
  }

  /** How a turn ended, for what was sent in it. */
  private settled(turnId: string): () => Settled {
    return () => {
      const t = this.turns.find((x) => x.id === turnId)
      if (t && !t.closed) return 'running'
      const done = t?.events.findLast((e) => e.type === 'done')
      return done?.type === 'done' && done.status !== 'completed' ? 'failed' : 'ok'
    }
  }

  /** The bot's Orca Items as session rows, without those whose question is open in a chat on the list. */
  private async itemRows(rows: SessionInfo[]): Promise<SessionInfo[]> {
    return this.opts.items ? unasked(await this.opts.items.list(), rows).map(itemRow) : []
  }

  /**
   * The owner's answer to an Orca Item: their own message in the chat of the bot that owns it. Sent
   * only while Orca still has that question open, and never over a question the bot asks in its chat
   * (a new message there would close it unanswered).
   */
  private async answerItem(id: string, text: string): Promise<{ id: string; via: 'glass'; turnId: string; steered: boolean }> {
    if (!this.opts.items) throw new HttpError(404, `no item ${id}`)
    return this.opts.items.answer(id, async (item) => {
      const busy = this.active()
      if (busy && !busy.test && (busy.ask || busy.pending.size)) {
        throw new HttpError(409, T(`${this.bot} 가 대화에서 먼저 묻고 있어요. 그 질문에 답한 뒤 보내세요`, `${this.bot} is asking something in its chat. Answer that first`))
      }
      const r = await this.steer(answerMessage(item, optionText(item, text)))
      return { result: { id, via: 'glass' as const, ...r }, settled: this.settled(r.turnId) }
    })
  }

  /** Looks up one of the backend's sessions (not Glass, not the button test, not a closed one). */
  private async other(id: string): Promise<SessionInfo> {
    const list = this.opts.adapter.sessions ? await this.opts.adapter.sessions() : []
    const s = list.find((x) => x.id === id || (x.dispatchId && x.dispatchId === id))
    if (!s || this.isDismissed(s)) throw new HttpError(404, `no session ${id}`)
    return s
  }

  private get dismissedFile(): string | undefined {
    return this.opts.dismissedFile ?? (this.opts.stateFile ? join(dirname(this.opts.stateFile), 'dismissed.json') : undefined)
  }

  private loadDismissed(): void {
    const file = this.dismissedFile
    if (!file || !existsSync(file)) return
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      for (const id of Array.isArray(saved) ? saved : saved.ids ?? []) if (typeof id === 'string') this.dismissed.add(id)
    } catch (err) {
      console.warn(`could not load ${file}: ${err}`)
    }
  }

  private saveDismissed(): void {
    const file = this.dismissedFile
    if (!file) return
    try {
      writeFileSync(file + '.tmp', JSON.stringify([...this.dismissed].slice(-1000)), { mode: 0o600 })
      replaceFile(file + '.tmp', file)
    } catch (err) {
      console.warn(`could not save ${file}: ${err}`)
    }
  }

  private isDismissed(s: SessionInfo): boolean {
    return this.dismissed.has(s.id) || (!!s.dispatchId && this.dismissed.has(s.dispatchId))
  }

  /**
   * Closes one session (0.6.0). Live: stops that one worker (it stays listed as finished). Finished:
   * releases what Orca still holds for it (its terminal) and, in every case, takes it off the list
   * for good (dismissed.json). Glass and the button test are not sessions here (404).
   */
  async closeSession(id: string): Promise<{ id: string; action: 'stopped' | 'released' | 'dismissed'; warning?: string }> {
    const s = await this.other(id)
    if (s.state !== 'done') {
      if (!s.canStop || !this.opts.adapter.stopSession) throw new HttpError(409, `${s.name} 은(는) 여기서 끌 수 없어요`)
      const r = await this.opts.adapter.stopSession(s.id)
      return { id: s.id, action: r.action }
    }
    let action: 'released' | 'dismissed' = 'dismissed'
    let warning: string | undefined
    if (s.canStop && this.opts.adapter.stopSession) {
      try {
        action = (await this.opts.adapter.stopSession(s.id)).action === 'released' ? 'released' : 'dismissed'
      } catch (err) {
        warning = String(err instanceof Error ? err.message : err).slice(0, 200)
      }
    }
    this.dismissed.add(s.id)
    if (s.dispatchId) this.dismissed.add(s.dispatchId)
    this.saveDismissed()
    return { id: s.id, action, ...(warning ? { warning } : {}) }
  }

  /** "지난 세션 모두 닫기": closes every finished session on the list (and nothing else). */
  async closePast(): Promise<{ closed: number; released: number; warnings: string[] }> {
    const list = (await this.sessions()).filter((s) => !s.main && !s.test && s.state === 'done')
    let released = 0
    const warnings: string[] = []
    for (const s of list) {
      const r = await this.closeSession(s.id).catch((err) => ({ action: 'dismissed', warning: String(err?.message ?? err) }))
      if (r.action === 'released') released++
      if (r.warning) warnings.push(`${s.name}: ${r.warning}`)
    }
    return { closed: list.length, released, warnings }
  }

  /** Back-compat (0.5.0 clients): POST /sessions/stop is a close now. */
  stopSession(id: string): Promise<{ id: string; action: 'stopped' | 'released' | 'dismissed'; warning?: string }> {
    return this.closeSession(id)
  }

  /** A new worker session, through Glass: "새 세션으로 시작: <text>" (Glass runs worker-start). */
  newSession(text: string): Promise<{ turnId: string; steered: boolean }> {
    return this.steer(`${W.newSession}: ${text}`)
  }

  /**
   * About one session, through Glass: `ask` (0.6.0 "Glass에게 묻기") = "세션 문의 (…): <text>",
   * Glass answers about that worker; otherwise "세션 지시 (…): <text>", Glass carries it to the worker.
   */
  async tell(id: string, text: string, ask = false): Promise<{ turnId: string; steered: boolean }> {
    if (isItemId(id)) {
      const item = (await this.opts.items?.list())?.find((i) => i.id === id)
      if (!item) throw new HttpError(404, `no item ${id}`)
      if (ask) return this.steer(`${W.ask} (${item.title}, ${T('항목', 'item')} #${item.number}): ${text}`)
      const { turnId, steered } = await this.answerItem(id, text)
      return { turnId, steered }
    }
    const s = await this.other(id)
    const ref = s.dispatchId ?? s.id.replace(/^orca_session_id:/, '')
    return this.steer(`${ask ? W.ask : W.tell} (${s.name}, ${ref}): ${text}`)
  }

  /**
   * "직접 지시" (0.6.0): the owner's words straight to that worker, not through Glass. Only workers
   * Glass started (dispatchId). When the worker has no live input left, Glass carries it instead.
   */
  async direct(id: string, text: string): Promise<{ id: string; via: 'chat' | 'terminal' | 'glass'; turnId?: string; steered?: boolean }> {
    if (isItemId(id)) return this.answerItem(id, text)
    const s = await this.other(id)
    if (!s.dispatchId && !s.canDirect) throw new HttpError(409, `${s.name} 은(는) ${this.bot} 가 띄운 세션이 아니에요`)
    if (!this.opts.adapter.direct) throw new HttpError(501, `${this.adapterName} cannot message sessions directly`)
    const r = await this.opts.adapter.direct(s.id, text)
    if (r.via !== 'glass') return { id: s.id, via: r.via }
    return { id: s.id, via: 'glass', ...(await this.tell(s.id, text)) }
  }

  /** 0.8.5: one session's model / effort (sessions listed with `settings`). */
  async sessionSettings(id: string) {
    const s = await this.other(id)
    if (!s.settings || !this.opts.adapter.sessionSettings) throw new HttpError(409, `${s.name} 은(는) 여기서 모델을 바꿀 수 없어요`)
    return this.opts.adapter.sessionSettings(s.id)
  }

  /** 0.8.5: changes one session's model / effort; its conversation stays. */
  async setSessionSettings(id: string, change: { model?: string; effort?: string }) {
    const s = await this.other(id)
    if (!s.settings || !this.opts.adapter.setSessionSettings) throw new HttpError(409, `${s.name} 은(는) 여기서 모델을 바꿀 수 없어요`)
    return this.opts.adapter.setSessionSettings(s.id, change)
  }

  async agentSettings() {
    if (!this.opts.adapter.agentSettings) throw new HttpError(501, `${this.adapterName} has no model settings`)
    return this.opts.adapter.agentSettings()
  }

  async setAgentSettings(change: { model?: string; effort?: string }) {
    if (!this.opts.adapter.setAgentSettings) throw new HttpError(501, `${this.adapterName} has no model settings`)
    if (this.active()) throw new HttpError(409, `${this.bot} 가 일하는 중이에요. 끝난 뒤에 바꾸세요`)
    return this.opts.adapter.setAgentSettings(change)
  }

  async stop(): Promise<{ turnId: string | null }> {
    const turn = this.active()
    if (!turn) return { turnId: null }
    if (turn.ask) return (this.dismiss(turn), { turnId: turn.id })
    await this.opts.adapter.stop(turn.id)
    return { turnId: turn.id }
  }

  /** Replays events after `since`, then streams live ones. Returns an unsubscribe function. */
  subscribe(turnId: string | null, since: number, fn: (ev: BridgeEvent) => void): { turn: Turn; off: () => void } {
    const turn = this.get(turnId)
    for (const ev of turn.events) if (ev.seq > since) fn(ev)
    if (turn.closed) return { turn, off: () => {} }
    turn.listeners.add(fn)
    return { turn, off: () => turn.listeners.delete(fn) }
  }

  summary(turnId?: string | null): TurnSummary {
    const turn = turnId ? this.get(turnId) : (this.turns.findLast((t) => t.closed && !t.test) ?? this.get(null))
    return summarize(turn.id, turn.prompt, turn.events)
  }

  list(): Array<{ turnId: string; prompt: string; startedAt: number; status: TurnSummary['status'] }> {
    return this.turns.map((t) => ({
      turnId: t.id, prompt: t.prompt, startedAt: t.startedAt, status: summarize(t.id, t.prompt, t.events).status,
    }))
  }

  /** The Glass conversation as a session-list row. */
  mainSession(): SessionInfo {
    // The button test has its own card; the Glass row keeps showing Glass's own last turn.
    const turn = this.turns.findLast((t) => !t.test)
    const base = { id: 'main', name: this.bot, main: true as const }
    if (!turn) return { ...base, state: 'done', summary: T('길게 눌러 말을 걸어 보세요', 'Hold and talk to me') }
    const line = (s: string) => s.replace(/[#*`>]/g, '').replace(/\s+/g, ' ').trim()
    if (!turn.closed) {
      const ask = turn.events.findLast((e) => e.type === 'approval_request' && turn.pending.has((e as { id: string }).id))
      if (ask && ask.type === 'approval_request') return { ...base, state: 'answer', summary: line(ask.summary), updatedAt: ask.at }
      const last = turn.events.findLast((e) => e.type === 'tool' || e.type === 'delta')
      const what = last?.type === 'tool' ? `${last.name} ${last.detail ?? ''}` : last?.type === 'delta'
        ? turn.events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('').trim().split('\n').at(-1) ?? ''
        : ''
      return { ...base, state: 'working', summary: line(what) || line(turn.prompt), updatedAt: last?.at ?? turn.startedAt }
    }
    const sum = summarize(turn.id, turn.prompt, turn.events)
    return { ...base, state: 'done', summary: line(sum.headline), text: sum.text, updatedAt: turn.events.at(-1)?.at }
  }

  /** The backend's other sessions without the ones the owner closed; rejects when they cannot be read. */
  async backendSessions(): Promise<SessionInfo[]> {
    const now = Date.now()
    return (this.opts.adapter.sessions ? await this.opts.adapter.sessions() : [])
      .filter((s) => !this.isDismissed(s))
      .map((s) => (s.state === 'done' && now - (s.updatedAt ?? 0) > OLD_SESSION_MS ? { ...s, old: true } : s))
  }

  /** Glass first, then the backend's other sessions and its open Orca Items; needs-answer, working, done; newest first. */
  async sessions(): Promise<SessionInfo[]> {
    const others = await this.backendSessions().catch(() => [])
    const rank = { answer: 0, working: 1, done: 2 }
    const test = this.testSession()
    const main = this.mainSession()
    const items = await this.itemRows([main, ...others])
    return [...(test ? [test] : []), main, ...others, ...items].sort((a, b) =>
      Number(!!b.test) - Number(!!a.test) || rank[a.state] - rank[b.state] || Number(!!b.main) - Number(!!a.main) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  }

  /** Has this turn (any bot's turn ids are unique). */
  has(turnId: string): boolean {
    return this.turns.some((t) => t.id === turnId)
  }

  /** The newest message the bot sent on its own (a notice), for the bot list's banners. */
  lastNotice(): { turnId: string; at: number; text: string } | null {
    const t = this.turns.findLast((x) => isNoticePrompt(x.prompt) && !x.test)
    if (!t) return null
    const done = t.events.findLast((e) => e.type === 'done')
    const text = done?.type === 'done' && done.text ? done.text : summarize(t.id, t.prompt, t.events).headline
    return { turnId: t.id, at: t.startedAt, text }
  }

  /** The id this conversation has among its PC's sessions, when they list it too. */
  chatId(): string | undefined {
    return this.opts.adapter.chatId?.()
  }

  /**
   * What the owner would want to know (notify.ts): the open question, and how each turn ended. A turn
   * that was stopped, or that ended on a question (asked again as its own), is no news.
   */
  news(): TurnNews[] {
    const out: TurnNews[] = []
    for (const t of this.turns) {
      if (t.test) continue
      const asks = t.events.filter((e) => e.type === 'approval_request')
      if (!t.closed) {
        const a = asks.findLast((e) => t.pending.has((e as { id: string }).id))
        if (a?.type === 'approval_request') out.push({ key: `q:${a.id}`, kind: 'answer', at: a.at, text: a.summary, ...(a.command && !a.options ? { command: a.command } : {}) })
        continue
      }
      const done = t.events.findLast((e) => e.type === 'done')
      if (done?.type !== 'done' || done.status === 'cancelled') continue
      const own = isNoticePrompt(t.prompt)
      if (own && asks.length) continue // it was a question
      const last = t.events.findLast((e) => e.type === 'approval_resolved')
      if (done.status === 'completed' && last?.type === 'approval_resolved' && last.by === 'timeout' && done.text && parseQuestion(done.text)) continue
      out.push({ key: `t:${t.id}`, kind: done.status === 'failed' ? 'failed' : own ? 'report' : 'done', at: done.at, text: summarize(t.id, t.prompt, t.events).text || t.prompt })
    }
    return out
  }

  /** Stop background polling (the bot was removed). */
  dispose(): void {
    this.opts.adapter.dispose?.()
  }

  /** "봇 끄기": end the bot's conversation in the backend (its turns stay on disk). */
  async closeBot(): Promise<{ warning?: string }> {
    const busy = this.active()
    if (busy?.ask) this.dismiss(busy)
    this.dispose()
    return this.opts.adapter.closeBot ? this.opts.adapter.closeBot() : {}
  }

  state(): { adapter: string; activeTurn: string | null; pendingApprovals: BridgeEvent[] } {
    const turn = this.active()
    const pending = turn
      ? turn.events.filter((e) => e.type === "approval_request" && turn.pending.has((e as { id: string }).id))
      : []
    return { adapter: this.adapterName, activeTurn: turn?.id ?? null, pendingApprovals: pending }
  }
}
