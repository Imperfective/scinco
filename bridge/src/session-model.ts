// Changing the model / effort of a session that is NOT the bot (0.8.5), per kind of session:
//
//   Orca chat (any agent Orca runs as a chat: Claude Code, Codex, …)
//       agentSession.setOption on that chat, as for the bot (and as Orca's own chat picker does):
//       saved on the chat, used from its next turn. The conversation is untouched.
//   Claude Code in a terminal
//       `/model <id>` and `/effort <level>` typed into its prompt while it is idle. The running
//       process switches in place, so the conversation stays. Claude Code also saves either as the
//       user's default for new sessions (~/.claude/settings.json `model`, `modelSettings`,
//       `effortLevel`): the bridge puts those keys back right after, so only this session changes
//       (checked: the session keeps the new model after the file is restored).
//       Restarting with `claude --resume <id> --model …` would also keep the conversation, but
//       kills the process Orca supervises, so it is not used.
//   Codex in a terminal
//       Its `/model` opens an interactive picker (no argument form), so nothing can be typed
//       safely: the option is hidden (SessionInfo.settings unset). Same for any other terminal
//       agent, and for a terminal that is closed.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** What the screen of a Claude Code terminal says about its model and effort (newest wins). */
export interface TerminalModel {
  /** "Opus 5.5" (the label Claude Code prints). */
  label?: string
  effort?: string
}

const FAMILY = '(?:Opus|Sonnet|Fable|Haiku|Mythos)'
const LEVEL = '(low|medium|high|xhigh|max)'

/**
 * Reads the model and effort off a Claude Code terminal's visible lines: the banner
 * ("Opus 5.5 with high effort · Claude Ultra"), "Set model to Sonnet 5.5 …", "Set effort level to
 * high …", and the effort badge in the prompt frame ("◐ medium · /effort"). Later lines win.
 */
export function parseClaudeTerminal(lines: readonly string[]): TerminalModel {
  const out: TerminalModel = {}
  const banner = new RegExp(`(${FAMILY} \\d+(?:\\.\\d+)?(?: \\(1M(?: context)?\\))?)(?: with ${LEVEL} effort)? · Claude`)
  const setModel = new RegExp(`Set model to (${FAMILY} \\d+(?:\\.\\d+)?(?: \\(1M(?: context)?\\))?)`)
  const setEffort = new RegExp(`Set effort level to ${LEVEL}\\b`)
  const badge = new RegExp(`[◐◑◒◓●○◔◕]\\s+${LEVEL} · /effort`)
  for (const l of lines) {
    let m = banner.exec(l)
    if (m) {
      out.label = m[1]
      if (m[2]) out.effort = m[2]
    }
    if ((m = setModel.exec(l))) out.label = m[1]
    if ((m = setEffort.exec(l)) || (m = badge.exec(l))) out.effort = m[1]
  }
  if (out.label) out.label = out.label.replace(/ \(1M context\)$/, ' (1M)')
  return out
}

/** How many times a confirmation line appears (to see a new one after typing a command). */
export function countLines(lines: readonly string[], re: RegExp): number {
  return lines.filter((l) => re.test(l)).length
}

export const SET_MODEL_RE = /Set model to /
export const SET_EFFORT_RE = /Set effort level to /

/** The user's Claude Code settings file (`$CLAUDE_CONFIG_DIR/settings.json`, else ~/.claude). */
export function claudeSettingsFile(): string {
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')
}

/** The keys `/model` and `/effort` write as the user's default. */
const DEFAULT_KEYS = ['model', 'modelSettings', 'effortLevel'] as const

export type DefaultsSnapshot = { exists: boolean; values: Record<string, unknown> } | null

/** The default-model keys as they are now (null: the file cannot be read as JSON; leave it alone). */
export function snapshotDefaults(file: string): DefaultsSnapshot {
  if (!existsSync(file)) return { exists: false, values: {} }
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    const values: Record<string, unknown> = {}
    for (const k of DEFAULT_KEYS) if (k in j) values[k] = j[k]
    return { exists: true, values }
  } catch {
    return null
  }
}

/**
 * Puts the default-model keys back as they were in `snap`, keeping every other key as it is now
 * (Claude Code or the user may have changed something else meanwhile). Returns whether it wrote.
 */
export function restoreDefaults(file: string, snap: DefaultsSnapshot): boolean {
  if (!snap || !existsSync(file)) return false
  let j: Record<string, unknown>
  try {
    j = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return false
  }
  let changed = false
  for (const k of DEFAULT_KEYS) {
    const want = snap.values[k]
    if (JSON.stringify(j[k]) === JSON.stringify(want)) continue
    changed = true
    if (want === undefined) delete j[k]
    else j[k] = want
  }
  if (!changed) return false
  // writeFileSync on the existing file keeps its mode (600).
  writeFileSync(file, JSON.stringify(j, null, 2) + '\n')
  return true
}
