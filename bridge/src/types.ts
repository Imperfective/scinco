// Wire types shared by the HTTP API, the turn store and every adapter.

import type { Usage } from './usage.ts'

export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny'
export const APPROVAL_CHOICES: readonly ApprovalChoice[] = ['once', 'session', 'always', 'deny']

export interface TestCounts {
  passed: number
  failed: number
}

/** What a backend knows about the work a turn did. Every field is optional: the summary fills gaps. */
export interface TurnFacts {
  changedFiles?: string[]
  tests?: TestCounts
  diff?: string[]
}

/** Events an adapter emits. The bridge stamps `seq` and `turnId` before they reach clients. */
export type AdapterEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; detail?: string; phase?: 'start' | 'end' }
  | {
      type: 'approval_request'
      id: string
      summary: string
      choices: ApprovalChoice[]
      command?: string
      /**
       * Free-text options of a bot confirm question (see confirm.ts). `choices` is then
       * ['once', 'deny'] = first / last option, and the client may pick any option by label.
       */
      options?: string[]
      /** Index into `options` of the agent's recommended option ("(추천)"). */
      recommended?: number
      /**
       * The question was inferred from a free-form reply (not a "확인 필요:" block): when nobody
       * answers, the turn just ends instead of sending the last option.
       */
      soft?: boolean
      /** The button test (POST /test-question): answered in the bridge, shown as its own card. */
      test?: boolean
    }
  | { type: 'approval_resolved'; id: string; choice: ApprovalChoice; option?: string; by: 'user' | 'policy' | 'timeout' }
  | { type: 'error'; message: string }
  | { type: 'done'; status: 'completed' | 'failed' | 'cancelled'; text?: string; facts?: TurnFacts }

export type BridgeEvent = AdapterEvent & { seq: number; turnId: string; at: number }

export type Emit = (event: AdapterEvent) => void

export interface TurnHandle {
  /** Resolves once the adapter has emitted its `done` event. */
  finished: Promise<void>
}

/**
 * One backend. `start` must emit exactly one `done` event, after which the turn is closed.
 * `approve` and `stop` address the turn the bridge started most recently.
 */
export interface Adapter {
  readonly name: string
  start(turnId: string, text: string, emit: Emit): TurnHandle
  /** `option` is the chosen label when the request carried `options`. */
  approve(turnId: string, approvalId: string, choice: ApprovalChoice, option?: string): Promise<void>
  stop(turnId: string): Promise<void>
  /**
   * Optional: report backend messages that arrive outside any bridge turn (e.g. Glass telling the
   * owner a worker finished). The bridge records each as a finished "notice" turn.
   */
  watch?(publish: (text: string) => void): void
  /** Optional: other sessions the owner can see on the glasses (Glass's workers, ...). */
  sessions?(): Promise<SessionInfo[]>
  /** Optional: add an instruction to the running turn without waiting for it to end. */
  steer?(turnId: string, text: string): Promise<void>
  /**
   * Optional: stop (close) one of `sessions()` that has `canStop` — only that worker. Resolves with
   * what was done: `stopped` (a running worker was fenced and its terminal closed) or `released`
   * (a finished worker's kept-open terminal was closed).
   */
  stopSession?(id: string): Promise<{ action: 'stopped' | 'released' }>
  /**
   * Optional: the owner's instruction straight to one worker of `sessions()` (not through Glass):
   * a chat worker gets it as a message, a terminal worker as typed input. `glass` = the worker has
   * no live input any more (its terminal was released); the bridge then asks Glass to carry it.
   */
  direct?(id: string, text: string): Promise<{ via: 'chat' | 'terminal' | 'glass' }>
  /** Optional: the model and reasoning effort of the bot's conversation, and changing them. */
  agentSettings?(): Promise<AgentSettings>
  setAgentSettings?(change: { model?: string; effort?: string }): Promise<AgentSettings>
  /**
   * Optional (0.8.5): the model / effort of one of `sessions()` (rows with `settings`), and changing
   * them without losing that session's conversation.
   */
  sessionSettings?(id: string): Promise<AgentSettings>
  setSessionSettings?(id: string, change: { model?: string; effort?: string }): Promise<AgentSettings>
  /**
   * Optional (0.7.0 "봇 끄기"): end the bot's own conversation in the backend (its folder stays).
   * Resolves with a warning when the backend could not close it.
   */
  closeBot?(): Promise<{ warning?: string }>
  /** Optional: the id `sessions()` lists this conversation under, when it does (a bot on another PC). */
  chatId?(): string | undefined
  /** Optional: stop background work (watch polling) when the bot is removed. */
  dispose?(): void
}

