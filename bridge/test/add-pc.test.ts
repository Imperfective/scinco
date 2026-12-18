// The line `scinco add-pc` prints, run as pasted, against a fake ssh, a fake hub and two fake Orcas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createWeb } from 'node:http'
import { connect, createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore plain JavaScript
import { SITE, addPcLines, ownAddress } from '../../cli/add-pc.mjs'
import { parseReport } from '../src/pc-limits.ts'
import { pcId } from '../src/pcs.ts'

const WIN = process.platform === 'win32'
const file = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const FAKE_ORCA = file('../../scripts/fake-orca.mjs')
const FAKE_SSH = file('./fixtures/fake-ssh.mjs')

test('add-pc lines: the hub and the name are filled in, nothing that a shell would run', () => {
  const l = addPcLines('me@192.0.2.7', "김's \"Mac\" $(id) `x` %PATH%’", 2222)
  assert.equal(l.posix, `curl -fsSL ${SITE}/add-pc.sh | bash -s -- me@192.0.2.7 '김s Mac (id) x PATH' --ssh-port 2222`)
  assert.equal(l.windows, `powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm ${SITE}/add-pc.ps1))) me@192.0.2.7 '김s Mac (id) x PATH' --ssh-port 2222"`)
  assert.match(addPcLines('me@hub').posix, / -- me@hub$/)
  for (const bad of ['', 'hub', '-oProxyCommand=x@y', 'me@hub;id', 'me@hub x', 'me@$(id)', 'me@-x', "me@h'"]) assert.equal(addPcLines(bad), null, bad)
})

test('the address for another PC: how you signed in, then Tailscale, then the local network', () => {
  const ip = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }]
  const nets = { lo: ip('127.0.0.1', true), docker0: ip('172.17.0.1'), eth0: ip('203.0.113.9'), wlan0: ip('192.168.0.20'), ts: ip('100.101.1.2') }
  assert.deepEqual(ownAddress({ SSH_CONNECTION: '192.0.2.1 50000 192.0.2.7 2222' }, nets), { host: '192.0.2.7', port: 2222 })
  assert.deepEqual(ownAddress({}, nets), { host: '100.101.1.2', port: 22 })
  assert.deepEqual(ownAddress({}, { wlan0: nets.wlan0, eth0: nets.eth0 }), { host: '192.168.0.20', port: 22 })
  assert.deepEqual(ownAddress({}, { docker0: nets.docker0 }), { host: null, port: 22 })
})

// ---------- the scripts themselves ----------

/** Git's sh and bash on Windows; elsewhere the system's. */
function shell(name: string): string | null {
  if (!WIN) return spawnSync(name, ['-c', 'exit 0']).status === 0 ? name : null
  const git = spawnSync('where.exe', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]
  // git is in Git\cmd, Git\bin or Git\mingw64\bin
  return ['../..', '../../..'].map((up) => join(git ?? '', up, 'usr', 'bin', `${name}.exe`)).find((p) => existsSync(p)) ?? null
}

/** Windows starts only an .exe as `ssh`: this one hands its exact command line to the fake. */
function buildSsh(dir: string): string | null {
  const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  if (!existsSync(csc)) return null
  const q = (s: string) => `@"${s}"`
  writeFileSync(join(dir, 'ssh.cs'), `using System; using System.Diagnostics; class S { static int Main() {
    var c = Environment.CommandLine; var rest = c[0] == '"' ? c.Substring(c.IndexOf('"', 1) + 1) : c.IndexOf(' ') < 0 ? "" : c.Substring(c.IndexOf(' '));
    var p = Process.Start(new ProcessStartInfo(${q(process.execPath)}, "\\"" + ${q(FAKE_SSH)} + "\\" " + rest) { UseShellExecute = false });
    p.WaitForExit(); return p.ExitCode; } }`, 'utf8')
  const r = spawnSync(csc, ['-nologo', '-codepage:65001', `-out:${join(dir, 'ssh.exe')}`, join(dir, 'ssh.cs')], { encoding: 'utf8', windowsHide: true })
  assert.equal(r.status, 0, r.stdout)
  return join(dir, 'ssh.exe')
}

