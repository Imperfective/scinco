// Windows: the installer, the services behind the sign-in tasks, PATH. No task is registered and no real
// setting of the machine changes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore plain JavaScript
import { POWERSHELL, control, taskXml, userPath } from '../../cli/windows.mjs'

const WIN = process.platform === 'win32'
const only = { skip: !WIN && 'Windows only' }
const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(join(root, p), 'utf8').replaceAll('\r\n', '\n')
const temp = () => mkdtempSync(join(tmpdir(), 'scinco-win 한-'))
const drop = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
const ps = (script: string, env = {}) => spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } })
const until = async (ok: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 80; i++) {
    if (await ok()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

test('the PowerShell scripts are plain ASCII (5.1 reads them in the old code page) and share one guard', () => {
  for (const f of ['install.ps1', 'scripts/add-pc.ps1']) assert.doesNotMatch(read(f), /[^\x00-\x7f]/, f)
  const code = (s: string) => s.slice(s.indexOf("var shell = new ActiveXObject('WScript.Shell')")).split('\n').slice(0, 13).join('\n')
  assert.match(code(read('cli/win-hidden.js')), /WScript\.Sleep/)
  assert.equal(code(read('scripts/add-pc.ps1')), code(read('cli/win-hidden.js')))
})

test('a sign-in task: this user only, no administrator, no time limit, arguments kept', () => {
  const x = taskXml('S-1-5-21-1', ['a b.js', 'X=1&2', '<n>'])
  assert.match(x, /<LogonTrigger><Enabled>true<\/Enabled><UserId>S-1-5-21-1<\/UserId>/)
  assert.match(x, /LeastPrivilege/)
  assert.match(x, /<ExecutionTimeLimit>PT0S</)
  assert.match(x, /<Arguments>&quot;a b\.js&quot; &quot;X=1&amp;2&quot; &quot;&lt;n&gt;&quot;<\/Arguments>/)
})

test('both PowerShell scripts parse', only, () => {
  for (const f of ['install.ps1', 'scripts/add-pc.ps1']) {
    const r = ps('$e = $null; [void][Management.Automation.Language.Parser]::ParseFile($env:F, [ref]$null, [ref]$e); $e.Count', { F: join(root, f) })
    assert.equal(r.stdout.trim(), '0', f + r.stderr)
  }
})

test('a service: one copy, started again when it ends, "stop" ends it with everything it started', only, async () => {
  const dir = temp()
  // The program: writes its own and its child's process id, then waits.
  writeFileSync(join(dir, 'p.mjs'), `import { spawn } from 'node:child_process'; import { appendFileSync } from 'node:fs'
const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)'], { stdio: 'ignore' }); appendFileSync(${JSON.stringify(join(dir, 'pids'))}, process.pid + ' ' + c.pid + '\\n'); setInterval(() => {}, 1e3)`)
  writeFileSync(join(dir, 's.mjs'), `import { serve, start } from ${JSON.stringify(new URL('../../cli/windows.mjs', import.meta.url).href)}
serve(${JSON.stringify(dir)}, 'bridge', { start: (log) => start(process.execPath, [${JSON.stringify(join(dir, 'p.mjs'))}], { stdio: ['ignore', log, log] }), restartMs: 100, log: ${JSON.stringify(join(dir, 'log'))} })`)
  const pids = () => (existsSync(join(dir, 'pids')) ? readFileSync(join(dir, 'pids'), 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number)) : [])
  const alive = (pid: number) => { try { return process.kill(pid, 0) } catch { return false } }
  assert.equal(await control(dir, 'bridge', 'status'), null, 'nothing runs yet')
  const s = spawn(process.execPath, [join(dir, 's.mjs')], { stdio: 'inherit', windowsHide: true })
  const ended = new Promise((r) => s.on('exit', r))
  try {
    assert.ok(await until(() => pids().length === 1))
    assert.equal((await control(dir, 'bridge', 'status')).pid, pids()[0][0])
    const second = spawnSync(process.execPath, [join(dir, 's.mjs')], { timeout: 10_000, windowsHide: true })
    assert.equal(second.status, 0, 'a second copy ends at once, and is not started again')
    process.kill(pids()[0][0])
    assert.ok(await until(() => pids().length === 2), 'started again')
    assert.deepEqual(await control(dir, 'bridge', 'stop'), { stopped: true })
    assert.equal(await ended, 0)
    assert.ok(await until(() => !pids()[1].some(alive)), 'the program and its child are gone')
  } finally {
    s.kill()
    for (const p of pids().flat()) if (alive(p)) process.kill(p)
    drop(dir)
  }
})

/** A registry key of its own in place of HKCU:\Environment. */
function testKey() {
  const key = `HKCU:\\Software\\ScincoTest-${process.pid}-${Date.now()}`
  assert.equal(ps("New-Item $env:K | Out-Null; New-ItemProperty $env:K -Name Path -Value '%SystemRoot%\\x;C:\\y z' -PropertyType ExpandString | Out-Null", { K: key }).status, 0)
  return {
    key,
    path: () => ps("$i = Get-Item $env:K; [string]$i.GetValueKind('Path') + '|' + $i.GetValue('Path', '', 'DoNotExpandEnvironmentNames')", { K: key }).stdout.trim(),
    drop: () => void ps('Remove-Item $env:K -Recurse', { K: key }),
  }
}

test('PATH: added once, removed again, the rest and its %VARIABLES% untouched', only, () => {
  const k = testKey()
  process.env.SCINCO_ENV_KEY = k.key
  try {
    assert.equal(userPath('add', 'C:\\new bin'), 'changed')
    assert.equal(userPath('add', 'C:\\new bin'), 'same')
    assert.equal(k.path(), 'ExpandString|%SystemRoot%\\x;C:\\y z;C:\\new bin')
    assert.equal(userPath('remove', 'C:\\new bin'), 'changed')
    assert.equal(k.path(), 'ExpandString|%SystemRoot%\\x;C:\\y z')
  } finally {
    delete process.env.SCINCO_ENV_KEY
    k.drop()
  }
})

test('install.ps1 from cmd.exe and PowerShell: installs, `scinco` works, an update keeps it, uninstall removes it', only, async () => {
  const t = temp()
  const k = testKey()
  const home = join(t, 'home')
  mkdirSync(join(t, 'orca'), { recursive: true })
  mkdirSync(home)
  const tar = join(process.env.SystemRoot!, 'System32', 'tar.exe')
  // The archive holds one folder, as GitHub's does.
  assert.equal(spawnSync(tar, ['-czf', join(t, 'src.tgz'), '--exclude', 'node_modules', '-C', join(root, '..'), ...['cli', 'bridge/src', 'bridge/stt', 'bridge/web', 'bridge/package.json', 'templates', 'edition.json', 'install.ps1'].map((p) => `${basename(root)}/${p}`)], { windowsHide: true, stdio: 'inherit' }).status, 0)
  writeFileSync(join(t, 'orca', 'orca.cmd'), `@set "FAKE_ORCA_STATE=%~dp0state.json" & "${process.execPath}" "${join(root, 'scripts', 'fake-orca.mjs')}" %*\r\n`)
  const web = createServer((_q, res) => res.setHeader('content-type', 'text/plain; charset=utf-8').end(read('install.ps1')))
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}/install.ps1`
  const env = { ...process.env, USERPROFILE: home, SCINCO_TARBALL: join(t, 'src.tgz'), ORCA_BIN: join(t, 'orca', 'orca.cmd'), SCINCO_CONFIG: join(t, 'conf'), SCINCO_DATA: join(home, '.local', 'share', 'scinco'), SCINCO_BOTS: join(t, 'bots'), SCINCO_LANG: 'en', SCINCO_ENV_KEY: k.key }
  const cmd = (line: string, extra = {}) => new Promise<{ code: number | null; out: string }>((done) => {
    const p = spawn(process.env.ComSpec!, ['/d', '/s', '/c', `"${line}"`], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: true })
    let out = ''
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => (out += d))
    p.on('close', (code) => done({ code, out }))
  })
  const install = (extra = {}) => cmd(`powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm ${url}))) --no-voice --no-service --no-relay --url=https://pc.example.com"`, extra)
  const scinco = join(home, '.local', 'bin', 'scinco.cmd')
  try {
    const first = await install()
    assert.equal(first.code, 0, first.out)
    assert.match(first.out, /Windows support is beta/)
    assert.match(k.path(), /;[^;]*\\home\\\.local\\bin$/, 'scinco is on the PATH of new windows')
    assert.doesNotMatch(readFileSync(scinco, 'latin1'), /[^\x00-\x7f]/, 'a Korean user name is not in the .cmd file')
    const settings = readFileSync(join(t, 'conf', 'bridge.env'), 'utf8')
    const help = await cmd(`"${scinco}" help`)
    assert.equal(help.code, 0, help.out)
    assert.match(help.out, /a new 6-digit pairing code/)

    // Continuity turned on, a key setup never writes: both survive the install line pasted again.
    writeFileSync(join(t, 'conf', 'bridge.env'), `${settings}BRIDGE_CONTINUITY='1'\nBRIDGE_APPROVAL_TIMEOUT_S='900'\n`)
    const again = await install()
    assert.equal(again.code, 0, again.out)
    const token = (s: string) => /BRIDGE_TOKEN='?([^'\n]+)/.exec(s)?.[1]
    assert.ok(token(settings))
    const updated = readFileSync(join(t, 'conf', 'bridge.env'), 'utf8')
    assert.equal(token(updated), token(settings), 'an update keeps the settings')
    assert.match(updated, /^BRIDGE_CONTINUITY='1'$/m)
    assert.match(updated, /^BRIDGE_APPROVAL_TIMEOUT_S='900'$/m)

    const noOrca = await install({ ORCA_BIN: join(t, 'none.exe'), LOCALAPPDATA: t })
    assert.equal(noOrca.code, 1, noOrca.out)
    assert.match(noOrca.out, /https:\/\/orca\.dev/)
    assert.doesNotMatch(noOrca.out, /CategoryInfo|FullyQualifiedErrorId/, 'no PowerShell error block after the reason')

    const gone = await cmd(`"${scinco}" uninstall --purge`)
    assert.equal(gone.code, 0, gone.out)
    assert.ok(!existsSync(scinco) && !existsSync(join(home, '.local', 'share', 'scinco')) && !existsSync(join(t, 'conf', 'bridge.env')))
    assert.equal(k.path(), 'ExpandString|%SystemRoot%\\x;C:\\y z')
  } finally {
    web.close()
    k.drop()
    drop(t)
  }
})
