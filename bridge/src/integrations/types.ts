// Scinco integrations: one interface for every coding agent the glasses can drive (Claude Code,
// Codex CLI, later OpenCode / ACP agents / editor extensions). See docs/integrations-design.md.
//
// A provider runs agent *sessions* in project folders. A session streams the same events the
// bridge already speaks (types.ts AdapterEvent: delta / tool / approval_request / done ...), so a
// session can back a bot through `sessionAdapter()` (session-adapter.ts) with no change to the
// TurnManager, the HTTP API or the glasses plugin.
//
// This module is self-contained: it imports only the wire types from ../types.ts.

import type { AdapterEvent, ApprovalChoice } from '../types.ts'

export type ProviderId = 'claude-code' | 'codex' | 'opencode' | 'acp' | 'vscode' | (string & {})

/** The glasses' three states, plus `idle` (a session that has no turn running and asks nothing). */
export type SessionState = 'answer' | 'working' | 'done' | 'idle'

export interface ProviderCapabilities {
  /** Questions with free-text options (Claude AskUserQuestion, Codex request_user_input). */
  questions: boolean
  /** Per-action approvals (shell commands, file edits). */
  approvals: boolean
  /** Add an instruction to the running turn (Codex turn/steer). Otherwise it queues as the next turn. */
  steer: boolean
  /** Model / effort can be changed between turns. */
  settings: boolean
  /** Sessions survive a bridge restart (resume by id). */
  resume: boolean
}

export interface ProviderStatus {
  installed: boolean
  version?: string
  /** Signed in with the user's own account (best effort; null = unknown). */
  signedIn?: boolean | null
  note?: string
}

export interface StartOptions {
  /** Project folder the agent works in. Must exist. */
  cwd: string
  /** First message (optional: a session can be opened idle). */
  prompt?: string
  model?: string
  effort?: string
  title?: string
  /** Resume this provider session id instead of starting a new one. */
  resume?: string
}

/** One line of a session's transcript (for the full view on the phone / glasses). */
export interface TranscriptEntry {
  role: 'user' | 'assistant' | 'tool' | 'system'
  text: string
  at: number
}

export interface SessionSettings {
  model: string | null
  effort: string | null
  models: Array<{ id: string; label: string }>
  efforts: string[]
}

/** What a session emits: the bridge wire events plus session-level bookkeeping. */
export type SessionEvent =
  | AdapterEvent
  | { type: 'turn_start'; turn: string; text: string }
  | { type: 'state'; state: SessionState }
  /** The provider assigned / confirmed the session's own id (Claude session_id, Codex thread id). */
  | { type: 'session_id'; id: string }

/** The owner's answer to an approval_request: a fixed choice, or one of the request's `options`. */
export interface Answer {
  choice: ApprovalChoice
  option?: string
}

export interface AgentSession {
  readonly provider: ProviderId
  /** The provider's own id once known (Claude session_id / Codex thread id), else a local id. */
  readonly id: string
  readonly cwd: string
  title: string
  readonly state: SessionState
  /** Latest assistant reply in full ('' before the first one). */
  lastReply(): string
  /** The one-line summary for list rows: pending question, current activity or result. */
  summary(): string
  transcript(): TranscriptEntry[]
  /** Subscribe to events; returns an unsubscribe function. */
  on(listener: (ev: SessionEvent) => void): () => void
  /**
   * Send a message. Idle: starts a turn (resolves with its id once the provider accepted it).
   * Working: steers when the provider can, else rejects with `busy`.
   */
  send(text: string): Promise<{ turn: string; steered: boolean }>
  /** Answer an open approval_request / question by its id. */
  answer(requestId: string, answer: Answer): Promise<void>
  /** Interrupt the running turn (the session stays open). */
  interrupt(): Promise<void>
  /** End the session and its process. */
  close(): Promise<void>
  settings?(): Promise<SessionSettings>
  /** Applied to the next turn. */
  setSettings?(change: { model?: string; effort?: string }): Promise<SessionSettings>
}

export interface AgentProvider {
  readonly id: ProviderId
  /** Shown on the glasses ("Claude Code", "Codex"). */
  readonly label: string
  readonly capabilities: ProviderCapabilities
  status(): Promise<ProviderStatus>
  start(opts: StartOptions): Promise<AgentSession>
  /** Sessions this provider runs in this bridge (live + finished, newest first). */
  sessions(): AgentSession[]
  get(id: string): AgentSession | undefined
  /** Close every session (bridge shutdown). */
  dispose(): Promise<void>
}

export class BusyError extends Error {
  constructor(message = 'busy') {
    super(message)
    this.name = 'BusyError'
  }
}
