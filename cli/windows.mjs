// The Windows side of cli/scinco.mjs: services, the control pipe, PATH, Python.
//
// A service here is a Task Scheduler task of this user (no admin) that starts at sign-in and runs
//   wscript win-hidden.js → node scinco.mjs service <bridge|tunnel> → the bridge / cloudflared
// `service` keeps its program running, writes its log and answers on a named pipe ("status", "stop"):
// ending a task does not end what it started, and Windows has no signal to ask a program to stop.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, openSync, closeSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { commandLine, findWindowsCommand, killTree, spawnCommand } from '../bridge/src/platform.ts'

export const SERVICES = ['bridge', 'tunnel']
const here = dirname(fileURLToPath(import.meta.url))
const SYS = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
export const POWERSHELL = join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const quiet = { encoding: 'utf8', windowsHide: true }

export const which = (cmd) => findWindowsCommand(cmd)

export function findOrca() {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  return which(process.env.ORCA_BIN || 'orca') ?? which(join(local, 'Programs', 'orca', 'resources', 'bin', 'orca')) ?? which(join(homedir(), '.orca', 'cli', 'bin', 'orca'))
}

/** spawnSync for `orca`, which may be an .exe, a .cmd or (tests) a script. */
export function runSync(bin, args, opts = {}) {
  const c = commandLine(bin, args, opts.env)
  return spawnSync(c.file, c.args, { ...quiet, ...opts, ...c.options })
}

/** A second install (its own SCINCO_CONFIG) gets its own tasks and pipes. */
const isDefault = (conf) => conf.toLowerCase() === join(homedir(), '.config', 'scinco').toLowerCase()
const tag = (conf) => createHash('sha256').update(conf.toLowerCase()).digest('hex').slice(0, 10)
export const taskName = (conf, name) => `Scinco ${name}${isDefault(conf) ? '' : ` ${tag(conf)}`}`
const controlPipe = (conf, name) => `\\\\.\\pipe\\scinco-${name}-${tag(conf)}`

// ---------- talking to a running service ----------

/** Sends "status" or "stop"; null when the service is not running. */
export function control(conf, name, word, timeout = 8000) {
  return new Promise((resolve) => {
    let got = ''
    const s = connect(controlPipe(conf, name), () => s.write(word + '\n'))
    s.setTimeout(timeout, () => s.destroy())
    s.on('data', (d) => (got += d))
    s.on('error', () => {})
    s.on('close', () => {
      try {
        resolve(JSON.parse(got))
      } catch {
        resolve(null)
      }
    })
  })
}

/** Runs in the task: keeps `start()` running until "stop". */
export function serve(conf, name, { start, restartMs, log }) {
  let child = null
  let stopping = false
  const since = Date.now()
  if (existsSync(log) && statSync(log).size > 5 << 20) {
    try {
      rmSync(`${log}.1`, { force: true })
      renameSync(log, `${log}.1`)
    } catch {}
  }
  const note = (s) => {
    try {
      writeFileSync(log, `${new Date().toISOString()} ${name}: ${s}\n`, { flag: 'a' })
    } catch {}
  }
  const launch = () => {
    if (stopping) return
    const out = openSync(log, 'a')
    try {
      child = start(out)
    } catch (err) {
      note(`could not start: ${err.message}`)
      return void setTimeout(launch, restartMs)
    } finally {
      closeSync(out)
    }
    const mine = child
    let over = false
    const ended = (why) => {
      if (over) return
      over = true
      if (child === mine) child = null
      if (stopping) return
      note(`${why}, starting again in ${restartMs / 1000} s`)
      setTimeout(launch, restartMs)
    }
    mine.on('error', (err) => ended(err.message))
    mine.on('exit', (code) => ended(`ended (${code})`))
  }
  const server = createServer((s) => {
    s.on('error', () => {})
    s.once('data', async (d) => {
      const word = String(d).trim()
      if (word === 'stop') {
        stopping = true
        await stopChild(child)
        s.end(JSON.stringify({ stopped: true }), () => process.exit(0))
        setTimeout(() => process.exit(0), 500)
      } else s.end(JSON.stringify({ running: !!child, pid: child?.pid ?? null, since }))
    })
  })
  // The pipe is also the lock: a second copy of a service ends at once (0 = do not start me again).
  server.on('error', (err) => {
    note(err.code === 'EADDRINUSE' ? 'already running' : `control pipe: ${err.message}`)
    process.exit(err.code === 'EADDRINUSE' ? 0 : 1)
  })
  server.listen(controlPipe(conf, name), launch)
}

/** The bridge is asked to save and end (IPC); whatever is left after that is ended with its children. */
export async function stopChild(child) {
  if (!child || child.exitCode !== null) return
  const gone = new Promise((r) => child.once('exit', () => r(true)))
  if (child.connected) {
    child.send('stop', () => {})
    if (await Promise.race([gone, new Promise((r) => setTimeout(r, 2500, false))])) return
  }
  killTree(child.pid)
  await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))])
}

export const start = (file, args, opts) => spawnCommand(file, args, opts)

// ---------- the sign-in tasks ----------

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const schtasks = (...args) => spawnSync(join(SYS, 'schtasks.exe'), args, quiet)

function userSid() {
  const r = spawnSync(join(SYS, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], quiet)
  return /S-1-[\d-]+/.exec(r.stdout ?? '')?.[0] ?? null
}

