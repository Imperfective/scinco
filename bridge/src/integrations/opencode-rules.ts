// OpenCode's default permission is "allow everything", so the bridge starts it with rules that ask.
//
// How OpenCode (1.19) decides: it flattens the config's `permission` object, then the agent's own, into
// a list in key order, and the LAST rule whose key and pattern match wins. OPENCODE_PERMISSION is merged
// over the user's object: simply sending {"bash":"ask"} would turn a user's "deny" into "ask". So the
// user's resolved rules are read first (`opencode debug config` in the session's folder) and sent back
// in full, with only the blanket "allow" changed to "ask":
//
//   - bash, edit (also write and patch), webfetch and every configured MCP server: ask;
//   - deny stays deny, ask stays ask, and allow for a narrower pattern ("git status *") stays;
//   - task: deny. A subagent's permission request never leaves OpenCode over ACP, it would wait forever;
//   - files outside the folder already ask by default, and reading .env too.
//
// The rules go under keys that still match but that the user does not have ("bas?"), so that they come
// last whatever the order of the user's keys. An agent's own `permission` is later in the list than the
// top-level one and gets the same treatment, through OPENCODE_CONFIG_CONTENT.

import { execCommand } from '../platform.ts'

type Action = 'allow' | 'ask' | 'deny'
type Rules = Record<string, Action>
type Permission = Record<string, Action | Rules>
type Entry = [key: string, value: Action | Rules]

const ASKED = ['bash', 'edit', 'webfetch']
/** What OpenCode itself denies to these agents before the user's rules. */
const BUILT_IN: Record<string, { edit: Rules }> = {
  plan: { edit: { '*': 'deny', '*opencode/plans/*.md': 'ask' } },
  explore: { edit: { '*': 'deny' } },
}

const matches = (pattern: string, name: string) =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(name)

const entriesOf = (p: unknown): Entry[] =>
  typeof p === 'string' ? [['*', p as Action]] : p && typeof p === 'object' && !Array.isArray(p) ? (Object.entries(p) as Entry[]) : []

/** All rules for one tool, last match wins; a blanket allow becomes ask. */
function rulesFor(tool: string, entries: Entry[], base: Rules = { '*': 'ask' }): Rules {
  const out: Rules = { ...base }
  for (const [key, value] of entries) {
    if (!matches(key, tool)) continue
    for (const [pattern, action] of typeof value === 'string' ? [['*', value] as const] : Object.entries(value)) {
      delete out[pattern] // a repeated pattern counts at its last place
      out[pattern] = action === 'allow' && /^[*?]+$/.test(pattern) ? 'ask' : action
    }
  }
  return out
}

/** The same key as a wildcard that is not in the user's config. */
const alias = (key: string) => (key.endsWith('*') ? `${key}*` : `${key.slice(0, -1)}?`)

function tightened(entries: Entry[], servers: string[], builtIn?: { edit: Rules }): Permission {
  const out: Permission = {}
  for (const tool of ASKED) out[alias(tool)] = rulesFor(tool, entries, tool === 'edit' ? builtIn?.edit : undefined)
  for (const server of servers) {
    const prefix = `${server.replace(/[^a-zA-Z0-9_-]/g, '_')}_`
    out[`${prefix}**`] = rulesFor(`${prefix}\0`, entries)
    // Single tools of the server that the user denied.
    for (const [key] of entries) {
      if (!key.startsWith(prefix) || matches(key, `${prefix}\0`)) continue
      if (Object.entries(rulesFor(key.replace(/[*?]/g, '\0'), entries)).at(-1)?.[1] === 'deny') out[alias(key)] = 'deny'
    }
  }
  out[alias('task')] = 'deny'
  return out
}

/** Environment for OpenCode, from the user's resolved config and the same variables if they are set. */
export function openCodeEnv(config: any, env: NodeJS.ProcessEnv): Record<string, string> {
  const servers = Object.keys(config?.mcp ?? {})
  const top = entriesOf(config?.permission)
  const parse = (name: string): any => {
    if (!env[name]) return {}
    try {
      const v = JSON.parse(env[name]!)
      if (v && typeof v === 'object' && !Array.isArray(v)) return v
    } catch {}
    throw new Error(`OpenCode 를 시작하지 않았어요: ${name} 이 JSON 객체가 아니라서 권한 규칙을 안전하게 더할 수 없어요`)
  }
  const permission = { ...parse('OPENCODE_PERMISSION'), ...tightened(top, servers) }
  const content = parse('OPENCODE_CONFIG_CONTENT')
  const agent: Record<string, any> = { ...content.agent }
  const own: Record<string, any> = { ...config?.mode, ...config?.agent }
  for (const name of new Set([...Object.keys(BUILT_IN), ...Object.keys(own)])) {
    const mine = entriesOf(own[name]?.permission)
    if (!mine.length && !BUILT_IN[name]) continue
    const given = agent[name]?.permission
    agent[name] = {
      ...agent[name],
      permission: { ...(typeof given === 'string' ? { '*': given } : given), ...tightened([...top, ...mine], servers, BUILT_IN[name]) },
    }
  }
  return { OPENCODE_PERMISSION: JSON.stringify(permission), OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...content, agent }) }
}

/** Reads the user's rules for `cwd`. Without them OpenCode is not started: it could be looser than the user wants. */
export async function prepareOpenCode(bin: string, cwd: string, env: NodeJS.ProcessEnv): Promise<Record<string, string>> {
  const config = await new Promise<any>((resolve, reject) => {
    const fail = () => reject(new Error('OpenCode 를 시작하지 않았어요: 권한 설정을 읽지 못했어요. PC 에서 `opencode debug config` 를 확인하세요'))
    // The output can hold keys from the user's config: it is never logged or put in an error.
    execCommand(bin, ['debug', 'config'], { cwd, env, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (err, out) => {
      if (err) return fail()
      try {
        resolve(JSON.parse(String(out)))
      } catch {
        fail()
      }
    })
  })
  return openCodeEnv(config, env)
}