/** Model / effort of the agent the owner talks to, with the choices the glasses offer. */
export interface AgentSettings {
  model: string | null
  effort: string | null
  /** `label` carries the version ("Opus 5.5"), derived from the model id where possible. */
  models: Array<{ id: string; label: string }>
  efforts: string[]
  /** The current model's versioned label ("Opus 5.5"), for headers and the settings line. */
  modelLabel?: string | null
  /** How a change is applied (shown on the phone): e.g. "/model … in the chat". */
  how?: string
  /** 0.8.5, a session's settings: why a change cannot be made right now (shown, buttons stay). */
  busy?: string
  /** The agent it runs on (`claude`, `codex`, `claude-code`, …): whose account limits apply. */
  agent?: string
  /** What is left of that account's limits (usage.ts; added by the server, absent when unknown). */
  usage?: Usage
}

/** One row of the glasses' session list. `answer` = needs the owner, `working`, `done`. */
export interface SessionInfo {
  id: string
  name: string
  state: 'answer' | 'working' | 'done'
  /** One line: the pending question, current activity, or result. */
  summary: string
  /** The session's latest message in full (for the read-only full view). */
  text?: string
  updatedAt?: number
  /** Working: when this stretch of work started, when the bridge knows it (the Widget's "12분"). */
  since?: number
  /** The Glass conversation the bridge drives (turns, confirms). Others are read-only. */
  main?: boolean
  /** The button test (POST /test-question): its own card, opens like Glass. */
  test?: boolean
  /** Orchestration Dispatch of a worker Glass started (`orca orchestration worker-start`). */
  dispatchId?: string
  /** The owner may stop/close it from the glasses (POST /sessions/stop). */
  canStop?: boolean
  /** The owner can message it without a Dispatch (a session on another PC, pcs.ts). */
  canDirect?: boolean
  /** Finished a while ago (OLD_SESSION_MS): listed under "지난 세션", not on the home screen. */
  old?: boolean
  /** Finished without doing its work (its Dispatch ended as failed). */
  failed?: boolean
  /** The agent CLI (`claude`, `codex`, …) when Orca knows it. */
  agent?: string
  /**
   * 0.8.5: its model / effort can be changed from the glasses (GET/POST /sessions/settings), and how:
   * `chat` = Orca's chat options (any agent Orca runs as a chat), `terminal` = typed into a live
   * Claude Code terminal (/model, /effort). Absent where it cannot (a Codex terminal, a closed one).
   */
  settings?: 'chat' | 'terminal'
  /**
   * An Orca Item in "Needs you" (items.ts), not a session: POST /sessions/direct with its id sends
   * the owner's answer to the bot that owns it.
   */
  item?: ItemRef
}

export interface ItemRef {
  /** Its number in Orca ("#12"). */
  number: number
  /** Its questions with their options; none: answered in the owner's own words. */
  decisions: Array<{ question: string; options: Array<{ label: string; detail?: string }>; recommended?: number; multi?: boolean }>
  /** What it says before the question, without the options. */
  body: string
}

/** Finished sessions older than this go behind the "지난 세션" entry. */
export const OLD_SESSION_MS = 3 * 3600_000

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
