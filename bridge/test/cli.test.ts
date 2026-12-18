// The `scinco` command on a PC that misses something: no Orca, no voice install (no qrcode module).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const WIN = process.platform === 'win32'
const CLI = fileURLToPath(new URL('../../cli/scinco.mjs', import.meta.url))

/** An empty home whose PATH holds only `sh` (on Windows: nothing): no orca, python or qrencode of the machine leaks in. */
function emptyPc() {
  const home = mkdtempSync(join(tmpdir(), 'sc-'))
  const bin = join(home, 'bin')
  mkdirSync(bin)
  if (!WIN) symlinkSync('/bin/sh', join(bin, 'sh'))
  return { home, bin, conf: join(home, 'conf'), data: join(home, 'data'), env: {} as Record<string, string> }
}

/** A python that only answers `-c <code> <text>` with the given script. Windows has no scripts that look like a program:
 * there it is this node under the name python.exe, and a preload answers in its place. */
function fakePython(pc: Pc, script: { sh: string; js: string }) {
  const dir = join(pc.data, 'stt-venv', WIN ? 'Scripts' : 'bin')
  mkdirSync(dir, { recursive: true })
  if (!WIN) return writeFileSync(join(dir, 'python'), `#!/bin/sh\n${script.sh}\n`, { mode: 0o755 })
  copyFileSync(process.execPath, join(dir, 'python.exe'))
  const preload = join(pc.home, 'python.cjs')
  writeFileSync(preload, `if (/python\\.exe$/i.test(process.execPath)) { ${script.js} }`)
  pc.env.NODE_OPTIONS = `--require "${preload.replaceAll('\\', '/')}"`
}
type Pc = ReturnType<typeof emptyPc>

/** `lang` null: no SCINCO_LANG, the language comes from the locale (pc.env) as for a person. */
function run(pc: Pc, args: string[], lang: string | null = 'en') {
  return new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
    const env = { HOME: pc.home, PATH: pc.bin, SCINCO_CONFIG: pc.conf, SCINCO_DATA: pc.data, SCINCO_BOTS: join(pc.home, 'bots'), ...(lang ? { SCINCO_LANG: lang } : {}), ...(WIN ? { USERPROFILE: pc.home, LOCALAPPDATA: join(pc.home, 'local'), SystemRoot: process.env.SystemRoot } : {}), ...pc.env }
    const p = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', reject)
    p.on('close', (status) => resolve({ status, out, err }))
  })
}

async function pair(python?: { sh: string; js: string }, lang?: string) {
  const pc = emptyPc()
  mkdirSync(pc.conf)
  const sock = WIN ? `\\\\.\\pipe\\scinco-test-${randomUUID()}` : join(pc.conf, 'admin.sock')
  writeFileSync(join(pc.conf, 'bridge.env'), `BRIDGE_PUBLIC='1'\nBRIDGE_TOKEN='t'\nBRIDGE_ADMIN_SOCKET='${sock}'\nBRIDGE_PUBLIC_URL='https://pc.example.com'\n`)
  if (python) fakePython(pc, python)
  const server = createServer((_req, res) => res.setHeader('content-type', 'application/json').end(JSON.stringify({ code: '123456', expiresIn: 600 })))
  await new Promise<void>((r) => server.listen(sock, r))
  try {
    return await run(pc, ['pair'], lang)
  } finally {
    server.close()
    rmSync(pc.home, { recursive: true, force: true })
  }
}

const NO_MODULE = {
  sh: `echo 'Traceback (most recent call last):' >&2; echo "ModuleNotFoundError: No module named 'qrcode'" >&2; exit 1`,
  js: `console.error("Traceback (most recent call last):\\nModuleNotFoundError: No module named 'qrcode'"); process.exit(1)`,
}

test('scinco pair without the qrcode module: code, PC address and a one-line hint, no Traceback', async () => {
  for (const python of [NO_MODULE, undefined]) {
    const r = await pair(python)
    assert.equal(r.status, 0, r.err)
    assert.match(r.out, /123 456/)
    assert.match(r.out, /PC address\s+https:\/\/pc\.example\.com/)
    assert.equal(r.out.split('\n').filter((l) => /QR skipped/.test(l)).length, 1)
    assert.doesNotMatch(r.out + r.err, /Traceback|ModuleNotFound/)
    assert.equal(r.err, '')
  }
  assert.match((await pair(NO_MODULE, 'ko')).out, /QR 은 생략했어요/)
})