export function taskXml(sid, args) {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Scinco (https://scinco.dev). Remove it with: scinco uninstall</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${sid}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${sid}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(join(SYS, 'wscript.exe'))}</Command><Arguments>${xml(args.map((a) => `"${a}"`).join(' '))}</Arguments></Exec></Actions>
</Task>
`
}

/** Registers the task of one service. Returns an error text, or null. */
export function installTask(conf, name, { node, cli, env }) {
  const sid = userSid()
  if (!sid) return 'whoami gave no user id'
  const vars = Object.entries({ ...env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }).map(([k, v]) => `${k}=${v}`)
  const args = ['//B', '//Nologo', '//E:JScript', join(here, 'win-hidden.js'), '5', ...vars, node, cli, 'service', name]
  const file = join(tmpdir(), `scinco-task-${process.pid}-${name}.xml`)
  try {
    writeFileSync(file, '\ufeff' + taskXml(sid, args), 'utf16le')
    const r = schtasks('/create', '/tn', taskName(conf, name), '/xml', file, '/f')
    return r.status === 0 ? null : (r.stderr || r.stdout || `exit ${r.status}`).trim()
  } finally {
    rmSync(file, { force: true })
  }
}

export const hasTask = (conf, name) => schtasks('/query', '/tn', taskName(conf, name)).status === 0
export const removeTask = (conf, name) => void schtasks('/delete', '/tn', taskName(conf, name), '/f')

export async function startService(conf, name) {
  if (await control(conf, name, 'status')) return true
  if (!hasTask(conf, name)) return false
  schtasks('/run', '/tn', taskName(conf, name))
  for (let i = 0; i < 40; i++) {
    if (await control(conf, name, 'status')) return true
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

export async function stopService(conf, name) {
  const r = await control(conf, name, 'stop')
  // Also ends a win-hidden.js that is waiting to start it again.
  if (hasTask(conf, name)) schtasks('/end', '/tn', taskName(conf, name))
  return !!r
}

/** "Windows Script Host" can be turned off by an organisation: then the tasks cannot run. */
export function scriptHostOff() {
  return ['HKLM', 'HKCU'].some((k) => /Enabled\s+REG_\w+\s+(0x0|0)\s*$/m.test(spawnSync(join(SYS, 'reg.exe'), ['query', `${k}\\Software\\Microsoft\\Windows Script Host\\Settings`, '/v', 'Enabled'], quiet).stdout ?? ''))
}

// ---------- files, PATH, Python ----------

/** Only this user, SYSTEM and administrators: what the profile folder has, also when the folder is elsewhere. */
export function privateFolder(dir) {
  const sid = userSid()
  if (!sid) return false
  const full = (id) => `*${id}:(OI)(CI)F`
  return spawnSync(join(SYS, 'icacls.exe'), [dir, '/inheritance:r', '/grant:r', full(sid), full('S-1-5-18'), full('S-1-5-32-544')], quiet).status === 0
}

/** Adds or removes `dir` in the user's PATH (the registry value keeps its type and its %VARIABLES%). */
export function userPath(action, dir) {
  const script = `
$key = $env:SCINCO_ENV_KEY; if (-not $key) { $key = 'HKCU:\\Environment' }
$dir = $env:SCINCO_PATH_DIR
$item = Get-Item -LiteralPath $key
$old = [string]$item.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$parts = @($old -split ';' | Where-Object { $_ })
$same = { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\\') -eq $dir.TrimEnd('\\') }
$has = @($parts | Where-Object $same).Count -gt 0
if ($env:SCINCO_PATH_ACTION -eq 'add') { if ($has) { 'same'; exit }; $parts = @($parts) + $dir }
else { if (-not $has) { 'same'; exit }; $parts = @($parts | Where-Object { -not (& $same) }) }
New-ItemProperty -LiteralPath $key -Name Path -Value ($parts -join ';') -PropertyType ExpandString -Force | Out-Null
if (-not $env:SCINCO_ENV_KEY) { [Environment]::SetEnvironmentVariable('SCINCO_PATH_CHANGED', '1', 'User'); [Environment]::SetEnvironmentVariable('SCINCO_PATH_CHANGED', $null, 'User') }
'changed'`
  const r = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    ...quiet, env: { ...process.env, SCINCO_PATH_ACTION: action, SCINCO_PATH_DIR: dir },
  })
  return r.status === 0 ? (/changed/.test(r.stdout) ? 'changed' : 'same') : 'failed'
}

/** A real Python 3.9+ as [command, ...arguments]: `python3` may only be the Microsoft Store's placeholder. */
export function findPython() {
  for (const c of [['py', '-3'], ['python'], ['python3']]) {
    const bin = which(c[0])
    if (!bin) continue
    const r = spawnSync(bin, [...c.slice(1), '-c', 'import sys; print("ok" if sys.version_info >= (3, 9) else "old")'], { ...quiet, timeout: 20_000 })
    if (r.status === 0 && /ok/.test(r.stdout)) return [bin, ...c.slice(1)]
  }
  return null
}

export const korean = () => /^ko/i.test(Intl.DateTimeFormat().resolvedOptions().locale)

/** Removes a folder whose files may still be in use for a moment. False when something stayed. */
export function removeFolder(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    return true
  } catch {
    return false
  }
}

export const emptyFolder = (dir) => !existsSync(dir) || readdirSync(dir).length === 0