async function setup(kind: 'sh' | 'ps1', o: { noNode?: boolean } = {}) {
  const t = mkdtempSync(join(tmpdir(), 'scinco-add 한-'))
  const dirs = { hub: join(t, 'hub'), bin: join(t, 'bin'), home: join(t, 'home') }
  for (const d of [dirs.hub, join(dirs.hub, 'bin'), dirs.bin, dirs.home]) mkdirSync(d)
  const slash = (s: string) => s.replaceAll('\\', '/')
  const script = (at: string, body: string) => {
    writeFileSync(at, `#!/bin/sh\n${body}\n`)
    chmodSync(at, 0o755)
  }
  const node = slash(process.execPath)
  script(join(dirs.hub, 'bin', 'orca'), `FAKE_ORCA_STATE="$HOME/state.json" exec "${node}" "${slash(FAKE_ORCA)}" "$@"`)
  // Windows: the hub's sh cannot see Windows processes (fixtures/fake-ssh.mjs), so these two look them up.
  const look = (js: string) => `exec "$FAKE_NODE" -e '${js}' -- "$@"`
  script(join(dirs.hub, 'bin', 'hubkill'), look('const a = process.argv.slice(1); try { a[0] === "-0" ? process.kill(+a[1], 0) : process.kill(+a[0]) } catch { process.exit(1) }'))
  if (WIN) script(join(dirs.hub, 'bin', 'ps'), look('const r = require("child_process").spawnSync("powershell.exe", ["-NoProfile", "-Command", "(Get-Process -Id " + process.argv.at(-1) + ").StartTime.Ticks"], { encoding: "utf8" }); process.stdout.write(r.stdout)'))
  script(join(dirs.bin, 'orca'), `FAKE_ORCA_STATE="${slash(join(t, 'pc.json'))}" exec "${node}" "${slash(FAKE_ORCA)}" "$@"`)
  script(join(dirs.bin, 'ssh'), `exec "${node}" "${slash(FAKE_SSH)}" "$@"`)
  writeFileSync(join(dirs.bin, 'orca.cmd'), `@set "FAKE_ORCA_STATE=%~dp0..\\pc.json" & "${process.execPath}" "${FAKE_ORCA}" %*\r\n`)
  const orca = createServer((s) => void s.on('error', () => {}).end('hi'))
  await new Promise<void>((r) => orca.listen(0, '127.0.0.1', r))
  const web = createWeb((req, res) => res.setHeader('content-type', 'text/plain; charset=utf-8').end(readFileSync(file(`../../scripts${req.url}`), 'utf8')))
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: dirs.home, USERPROFILE: dirs.home, SCINCO_CONFIG: join(t, 'conf'), SCINCO_NO_SERVICE: '1',
    FAKE_HUB: dirs.hub, FAKE_HUB_SH: shell('sh') ?? '', MSYS2_ARG_CONV_EXCL: '*', SCINCO_LIMITS_EVERY: '2',
  }
  // Windows may hold it as Path: two spellings would be two variables.
  for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]
  const bash = shell('bash')
  env.PATH = [dirs.bin, ...(WIN && bash ? [join(bash, '..')] : []), process.env.PATH].join(delimiter)
  // No Node.js on this PC (the fakes start theirs by its full path).
  if (o.noNode) env.PATH = env.PATH.split(delimiter).filter((d) => !existsSync(join(d, WIN ? 'node.exe' : 'node'))).join(delimiter)
  if (kind === 'ps1') Object.assign(env, { ORCA_BIN: join(dirs.bin, 'orca.cmd'), SCINCO_SSH: buildSsh(t) ?? '' })
  else writeFileSync(join(dirs.hub, 'open'), '') // add-pc.sh needs a key that works already

  const port = (orca.address() as AddressInfo).port
  /** The line as pasted into bash / cmd.exe, with the test's own web server for the site. */
  const paste = (rest: (line: string) => string) => {
    const line = rest(addPcLines('me@hub.test', '집 PC')[kind === 'sh' ? 'posix' : 'windows']).replace(SITE, `http://127.0.0.1:${(web.address() as AddressInfo).port}`)
    return new Promise<{ code: number | null; out: string }>((done) => {
      const p = kind === 'sh' ? spawn(bash!, ['-c', line], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        : spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: true })
      let out = ''
      for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => (out += d))
      p.on('exit', (code) => setTimeout(() => done({ code, out }), 200))
    })
  }
  const add = (extra: string) => paste((l) => (kind === 'sh' ? `${l} ${extra}` : l.replace(/"$/, ` ${extra}"`)))
  const readLog = (): any[] => readFileSync(join(dirs.hub, 'ssh.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  return {
    t, dirs, port, add, paste,
    remove: () => paste((l) => l.replace(/me@hub\.test '집 PC'/, '--remove')),
    conf: () => Object.fromEntries(readFileSync(join(t, 'conf', 'hub-tunnel'), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])),
    hubState: () => JSON.parse(readFileSync(join(dirs.hub, 'state.json'), 'utf8')),
    pcState: () => JSON.parse(readFileSync(join(t, 'pc.json'), 'utf8')),
    log: readLog,
    /** This PC's report as the hub keeps it (its id from the name, as the hub's bridge works it out). */
    report: (name = '집 PC') => {
      const f = join(dirs.hub, '.config', 'scinco', 'pc-limits', `${pcId(name)}.json`)
      return existsSync(f) ? readFileSync(f, 'utf8') : undefined
    },
    keys: () => (existsSync(join(dirs.hub, '.ssh', 'authorized_keys')) ? readFileSync(join(dirs.hub, '.ssh', 'authorized_keys'), 'utf8') : ''),
    /** The limits jobs of this setup that run. */
    jobs: () => {
      const tag = t.split(/[\\/]/).pop()!
      if (!WIN) return spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes('hub-limits.') && l.includes(tag) && !/\bps\b/.test(l)).length
      const ps = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(wscript|bash)\\.exe$' -and $_.CommandLine -and $_.CommandLine.Contains('hub-limits.') -and $_.CommandLine.Contains($env:TAG) }).Count`
      return Number(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', env: { ...process.env, TAG: tag }, windowsHide: true }).stdout.trim())
    },
    /** Ends the tunnel's ssh on this PC (its session on the hub is another process), and starts it again as launchd,
     * systemd or the sign-in task's script do. */
    cut: () => process.kill(readLog().findLast((l) => l.forward && /while kill/.test(l.command)).pid),
    restart: () => void (kind === 'sh' && spawnSync(bash!, ['-c', 'nohup bash "$SCINCO_CONFIG/hub-tunnel.sh" </dev/null >/dev/null 2>&1 & echo $! >"$SCINCO_CONFIG/hub-tunnel.pid"'], { env, stdio: 'ignore' })),
    close: () => { orca.close(); web.close(); rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) },
  }
}