test('scinco pair with the qrcode module prints the QR after the code, no hint', async () => {
  const r = await pair({ sh: 'echo "QR[$3]"', js: 'console.log("QR[" + process.argv.at(-1) + "]"); process.exit()' })
  assert.match(r.out, /123 456[\s\S]*QR\[https:\/\/pc\.example\.com\/chat\]/)
  assert.doesNotMatch(r.out, /QR skipped/)
})

test('setup without Orca points to orca.dev with the next step', { skip: process.platform === 'darwin' && 'a Mac may have /Applications/Orca.app' }, async () => {
  for (const lang of ['en', 'ko']) {
    const pc = emptyPc()
    const r = await run(pc, ['setup'], lang)
    rmSync(pc.home, { recursive: true, force: true })
    assert.equal(r.status, 1)
    assert.match(r.err, /https:\/\/orca\.dev/)
    assert.match(r.err, /scinco setup/)
  }
})

test('install links never point to the unrelated orca site', () => {
  for (const f of ['README.md', 'install.sh', 'install.ps1', 'cli/scinco.mjs']) {
    assert.doesNotMatch(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'), /orca\.so\b/, f)
  }
})

// ---------- setup again over its own settings (an update, or the install line pasted again) ----------

const FAKE_ORCA = fileURLToPath(new URL('../../scripts/fake-orca.mjs', import.meta.url))

/** A PC with the fake Orca as ORCA_BIN; setup runs without services, voice or tunnel download. */
function orcaPc() {
  const pc = emptyPc()
  const state = join(pc.home, 'orca-state.json')
  const orca = join(pc.bin, WIN ? 'orca.cmd' : 'orca')
  if (WIN) writeFileSync(orca, `@set "FAKE_ORCA_STATE=${state}" & "${process.execPath}" "${FAKE_ORCA}" %*\r\n`)
  else writeFileSync(orca, `#!/bin/sh\nexport FAKE_ORCA_STATE='${state}'\nexec '${process.execPath}' '${FAKE_ORCA}' "$@"\n`, { mode: 0o755 })
  pc.env.ORCA_BIN = orca
  return { ...pc, repos: () => (existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')).repos as string[] : []) }
}
type OrcaPc = ReturnType<typeof orcaPc>

/** No services, no voice, and an own URL (no cloudflared download) unless the test gives another. */
const SETUP = ['setup', '--no-voice', '--no-service']
const envFile = (pc: Pc) => join(pc.conf, 'bridge.env')
function settings(pc: Pc) {
  const env: Record<string, string> = {}
  for (const line of readFileSync(envFile(pc), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)='(.*)'$/.exec(line)
    if (m) env[m[1]] = m[2].replaceAll("'\\''", "'")
  }
  return env
}
async function setup(pc: OrcaPc, args: string[] = [], lang: string | null = 'en') {
  const url = args.some((a) => a.startsWith('--url=')) ? [] : ['--url=https://pc.example.com']
  const r = await run(pc, [...SETUP, ...url, ...args], lang)
  assert.equal(r.status, 0, r.out + r.err)
  return r
}
async function withPc(fn: (pc: OrcaPc) => Promise<void>) {
  const pc = orcaPc()
  try {
    await fn(pc)
  } finally {
    rmSync(pc.home, { recursive: true, force: true })
  }
}
/** What `scinco memory connect` and a person who edits the file add: keys setup never writes. */
const ADDED = `BRIDGE_CONTINUITY='1'\nBRIDGE_APPROVAL_TIMEOUT_S='900'\nGLASS_COORDINATOR_NAMES='Juniper,Marlow'\nBRIDGE_SHARED_ORCA='0'\nBRIDGE_NOTIFY='0'\nOWNER_NAME='Rowan O'\\''Day'\n`

test('first setup: the same keys as before, the default bot, no backup', () => withPc(async (pc) => {
  const r = await setup(pc, ['--no-relay'])
  const env = settings(pc)
  assert.deepEqual(Object.keys(env), ['BRIDGE_PUBLIC', 'BRIDGE_TOKEN', 'BRIDGE_ADAPTER', 'BRIDGE_HOST', 'BRIDGE_PORT', 'BRIDGE_ADMIN_SOCKET', 'BRIDGE_STATE_DIR',
    'BRIDGE_STATE_FILE', 'BRIDGE_CORS_ORIGIN', 'BRIDGE_LANG', 'BRIDGE_APP_NAME', 'BRIDGE_TRASH_DIR', 'ORCA_BIN', 'ORCA_TARGET', 'ORCA_SESSION_FILE', 'ORCA_BOTS_DIR',
    'BOT_NAME', 'BOT_PURPOSE', 'BOT_RULES_TEMPLATE', 'TUNNEL_METRICS', 'TUNNEL_LOG', 'BRIDGE_PUBLIC_URL', 'RELAY_URL'])
  const edition = JSON.parse(readFileSync(new URL('../../edition.json', import.meta.url), 'utf8'))
  const name = edition.defaultBotName ?? 'Orca'
  assert.equal(env.BOT_NAME, name)
  assert.equal(env.ORCA_TARGET, `home:${join(pc.home, 'bots', name.replace(/[^\w.-]+/g, '-'))}`)
  assert.equal(env.BRIDGE_LANG, 'en')
  assert.equal(env.BOT_PURPOSE, 'Default bot · coding requests and worker sessions')
  assert.match(env.BOT_RULES_TEMPLATE, /templates[\\/]rules\.en\.md$/)
  assert.equal(env.BRIDGE_PORT, '8790')
  assert.equal(env.TUNNEL_METRICS, '127.0.0.1:20249')
  assert.equal(env.BRIDGE_PUBLIC_URL, 'https://pc.example.com')
  assert.equal(env.RELAY_URL, '')
  assert.match(env.BRIDGE_TOKEN, /^[0-9a-f]{64}$/)
  assert.deepEqual(pc.repos(), [env.ORCA_TARGET.slice(5)])
  assert.ok(!existsSync(`${envFile(pc)}.bak`))
  assert.doesNotMatch(r.out, /previous settings/)
  if (!WIN) assert.equal(statSync(envFile(pc)).mode & 0o777, 0o600)
}))

test('setup again keeps Continuity, the bot, the language under another locale and keys it does not know; one backup', () => withPc(async (pc) => {
  for (const first of ['ko', 'en']) {
    rmSync(pc.conf, { recursive: true, force: true })
    rmSync(join(pc.home, 'bots'), { recursive: true, force: true })
    await setup(pc, ['--bot-name=Pebble Bot'], first)
    const custom = { ORCA_SESSION_FILE: join(pc.home, 'elsewhere', 'session'), ORCA_BOTS_DIR: join(pc.home, 'elsewhere', 'bots'), BRIDGE_STT_MODEL: 'medium' }
    appendFileSync(envFile(pc), ADDED + Object.entries(custom).map(([k, v]) => `${k}='${v}'\n`).join(''))
    const before = settings(pc)
    const beforeText = readFileSync(envFile(pc), 'utf8')
    const bots = readdirSync(join(pc.home, 'bots'))
    // An update from a shell with the other language, and no options but the ones `scinco update` adds.
    pc.env.LC_ALL = first === 'ko' ? 'en_US.UTF-8' : 'ko_KR.UTF-8'
    const r = await setup(pc, [], null)
    delete pc.env.LC_ALL
    const after = settings(pc)
    for (const k of ['BRIDGE_CONTINUITY', 'BRIDGE_APPROVAL_TIMEOUT_S', 'GLASS_COORDINATOR_NAMES', 'BRIDGE_SHARED_ORCA', 'BRIDGE_NOTIFY', 'OWNER_NAME',
      'BRIDGE_TOKEN', 'BOT_NAME', 'BOT_PURPOSE', 'BRIDGE_LANG', 'BOT_RULES_TEMPLATE', 'ORCA_TARGET', 'ORCA_SESSION_FILE', 'ORCA_BOTS_DIR', 'BRIDGE_STT_MODEL']) {
      assert.equal(after[k], before[k], `${first}: ${k}`)
    }
    assert.equal(after.BRIDGE_CONTINUITY, '1')
    assert.equal(after.OWNER_NAME, "Rowan O'Day")
    assert.equal(after.BOT_NAME, 'Pebble Bot')
    assert.equal(after.BRIDGE_LANG, first)
    assert.match(after.BOT_RULES_TEMPLATE, new RegExp(`rules\\.${first}\\.md$`))
    assert.ok(!('BOT_RUN_TAG' in after), 'not shared: no run tag')
    // No second default bot: the same folder, nothing new in Orca.
    assert.deepEqual(readdirSync(join(pc.home, 'bots')), bots)
    assert.deepEqual(pc.repos(), [join(pc.home, 'bots', 'Pebble-Bot')])
    // One copy of the file as it was, private, named in the output.
    assert.equal(readFileSync(`${envFile(pc)}.bak`, 'utf8'), beforeText)
    if (!WIN) assert.equal(statSync(`${envFile(pc)}.bak`).mode & 0o777, 0o600)
    assert.ok(r.out.includes(`${envFile(pc)}.bak`), r.out)
    // Again with nothing to change: the backup stays the copy of the last real change.
    const again = await setup(pc, [], null)
    assert.equal(readFileSync(`${envFile(pc)}.bak`, 'utf8'), beforeText)
    assert.ok(!again.out.includes('.bak'), again.out)
    assert.deepEqual(readdirSync(pc.conf).filter((f) => f.startsWith('bridge.env')).sort(), ['bridge.env', 'bridge.env.bak'])
  }
}))

test('setup again: the options given on that run win, and nothing else changes', () => withPc(async (pc) => {
  await setup(pc, ['--bot-name=Pebble', '--no-relay'], 'ko')
  appendFileSync(envFile(pc), ADDED + `BRIDGE_STT_PYTHON='${join(pc.data, 'gone', 'python')}'\n`)
  await setup(pc, ['--bot-name=Quartz', '--relay=https://relay.example.com', '--url=https://other.example.com', '--shared'], 'en')
  const env = settings(pc)
  assert.equal(env.BOT_NAME, 'Quartz')
  assert.equal(env.ORCA_TARGET, `home:${join(pc.home, 'bots', 'Quartz')}`)
  assert.deepEqual(pc.repos(), [join(pc.home, 'bots', 'Pebble'), join(pc.home, 'bots', 'Quartz')])
  assert.equal(env.RELAY_URL, 'https://relay.example.com')
  assert.equal(env.BRIDGE_PUBLIC_URL, 'https://other.example.com')
  assert.equal(env.BRIDGE_SHARED_ORCA, '1')
  assert.equal(env.BOT_RUN_TAG, 'scinco-main')
  // SCINCO_LANG set on the run is asked for too: the built-in texts follow it.
  assert.equal(env.BRIDGE_LANG, 'en')
  assert.equal(env.BOT_PURPOSE, 'Default bot · coding requests and worker sessions')
  assert.match(env.BOT_RULES_TEMPLATE, /rules\.en\.md$/)
  // --no-voice: no python for the bridge to start.
  assert.ok(!('BRIDGE_STT_PYTHON' in env))
  assert.equal(env.BRIDGE_CONTINUITY, '1')
  assert.equal(env.BRIDGE_APPROVAL_TIMEOUT_S, '900')

  // A purpose and a rules file written by hand stay, whatever the language.
  appendFileSync(envFile(pc), `BOT_PURPOSE='Garden notes'\nBOT_RULES_TEMPLATE='${join(pc.home, 'my-rules.md')}'\n`)
  await setup(pc, [], 'ko')
  assert.equal(settings(pc).BOT_PURPOSE, 'Garden notes')
  assert.equal(settings(pc).BOT_RULES_TEMPLATE, join(pc.home, 'my-rules.md'))
  assert.equal(settings(pc).BRIDGE_LANG, 'ko')
}))
