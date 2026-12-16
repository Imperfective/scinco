// Entry for main.ts. Providers by id: `claude-code`, `codex` (native) and `acp:<agent>` (ACP).
//
//   BRIDGE_ADAPTER=claude-code | codex | acp:<agent>  the backend of every bot (default bot in AGENT_CWD)
//   With any backend (Orca too), a bot made with an `agent` (POST /bots {agent, folder}) runs on that
//   provider in its own folder, and "+ 새 세션" can start agent sessions in a chosen folder (hub.ts).
//
// One provider instance per id, shared by all bots (Codex: one app-server; ACP: one agent process, OpenCode one per set of permission rules).

import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { BotBackend, BotSpec } from '../bots.ts'
import type { Adapter } from '../types.ts'
import { ACP_AGENTS, AcpProvider } from './acp.ts'
import { ClaudeCodeProvider } from './claude-code.ts'
import { CodexProvider } from './codex.ts'
import { SessionAdapter } from './session-adapter.ts'
import type { AgentProvider, ProviderStatus } from './types.ts'

export const NATIVE = ['claude-code', 'codex'] as const
export const PROVIDER_IDS = [...NATIVE, ...ACP_AGENTS.map((a) => `acp:${a.id}`)]
export const isIntegration = (k: string | undefined): k is string => !!k && PROVIDER_IDS.includes(k)

const providers = new Map<string, AgentProvider>()
const extraPath = (env: NodeJS.ProcessEnv) => (env.ACP_PATH ?? '').split(delimiter).filter(Boolean)

export function providerFor(id: string, env: NodeJS.ProcessEnv = process.env): AgentProvider {
  let p = providers.get(id)
  if (p) return p
  if (id === 'claude-code') p = new ClaudeCodeProvider({ bin: env.CLAUDE_BIN, permissionMode: env.CLAUDE_PERMISSION_MODE })
  else if (id === 'codex') p = new CodexProvider({ bin: env.CODEX_BIN, approvalPolicy: env.CODEX_APPROVAL_POLICY, sandbox: env.CODEX_SANDBOX, ...(env.CODEX_FEATURES !== undefined ? { features: env.CODEX_FEATURES.split(',').filter(Boolean) } : {}) })
  else {
    const spec = ACP_AGENTS.find((a) => `acp:${a.id}` === id)
    if (!spec) throw new Error(`unknown agent ${id}`)
    // ACP_ARGS_<AGENT> (JSON array) replaces the agent's arguments, e.g. ACP_ARGS_CODEX='["-c","model=\"gpt-5.6-luna\""]'.
    const raw = env[`ACP_ARGS_${spec.id.toUpperCase()}`]
    let args: string[] | undefined
    try {
      args = raw ? JSON.parse(raw) : undefined
    } catch {}
    p = new AcpProvider(Array.isArray(args) ? { ...spec, args: args.map(String) } : spec, { extraPath: extraPath(env) })
  }
  providers.set(id, p)
  return p
}

/** Test hook: replace a provider (fake CLIs). */
export function setProvider(id: string, p: AgentProvider): void {
  providers.set(id, p)
}

export interface AgentChoice {
  id: string
  label: string
  installed: boolean
  note?: string
}

let statusCache: { at: number; list: AgentChoice[] } | null = null

/** Which agents this PC can run (cached a minute: `--version` of each CLI). */
export async function agentChoices(env: NodeJS.ProcessEnv = process.env, ids: string[] = PROVIDER_IDS): Promise<AgentChoice[]> {
  if (statusCache && Date.now() - statusCache.at < 60_000 && ids === PROVIDER_IDS) return statusCache.list
  const list = await Promise.all(ids.map(async (id) => {
    const p = providerFor(id, env)
    const st: ProviderStatus = await p.status().catch((err) => ({ installed: false, note: String(err?.message ?? err) }))
    return { id, label: p.label, installed: st.installed, ...(st.note || st.version ? { note: st.installed ? (st.version ?? st.note) : st.note } : {}) }
  }))
  if (ids === PROVIDER_IDS) statusCache = { at: Date.now(), list }
  return list
}

const botsDir = (env: NodeJS.ProcessEnv) => env.AGENT_BOTS_DIR ?? join(homedir(), 'scinco-bots')

/** A bot that runs on an agent provider: its own session in its folder. */
export function integrationAdapter(provider: string, bot: BotSpec, env: NodeJS.ProcessEnv, sessionFile: string): Adapter {
  const cwd = bot.folder ?? bot.home ?? (bot.isDefault ? (env.AGENT_CWD ?? process.cwd()) : join(botsDir(env), bot.id))
  return new SessionAdapter({ provider: providerFor(provider, env), cwd, sessionFile, title: bot.name, model: env.AGENT_MODEL, effort: env.AGENT_EFFORT })
}

const firstMessage = (bot: BotSpec) =>
  `너는 "${bot.name}" 봇이야. 할 일: ${bot.purpose}. 이 폴더(${bot.folder ?? bot.home})에서 일해. 한두 문장으로 인사하고 무엇부터 할지 물어봐.`

/** Backend of a bridge whose bots all run on agent providers (BRIDGE_ADAPTER=<provider>). */
export function integrationBackend(kind: string, env: NodeJS.ProcessEnv): BotBackend {
  return {
    name: kind,
    prepare: async (bot) => {
      const home = bot.home ?? join(botsDir(env), bot.id)
      mkdirSync(home, { recursive: true })
      return { ...bot, home, provider: bot.provider ?? kind }
    },
    firstMessage,
  }
}

/**
 * Any backend plus agent bots: a bot made with `provider` (and an existing folder) skips the base
 * backend's preparation (Orca: no home folder / rules / Run) and gets the agent greeting instead.
 */
export function withAgentBots(base: BotBackend, env: NodeJS.ProcessEnv): BotBackend {
  return {
    ...base,
    prepare: async (bot) => {
      if (!bot.provider) {
        if (!base.prepare) throw new Error(`${base.name} cannot make bots`)
        return base.prepare(bot)
      }
      // A chosen project folder is `folder`, never `home`: "봇 삭제" moves `home` to the trash.
      if (bot.folder) return bot
      const home = bot.home ?? join(botsDir(env), bot.id)
      mkdirSync(home, { recursive: true })
      return { ...bot, home }
    },
    firstMessage: (bot) => (bot.provider ? firstMessage(bot) : (base.firstMessage?.(bot) ?? '')),
    forget: async (bot) => (bot.provider ? {} : (base.forget?.(bot) ?? {})),
  }
}

export async function disposeProviders(): Promise<void> {
  await Promise.all([...providers.values()].map((p) => p.dispose().catch(() => {})))
}