/** What the hub gets at its end of the tunnel. */
const through = (port: number) => new Promise<string>((r) => {
  const s = connect(port, '127.0.0.1')
  s.on('data', (d) => { r(String(d)); s.destroy() }).on('error', () => r('closed')).on('close', () => r('closed'))
})

const started = (pid: number) => { try { return process.kill(pid, 0) } catch { return false } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('both scripts use the same words for the hub', () => {
  const read = (f: string) => readFileSync(file(`../../scripts/${f}`), 'utf8').replaceAll('\r\n', '\n')
  const [sh, ps] = [read('add-pc.sh'), read('add-pc.ps1')]
  for (const name of ['started', 'hold', 'close']) {
    const a = new RegExp(`^${name}='(.*)'$`, 'm').exec(sh)![1].replace(`'"$started"'`, '<started>')
    const b = new RegExp(`^  \\$${name} = '(.*)'$`, 'm').exec(ps)![1].replace(`' + $started + '`, '<started>')
    assert.equal(a, b, name)
    assert.doesNotMatch(a, /['"]/, 'no quotes')
  }
})

test('closing a dead session ends exactly the recorded one', { skip: !shell('sh') && 'no sh' }, async () => {
  // The real commands in the real sh: the outer sh stands for sshd.
  const t = mkdtempSync(join(tmpdir(), 'scinco-hold 한-'))
  const src = readFileSync(file('../../scripts/add-pc.sh'), 'utf8')
  const line = (name: string): string => new RegExp(`^${name}='(.*)'\\r?$`, 'm').exec(src)![1]
  const [hold, close] = ['hold', 'close'].map((n) => `exec sh -c '${line(n).replace(`'"$started"'`, line('started')).replaceAll('PORT', '47601')}'`)
  const sh = shell('sh')!
  const env = { ...process.env, HOME: t.replaceAll('\\', '/'), PATH: WIN ? `${join(sh, '..')};${process.env.PATH}` : process.env.PATH, HOLD: hold }
  const pidFile = join(t, '.config', 'scinco', 'tunnel-47601.pid')
  const run = () => spawnSync(sh, ['-c', close], { env, encoding: 'utf8', windowsHide: true })
  const sshd = () => {
    const p = spawn(sh, ['-c', 'sh -c "$HOLD" & wait; :'], { env, stdio: 'ignore', windowsHide: true })
    return { p, ended: new Promise<string>((r) => p.on('exit', () => r('ended'))) }
  }
  const one = sshd()
  try {
    for (let i = 0; i < 50 && !(existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim()); i++) await sleep(100)
    const record = readFileSync(pidFile, 'utf8')
    assert.match(record, /^\d+ \w+\n$/)
    // The same process id with another start time is another program: left alone.
    writeFileSync(pidFile, record.replace(/ \w+/, ' 12345'))
    assert.equal(run().status, 0)
    assert.ok(!existsSync(pidFile))
    assert.equal(await Promise.race([one.ended, sleep(500)]), undefined, 'not the recorded one')
    writeFileSync(pidFile, record)
    assert.equal(run().status, 0)
    assert.equal(await Promise.race([one.ended, sleep(5000)]), 'ended')
    const none = run()
    assert.equal(none.status, 0)
    assert.equal(none.stderr, '', 'nothing to close is fine')
  } finally {
    one.p.kill()
    rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

for (const kind of ['sh', 'ps1'] as const) {
  const missing = kind === 'ps1' && !WIN ? 'Windows only' : !shell('sh') || !shell('bash') ? 'no sh and bash' : kind === 'ps1' && !existsSync(join(process.env.SystemRoot ?? '', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')) ? 'no compiler for the fake ssh' : false
  test(`add-pc.${kind}: the pasted line connects this PC to a hub, --remove undoes all of it`, { skip: missing }, async () => {
    const pc = await setup(kind)
    try {
      const wrong = await pc.add('--port 1')
      assert.equal(wrong.code, 1, wrong.out)
      assert.match(wrong.out, /nothing listens on port 1 here/)
      assert.doesNotMatch(wrong.out, /CategoryInfo|FullyQualifiedErrorId/, 'no PowerShell error block after the reason')

      const r = await pc.add(`--port ${pc.port} --ssh-port 2222`)
      assert.equal(r.code, 0, r.out)
      assert.equal(/Windows support is beta/.test(r.out), kind === 'ps1')
      const c = pc.conf()
      assert.equal(c.hub, 'me@hub.test')
      assert.equal(c.name, '집 PC')
      assert.equal(c.sshport, '2222')
      const saved = pc.hubState().envs[c.env]
      assert.equal(saved.name, '집 PC')
      assert.match(saved.code, /desktop=false$/, 'desktop control is never granted')
      assert.deepEqual(pc.pcState().devices, [c.device])
      assert.equal(await through(Number(c.hport)), 'hi', 'the hub reaches the Orca here')

      // The network drops: the PC's ssh ends, the hub keeps the dead session and its port. The next try gets through.
      const record = () => readFileSync(join(pc.dirs.hub, '.config', 'scinco', `tunnel-${c.hport}.pid`), 'utf8')
      const before = record()
      writeFileSync(join(pc.dirs.hub, 'cut'), '')
      pc.cut()
      await sleep(1500)
      assert.ok(started(Number(before.split(' ')[0])), 'the dead session is still there')
      rmSync(join(pc.dirs.hub, 'cut'))
      pc.restart()
      for (let i = 0; i < 60 && (!existsSync(join(pc.dirs.hub, '.config', 'scinco', `tunnel-${c.hport}.pid`)) || record() === before || !record().trim()); i++) await sleep(500)
      assert.notEqual(record(), before, 'a new session on the same port')
      assert.ok(!started(Number(before.split(' ')[0])), 'the dead one is closed')
      assert.equal(await through(Number(c.hport)), 'hi')
      assert.ok(pc.log().slice(-3).every((x) => x.opts.includes('port 2222')))
      assert.ok(!pc.log().some((x) => /s3cret/.test(x.command)) , 'the pairing link is not on a command line')
      if (kind === 'ps1') {
        assert.ok(existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')), 'a key was made for the hub')
        assert.match(readFileSync(join(pc.dirs.hub, '.ssh', 'authorized_keys'), 'utf8'), new RegExp(`${c.keymark}\\s*$`, 'm'))
      }

      // What is left of this PC's accounts is on the hub, as numbers only, under this PC's id.
      assert.match(r.out, /limits: sent to me@hub\.test, then every 1 minutes/)
      const sent = parseReport(pc.report()!)
      assert.ok(sent, pc.report())
      assert.deepEqual([...sent.keys()], ['claude', 'codex'], 'a provider Orca cannot read is left out')
      assert.deepEqual(sent.get('claude')!.windows.map((w) => [w.kind, w.left]), [['session', 88], ['weekly', 87]], 'no model\'s own window')
      assert.doesNotMatch(pc.report()!, /@|example|acc-|email|account/i)
      const limitLines = () => pc.keys().split('\n').filter((l) => l.startsWith('restrict,command='))
      assert.equal(limitLines().length, 1)
      assert.match(limitLines()[0], new RegExp(`\\$d/${pcId('집 PC')}\\.json" ssh-ed25519 \\S+ scinco-limits-[0-9a-f]{12}$`))
      // The job's key does nothing else: no shell, no forwarding.
      const job = join(pc.dirs.home, '.ssh', 'scinco_limits')
      const tried = spawnSync(process.execPath, [FAKE_SSH, '-o', 'BatchMode=yes', '-i', job, 'me@hub.test', 'echo', 'pwned', '>', 'pwned.txt'], { env: { ...process.env, FAKE_HUB: pc.dirs.hub, FAKE_HUB_SH: shell('sh') ?? '' }, input: 'not json', encoding: 'utf8' })
      assert.equal(tried.status, 0)
      assert.ok(!existsSync(join(pc.dirs.hub, 'pwned.txt')), 'the command asked for did not run')
      assert.equal(parseReport(pc.report()!), undefined, 'what it wrote instead shows nothing')
      const forward = spawnSync(process.execPath, [FAKE_SSH, '-o', 'BatchMode=yes', '-i', job, '-R', '127.0.0.1:47999:127.0.0.1:1', 'me@hub.test', 'true'], { env: { ...process.env, FAKE_HUB: pc.dirs.hub }, encoding: 'utf8' })
      assert.notEqual(forward.status, 0)
      // The job keeps sending (every 2 s here).
      for (let i = 0; i < 40 && !parseReport(pc.report() ?? ''); i++) await sleep(250)
      assert.ok(parseReport(pc.report()!), 'sent again by the job')
      assert.equal(pc.jobs(), 1)

      const again = await pc.add(`--port ${pc.port} --ssh-port 2222`)
      assert.equal(again.code, 0, again.out)
      assert.equal(pc.conf().hport, c.hport, 'the same port on the hub')
      assert.equal(Object.keys(pc.hubState().envs).length, 1, 'no second entry')
      assert.equal(pc.pcState().devices.length, 1)
      assert.equal(pc.keys().split('\n').filter((l) => l.startsWith('restrict,command=')).length, 1, 'one line for the job\'s key')
      assert.equal(pc.jobs(), 1, 'one job')
      assert.ok(parseReport(pc.report()!))

      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.deepEqual(pc.hubState().envs, {})
      assert.deepEqual(pc.pcState().devices, [])
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
      assert.match(gone.out, /limits job removed, here and on me@hub\.test/)
      assert.equal(pc.report(), undefined)
      assert.doesNotMatch(pc.keys(), /scinco-limits/)
      assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_limits')))
      await sleep(4000)
      assert.equal(pc.report(), undefined, 'the job has stopped')
      assert.equal(pc.jobs(), 0)
      assert.ok(!existsSync(join(pc.dirs.hub, '.config', 'scinco', `tunnel-${c.hport}.pid`)))
      for (let i = 0; i < 20 && (await through(Number(c.hport))) !== 'closed'; i++) await new Promise((d) => setTimeout(d, 200))
      assert.equal(await through(Number(c.hport)), 'closed')
      if (kind === 'ps1') {
        assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')))
        assert.doesNotMatch(readFileSync(join(pc.dirs.hub, '.ssh', 'authorized_keys'), 'utf8'), /scinco-/)
      }
      assert.notEqual((await pc.remove()).code, 0)
    } finally {
      await pc.remove()
      pc.close()
    }
  })

  test(`add-pc.${kind}: a PC the hub already has: the plain line stops, --limits-only adds only the limits job`, { skip: missing }, async () => {
    const pc = await setup(kind)
    try {
      // Paired by hand: the hub's Orca has it, this PC has no add-pc tunnel.
      writeFileSync(join(pc.dirs.hub, 'state.json'), JSON.stringify({ repos: [], chats: {}, n: 0, req: 0, envs: { 'e-1': { name: '집 PC', code: 'orca://pair?code=127.0.0.1%3A1' } } }))
      const twice = await pc.add(`--port ${pc.port}`)
      assert.equal(twice.code, 1, twice.out)
      assert.match(twice.out, /already has a PC named '[^']+'[^]*--limits-only/)
      assert.deepEqual(Object.keys(pc.hubState().envs), ['e-1'], 'no second entry')

      const unknown = await pc.paste((l) => l.replace("'집 PC'", "'Other PC' --limits-only"))
      assert.equal(unknown.code, 1, unknown.out)
      assert.match(unknown.out, /has no PC named 'Other PC'/)

      const r = await pc.add('--limits-only')
      assert.equal(r.code, 0, r.out)
      assert.match(r.out, /limits: sent to me@hub\.test/)
      assert.ok(parseReport(pc.report()!))
      assert.ok(!existsSync(join(pc.t, 'conf', 'hub-tunnel')), 'no tunnel, no pairing')
      assert.ok(!existsSync(join(pc.t, 'pc.json')) || !pc.pcState().devices?.length, 'no pairing made here')
      assert.ok(!pc.log().some((l) => l.forward), 'no forwarding asked for')
      assert.deepEqual(Object.keys(pc.hubState().envs), ['e-1'])

      const again = await pc.add('--limits-only')
      assert.equal(again.code, 0, again.out)
      assert.equal(pc.keys().split('\n').filter((l) => l.startsWith('restrict,command=')).length, 1)
      assert.equal(pc.jobs(), 1)

      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.doesNotMatch(gone.out, /tunnel removed/)
      assert.equal(pc.report(), undefined)
      assert.doesNotMatch(pc.keys(), /scinco-/, kind === 'ps1' ? 'the sign-in key made for it goes too' : 'its key')
      assert.deepEqual(Object.keys(pc.hubState().envs), ['e-1'], 'the hand-made pairing stays')
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
    } finally {
      await pc.remove()
      pc.close()
    }
  })
}

test('add-pc.sh without Node.js: the PC is added and it says the limits will not show; --limits-only stops', { skip: !shell('sh') || !shell('bash') ? 'no sh and bash' : false }, async () => {
  const pc = await setup('sh', { noNode: true })
  try {
    const r = await pc.add(`--port ${pc.port}`)
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /! no Node\.js here: the glasses will not show the limits of this computer's AI accounts/)
    assert.match(r.out, /is on the hub/)
    assert.ok(!existsSync(join(pc.t, 'conf', 'hub-limits')), 'no job')
    assert.equal(pc.report(), undefined)
    assert.doesNotMatch(pc.keys(), /scinco-limits/)
    const only = await pc.add('--limits-only')
    assert.equal(only.code, 1, only.out)
    assert.match(only.out, /no Node\.js here/)
  } finally {
    await pc.remove()
    pc.close()
  }
})

// ---------- the limits job: the same report and the same PC id from both scripts and the hub ----------

const read = (f: string) => readFileSync(file(`../../scripts/${f}`), 'utf8').replaceAll('\r\n', '\n')

test('both scripts give the job\'s key the same single command', () => {
  const a = /^forced='(.*)'$/m.exec(read('add-pc.sh'))![1]
  const b = /^  \$forced = '(.*)'$/m.exec(read('add-pc.ps1'))![1]
  assert.equal(a, b)
  assert.doesNotMatch(a, /["'`\\]/, 'nothing to escape in authorized_keys')
  assert.match(a, /head -c 4097 > \$d\/PCID\.\$\$ && mv -f \$d\/PCID\.\$\$ \$d\/PCID\.json$/)
})

test('the PC id: add-pc.sh, add-pc.ps1 and the hub agree', { skip: !WIN && 'Windows only (PowerShell 5.1)' }, () => {
  const names = ['집 PC', '  Home   PC ', 'HOME\u00a0pc', 'Cafe\u0301 Desk', 'Café\u3000Desk', 'Ünïcode Box', 'a'.repeat(60)]
  const t = mkdtempSync(join(tmpdir(), 'scinco-id-'))
  try {
    const js = /^PCID_JS='(.*)'$/m.exec(read('add-pc.sh'))![1]
    const ps = /^  function Get-PcId[^]*?\n  \}\n/m.exec(read('add-pc.ps1'))![0]
    writeFileSync(join(t, 'names.json'), JSON.stringify(names))
    writeFileSync(join(t, 'id.ps1'), `$utf8 = New-Object Text.UTF8Encoding($false)\n${ps}\n(ConvertFrom-Json ([IO.File]::ReadAllText($args[0], $utf8))) | ForEach-Object { Get-PcId $_ }\n`)
    const fromPs = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(t, 'id.ps1'), join(t, 'names.json')], { encoding: 'utf8', windowsHide: true })
    assert.equal(fromPs.status, 0, fromPs.stderr)
    const fromSh = names.map((n) => spawnSync(process.execPath, ['-e', `${js}; process.stdout.write(id(process.argv[1]))`, n], { encoding: 'utf8' }).stdout)
    assert.deepEqual(fromSh, names.map(pcId))
    assert.deepEqual(fromPs.stdout.trim().split(/\r?\n/), names.map(pcId))
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('the report: both scripts send the same bytes, numbers only, that the hub reads', { skip: !WIN && 'Windows only (PowerShell 5.1)' }, () => {
  const sh = read('add-pc.sh')
  const js = sh.slice(sh.indexOf(`cat >"$LJS" <<'JS'\n`) + `cat >"$LJS" <<'JS'\n`.length, sh.indexOf('\nJS\n'))
  const ps1 = read('add-pc.ps1')
  const start = '[IO.File]::WriteAllText($limitsJob, @\'\n'
  const job = ps1.slice(ps1.indexOf(start) + start.length, ps1.indexOf("\n'@, $utf8)", ps1.indexOf(start)))
  const t = mkdtempSync(join(tmpdir(), 'scinco-report-'))
  try {
    writeFileSync(join(t, 'read.cjs'), js)
    writeFileSync(join(t, 'job.ps1'), job)
    const now = Date.now()
    const w = (usedPercent: unknown, windowMinutes: unknown = 300, resetsAt: unknown = now + 3600_000) => ({ usedPercent, windowMinutes, resetsAt })
    const cases: Record<string, unknown> = {
      fake: JSON.parse(spawnSync(process.execPath, [FAKE_ORCA, 'account', 'list', '--json'], { encoding: 'utf8', env: { ...process.env, FAKE_ORCA_STATE: join(t, 'none.json') } }).stdout),
      edges: { result: { rateLimits: {
        claude: { updatedAt: now, status: 'error', email: 'x@example.com', session: w(99.6), weekly: w(100, 10080), monthly: w(87.5, 299.5, 0) },
        codex: { updatedAt: now - 1, session: w(-5, 300, 'soon'), weekly: w('12', 10080), monthly: w(1, 600_000) },
        // Not a provider's name. (Two keys apart only in case PowerShell 5.1 refuses: then nothing is sent.)
        Gemini: { updatedAt: now, session: w(1) },
        old: { updatedAt: 1000, session: w(1) },
        none: { updatedAt: now, session: null },
        'acp-x': { updatedAt: now + 0.5, weekly: w(0.4, 10080.4, now + 1.5) },
        ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${i}`, { updatedAt: now, session: w(i) }])),
      } } },
      empty: { ok: true, result: {} },
    }
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(cases)) {
      writeFileSync(join(t, `${k}.json`), JSON.stringify(v))
      const a = spawnSync(process.execPath, [join(t, 'read.cjs')], { input: JSON.stringify(v), encoding: 'utf8' })
      const b = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(t, 'job.ps1'), '-From', join(t, `${k}.json`)], { encoding: 'utf8', windowsHide: true })
      assert.equal(a.status, 0, `${k}: ${a.stderr}`)
      assert.equal(b.status, 0, `${k}: ${b.stderr}`)
      assert.equal(b.stdout.replace(/\r?\n$/, ''), a.stdout.replace(/\n$/, ''), k)
      assert.ok(parseReport(a.stdout), `${k}: ${a.stdout}`)
      assert.doesNotMatch(a.stdout, /@|example|acc-|email/)
      out[k] = a.stdout
    }
    const edges = parseReport(out.edges)!
    assert.deepEqual(edges.get('claude')!.windows.map((x) => [x.kind, x.left, x.minutes, x.resetsAt === null]), [['session', 1, 300, false], ['weekly', 0, 10080, false], ['monthly', 13, 300, true]])
    assert.deepEqual(edges.get('codex')!.windows.map((x) => [x.kind, x.left, x.resetsAt]), [['session', 100, null]], 'a string is not a number; a window too long is left out')
    assert.deepEqual(edges.get('acp-x')!.windows.map((x) => [x.left, x.minutes]), [[100, 10080]])
    assert.ok(!edges.has('Gemini') && !edges.has('old') && !edges.has('none'))
    assert.equal(edges.size, 8, 'at most 8 providers')
    assert.equal(out.empty, '{"v":1,"limits":{}}\n', 'nothing read: an empty report, the hub shows nothing')
    for (const bad of ['', 'not json', '{"ok":false,"error":{"message":"x"}}']) {
      writeFileSync(join(t, 'bad.json'), bad)
      assert.notEqual(spawnSync(process.execPath, [join(t, 'read.cjs')], { input: bad }).status, 0, bad)
      assert.notEqual(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(t, 'job.ps1'), '-From', join(t, 'bad.json')], { windowsHide: true }).status, 0, bad)
    }
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})
