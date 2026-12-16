// The rules the bridge starts OpenCode with, judged the way OpenCode 1.19 does: defaults, the merged
// top-level permission, then the agent's; the last matching rule wins.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ACP_AGENTS, AcpProvider } from '../src/integrations/acp.ts'
import { openCodeEnv } from '../src/integrations/opencode-rules.ts'

const merge = (a: any, b: any): any => {
  const out = { ...a }
  for (const [k, v] of Object.entries(b ?? {})) out[k] = v && typeof v === 'object' && out[k] && typeof out[k] === 'object' ? merge(out[k], v) : v
  return out
}
const wild = (p: string, s: string) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(s)

function decide(config: any, tool: string, pattern: string, agent = 'build', env: NodeJS.ProcessEnv = {}): string {
  const e = openCodeEnv(config, env)
  const perm = (p: unknown) => (typeof p === 'string' ? { '*': p } : p ?? {})
  const builtIn: any = agent === 'plan' ? { edit: { '*': 'deny' } } : {}
  const own = merge({ permission: perm(config.agent?.[agent]?.permission) }, JSON.parse(e.OPENCODE_CONFIG_CONTENT).agent[agent]).permission
  const lists = [{ '*': 'allow' }, builtIn, merge(perm(config.permission), JSON.parse(e.OPENCODE_PERMISSION)), own]
  const rules = lists.flatMap((p) => Object.entries(p).flatMap(([k, v]) => (typeof v === 'string' ? [[k, '*', v]] : Object.entries(v as object).map(([q, a]) => [k, q, a]))))
  return rules.findLast(([k, q]) => wild(k, tool) && wild(q, pattern))![2]
}

test('opencode: commands, edits, web fetches and MCP tools ask by default; subagents are off', () => {
  for (const config of [{}, { permission: 'allow' }, { permission: { '*': 'allow' } }, { permission: { bash: 'allow', edit: 'allow', webfetch: { '*': 'allow' } } }, { agent: { build: { permission: { bash: 'allow', edit: 'allow', '*': 'allow' } } } }]) {
    const c = { ...config, mcp: { 'my srv': {} } }
    for (const tool of ['bash', 'edit', 'webfetch', 'my_srv_write']) assert.equal(decide(c, tool, 'touch x'), 'ask', `${tool} with ${JSON.stringify(config)}`)
    assert.equal(decide(c, 'task', 'general'), 'deny')
    assert.equal(decide(c, 'read', 'src/a.ts'), 'allow')
  }
})

test("opencode: a user's stricter rules are never loosened, whatever their order and place", () => {
  assert.equal(decide({ permission: 'deny' }, 'bash', 'ls'), 'deny')
  assert.equal(decide({ permission: { bash: 'deny' } }, 'bash', 'ls'), 'deny')
  assert.equal(decide({ permission: { '*': 'deny', read: 'allow' } }, 'edit', 'a'), 'deny')
  assert.equal(decide({ permission: { bash: 'allow', '*': 'deny' } }, 'bash', 'ls'), 'deny')
  const mixed = { permission: { bash: { '*': 'allow', 'rm *': 'deny', 'git status *': 'allow' } } }
  assert.equal(decide(mixed, 'bash', 'rm x'), 'deny')
  assert.equal(decide(mixed, 'bash', 'touch x'), 'ask')
  assert.equal(decide(mixed, 'bash', 'git status -s'), 'allow', "the user's own narrow rule stays")
  assert.equal(decide({ permission: { bash: { 'rm *': 'deny' } } }, 'bash', 'rm x'), 'deny', 'no blanket rule of their own')
  assert.equal(decide({ agent: { build: { permission: { edit: 'deny' } } } }, 'edit', 'a'), 'deny')
  assert.equal(decide({ permission: { bash: 'deny' }, agent: { build: { permission: { edit: 'allow' } } } }, 'bash', 'ls'), 'deny')
  assert.equal(decide({}, 'edit', 'a', 'plan'), 'deny', "OpenCode's own plan mode stays read-only")
  const mcp = { mcp: { db: {} }, permission: { db_drop: 'deny', 'db_del*': 'deny', db_read: 'allow' } }
  assert.deepEqual(['db_drop', 'db_delete', 'db_write'].map((t) => decide(mcp, t, '*')), ['deny', 'deny', 'ask'])
  assert.equal(decide({ mcp: { db: {} }, permission: { 'db_*': 'deny' } }, 'db_x', '*'), 'deny')
})

test('opencode: variables the user already set are kept; unreadable ones stop the start', () => {
  const env = { OPENCODE_PERMISSION: '{"read":"deny"}', OPENCODE_CONFIG_CONTENT: '{"model":"a/b","agent":{"build":{"prompt":"p"}}}' }
  const e = openCodeEnv({ permission: { read: 'deny' }, agent: { build: { prompt: 'p' } } }, env)
  assert.equal(JSON.parse(e.OPENCODE_PERMISSION).read, 'deny')
  const content = JSON.parse(e.OPENCODE_CONFIG_CONTENT)
  assert.deepEqual([content.model, content.agent.build], ['a/b', { prompt: 'p' }])
  assert.throws(() => openCodeEnv({}, { OPENCODE_PERMISSION: '{oops' }), /OPENCODE_PERMISSION/)
})

test('opencode: started with the rules of the session folder, not at all when they cannot be read', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'scinco-oc-')))
  const bin = join(dir, 'opencode')
  const fake = fileURLToPath(new URL('./fixtures/fake-acp.mjs', import.meta.url))
  // What npm installs: a script on macOS and Linux, a .cmd file on Windows.
  if (process.platform === 'win32') {
    writeFileSync(join(dir, 'opencode.mjs'), `import { existsSync, writeFileSync } from 'node:fs'
if (process.argv[2] === 'debug') {
  if (existsSync('broken')) { console.log('secret-key'); process.exit(1) }
  console.log('{"permission":{"bash":"deny"}}'); process.exit(0)
}
writeFileSync(${JSON.stringify(join(dir, 'seen'))}, process.env.OPENCODE_PERMISSION ?? '')
await import(${JSON.stringify(pathToFileURL(fake).href)})
`)
    writeFileSync(`${bin}.cmd`, '@ECHO off\r\nSETLOCAL\r\n"%~dp0\\node.exe"  "%~dp0\\opencode.mjs" %*\r\n'.replace('"%~dp0\\node.exe"', `"${process.execPath}"`))
  } else writeFileSync(bin, `#!/bin/sh
if [ "$1" = debug ]; then [ -f broken ] && { echo "secret-key"; exit 1; }; echo '{"permission":{"bash":"deny"}}'; exit 0; fi
printf '%s' "$OPENCODE_PERMISSION" > "${dir}/seen"
exec "${process.execPath}" "${fake}" "$@"
`)
  if (process.platform !== 'win32') chmodSync(bin, 0o755)
  const spec = ACP_AGENTS.find((a) => a.id === 'opencode')!
  const provider = new AcpProvider({ ...spec, command: bin })
  try {
    await provider.start({ cwd: dir })
    const seen = JSON.parse(readFileSync(join(dir, 'seen'), 'utf8'))
    assert.deepEqual([seen['bas?'], seen['edi?']], [{ '*': 'deny' }, { '*': 'ask' }])
    writeFileSync(join(dir, 'broken'), '')
    await assert.rejects(provider.start({ cwd: dir }), (err: Error) => /opencode debug config/.test(err.message) && !/secret-key/.test(err.message))
  } finally {
    await provider.dispose()
  }
})
