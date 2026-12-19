// The line `scinco add-pc` prints, run as pasted, against a fake ssh, a fake hub and two fake Orcas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer as createWeb } from 'node:http'
import { connect, createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore plain JavaScript
import { SITE, addPcLines, ownAddress } from '../../cli/add-pc.mjs'
import { PcLimits, parseReport } from '../src/pc-limits.ts'
import { pcId } from '../src/pcs.ts'

const WIN = process.platform === 'win32'
const file = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const FAKE_ORCA = file('../../scripts/fake-orca.mjs')
const FAKE_SSH = file('./fixtures/fake-ssh.mjs')
/**
 * The job key's one command on the hub (1.0.8): keeps what came, when anything came, and answers "on"; while the owner
 * has switched that PC's limits off (PCID.off), keeps nothing, marks that it was asked and answers "off".
 */
const FORCED = 'cd && umask 077 && d=.config/scinco/pc-limits && mkdir -p $d && if [ -e $d/PCID.off ]; then touch -c $d/PCID.off; echo off; elif head -c 4097 > $d/PCID.$$; then if [ -s $d/PCID.$$ ]; then mv -f $d/PCID.$$ $d/PCID.json; else rm -f $d/PCID.$$; fi && echo on; else rm -f $d/PCID.$$; false; fi'
/** The same as add-pc 1.0.7 put it on the hub: a PC that has not run add-pc again since still has this line. */
const FORCED_107 = 'cd && umask 077 && d=.config/scinco/pc-limits && mkdir -p $d && head -c 4097 > $d/PCID.$$ && mv -f $d/PCID.$$ $d/PCID.json'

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
  // Windows: PowerShell finds its local app data under USERPROFILE (this home). Without the folder it writes its module
  // cache relative to where it runs, here the repository (bridge/Microsoft/Windows/PowerShell/ModuleAnalysisCache).
  mkdirSync(join(dirs.home, 'AppData', 'Local'), { recursive: true })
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
    // The hub's session in a UTF-8 locale, as on most servers.
    LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8',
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
  /** The limits jobs of this setup that run. */
  const jobs = () => {
    const tag = t.split(/[\\/]/).pop()!
    if (!WIN) return spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes('hub-limits.') && l.includes(tag) && !/\bps\b/.test(l)).length
    const ps = `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(wscript|bash)\\.exe$' -and $_.CommandLine -and $_.CommandLine.Contains('hub-limits.') -and $_.CommandLine.Contains($env:TAG) }).Count`
    return Number(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', env: { ...process.env, TAG: tag }, windowsHide: true }).stdout.trim())
  }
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
    jobs,
    /** How many limits jobs run, once it is `n` (a job just started or ended may take a moment): at most 20 s. */
    waitJobs: async (n: number) => {
      let c = jobs()
      for (const end = Date.now() + 20_000; c !== n && Date.now() < end; c = jobs()) await sleep(300)
      return c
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
      assert.match(limitLines()[0], new RegExp(`\\$d/${pcId('집 PC')}\\.json; else rm -f \\$d/${pcId('집 PC')}\\.\\$\\$; fi && echo on; else rm -f \\$d/${pcId('집 PC')}\\.\\$\\$; false; fi'" ssh-ed25519 \\S+ scinco-limits-[0-9a-f]{12}$`))
      // The line keeps the job's key to its one command and takes forwarding away. What is checked here is the line as
      // fixtures/fake-ssh.mjs reads it (a forced command, `restrict`), not a real sshd.
      const job = join(pc.dirs.home, '.ssh', 'scinco_limits')
      // The job sends every 2 s here and may write its own report right after this one: tried until the file is seen
      // holding what was sent (at most 10 times).
      let wrote = ''
      for (let i = 0; i < 10 && wrote !== 'not json'; i++) {
        const tried = spawnSync(process.execPath, [FAKE_SSH, '-o', 'BatchMode=yes', '-i', job, 'me@hub.test', 'echo', 'pwned', '>', 'pwned.txt'], { env: { ...process.env, FAKE_HUB: pc.dirs.hub, FAKE_HUB_SH: shell('sh') ?? '' }, input: 'not json', encoding: 'utf8' })
        assert.equal(tried.status, 0)
        wrote = pc.report() ?? ''
      }
      assert.ok(!existsSync(join(pc.dirs.hub, 'pwned.txt')), 'the fake ssh ran the line\'s command, not the one asked for')
      assert.equal(wrote, 'not json', 'it wrote what it was sent, to that PC\'s report only')
      assert.equal(parseReport(wrote), undefined, 'which shows nothing')
      const forward = spawnSync(process.execPath, [FAKE_SSH, '-o', 'BatchMode=yes', '-i', job, '-R', '127.0.0.1:47999:127.0.0.1:1', 'me@hub.test', 'true'], { env: { ...process.env, FAKE_HUB: pc.dirs.hub }, encoding: 'utf8' })
      assert.notEqual(forward.status, 0, 'the fake ssh refuses forwarding to a restrict line')
      // The job keeps sending (every 2 s here).
      for (let i = 0; i < 40 && !parseReport(pc.report() ?? ''); i++) await sleep(250)
      assert.ok(parseReport(pc.report()!), 'sent again by the job')
      assert.equal(await pc.waitJobs(1), 1)

      // The owner's own lines, with bytes that are not UTF-8 (the hub's sh in a UTF-8 locale), around ours.
      const hubKeys = join(pc.dirs.hub, '.ssh', 'authorized_keys')
      const latin = (t: string) => Buffer.from(t, 'latin1')
      const head = latin(`${K('main')}Ren\xe9\n# cl\xe9 de secours\n`), tail = latin(`${K('z')}Z\xfc\xe4rich`)
      const mine = readFileSync(hubKeys).toString('latin1')
      const jobLine = mine.split('\n').find((l) => / scinco-limits-[0-9a-f]{12}$/.test(l))!
      writeFileSync(hubKeys, Buffer.concat([head, latin(mine), tail]))
      const again = await pc.add(`--port ${pc.port} --ssh-port 2222`)
      assert.equal(again.code, 0, again.out)
      // Ours out and in again, at the end; every other byte as it was (the last line had no newline: one is added before ours).
      assert.ok(readFileSync(hubKeys).equals(Buffer.concat([head, latin(mine.replace(`${jobLine}\n`, '')), tail, latin(`\n${jobLine}\n`)])), readFileSync(hubKeys).toString('latin1'))
      assert.equal(pc.conf().hport, c.hport, 'the same port on the hub')
      assert.equal(Object.keys(pc.hubState().envs).length, 1, 'no second entry')
      assert.equal(pc.pcState().devices.length, 1)
      assert.equal(pc.keys().split('\n').filter((l) => l.startsWith('restrict,command=')).length, 1, 'one line for the job\'s key')
      assert.equal(await pc.waitJobs(1), 1, 'one job')
      assert.ok(parseReport(pc.report()!))

      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.deepEqual(pc.hubState().envs, {})
      assert.deepEqual(pc.pcState().devices, [])
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
      assert.match(gone.out, /limits job removed, here and on me@hub\.test/)
      assert.equal(pc.report(), undefined)
      // Only our lines went: the owner's bytes are as they were.
      const left = kind === 'ps1' ? mine.split('\n').filter((l) => !/ scinco-[0-9a-f]{12}$/.test(l)).join('\n') : mine
      assert.ok(readFileSync(hubKeys).equals(Buffer.concat([head, latin(left.replace(`${jobLine}\n`, '')), tail, latin('\n')])), readFileSync(hubKeys).toString('latin1'))
      assert.doesNotMatch(pc.keys(), /scinco-limits/)
      assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_limits')))
      await sleep(4000)
      assert.equal(pc.report(), undefined, 'the job has stopped')
      assert.equal(await pc.waitJobs(0), 0)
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

  test(`add-pc.${kind}: --remove when the hub will not change its authorized_keys: the rest goes, the line to delete is said`, { skip: missing }, async () => {
    const pc = await setup(kind)
    const hubKeys = join(pc.dirs.hub, '.ssh', 'authorized_keys')
    const lock = join(pc.dirs.hub, '.ssh', '.scinco-lock')
    try {
      const r = await pc.add(`--port ${pc.port}`)
      assert.equal(r.code, 0, r.out)
      const c = pc.conf()
      // Lines of the owner's with bytes that are not UTF-8 (the hub's sh runs in a UTF-8 locale here).
      const own = Buffer.concat([Buffer.from(`${K('main')}Ren`), Buffer.from([0xe9, 0x0a]), Buffer.from('# cl'), Buffer.from([0xe9, 0x0a])])
      writeFileSync(hubKeys, Buffer.concat([own, readFileSync(hubKeys)]))
      const before = readFileSync(hubKeys)
      const ours = before.toString('latin1').split('\n').filter((l) => / scinco-[0-9a-f]{12}$| scinco-limits-[0-9a-f]{12}$/.test(l))
      assert.equal(ours.length, kind === 'ps1' ? 2 : 1, 'the job key\'s line, and on Windows the sign-in key\'s')
      // A refusal that lasts: the lock's name is taken by something else.
      writeFileSync(lock, '')
      for (let i = 0; i < 20 && !pc.report(); i++) await sleep(250)
      const gone = await pc.remove()
      process.stdout.write(`# ${kind} --remove, refused:\n${gone.out.split(/\r?\n/).map((l) => `#   ${l.slice(0, 160)}`).join('\n')}\n`)
      assert.equal(gone.code, 1, gone.out)
      assert.match(gone.out, /Delete (this line|these lines) from ~\/\.ssh\/authorized_keys on me@hub\.test by hand:/)
      const said = gone.out.split(/\r?\n/)
      for (const l of ours) assert.ok(said.includes(l), `the exact line is said: ${l}\n${gone.out}`)
      assert.doesNotMatch(gone.out, /later/i, 'not "run this again later": it would not work')
      assert.match(gone.out, /tunnel removed/)
      assert.ok(readFileSync(hubKeys).equals(before), 'the hub\'s file is as it was')
      // Everything else is gone.
      assert.deepEqual(pc.hubState().envs, {})
      assert.deepEqual(pc.pcState().devices, [])
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
      assert.equal(pc.report(), undefined, 'the report goes first')
      assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_limits')))
      if (kind === 'ps1') assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')))
      await sleep(3000)
      assert.equal(await pc.waitJobs(0), 0)
      assert.equal(pc.report(), undefined, 'the job has stopped')
      for (let i = 0; i < 20 && (await through(Number(c.hport))) !== 'closed'; i++) await sleep(200)
      assert.equal(await through(Number(c.hport)), 'closed')
    } finally {
      rmSync(lock, { force: true })
      await pc.remove()
      pc.close()
    }
  })

  test(`add-pc.${kind}: --remove while another add-pc holds the hub's authorized_keys: the next --remove finishes it`, { skip: missing }, async () => {
    const pc = await setup(kind)
    const hubKeys = join(pc.dirs.hub, '.ssh', 'authorized_keys')
    const lock = join(pc.dirs.hub, '.ssh', '.scinco-lock')
    const fastSleep = join(pc.dirs.hub, 'bin', 'sleep')
    try {
      const r = await pc.add(`--port ${pc.port}`)
      assert.equal(r.code, 0, r.out)
      const before = readFileSync(hubKeys)
      // Another run holds the lock the whole time (fresh, so not taken over); the hub's wait of a minute, made short.
      mkdirSync(lock)
      writeFileSync(fastSleep, '#!/bin/sh\ncase "$1" in 1) set -- 0.02 ;; esac\nPATH="${PATH#*:}" exec sleep "$@"\n')
      chmodSync(fastSleep, 0o755)
      const busy = await pc.remove()
      rmSync(fastSleep)
      rmSync(lock, { recursive: true })
      assert.equal(busy.code, 1, busy.out)
      assert.match(busy.out, /another add-pc on me@hub\.test was changing ~\/\.ssh\/authorized_keys[^]*Run --remove again in a minute/)
      assert.ok(readFileSync(hubKeys).equals(before), 'the hub\'s file is as it was')
      assert.ok(existsSync(join(pc.dirs.home, '.ssh', 'scinco_limits')), 'the job\'s key stays, for the next --remove')
      assert.equal(await pc.waitJobs(0), 0, 'the job has stopped')
      if (kind === 'ps1') {
        // The sign-in key may be the only way into the hub: nothing else goes yet.
        assert.match(busy.out, /nothing else was removed yet/)
        assert.ok(existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')), 'the sign-in key stays')
        assert.ok(existsSync(join(pc.t, 'conf', 'hub-tunnel')), 'the tunnel stays')
      }
      // A minute later: everything goes.
      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.doesNotMatch(readFileSync(hubKeys, 'utf8'), /scinco-/, 'no line of add-pc\'s left on the hub')
      assert.deepEqual(pc.hubState().envs, {})
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
      assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_limits')))
      if (kind === 'ps1') assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')))
    } finally {
      rmSync(fastSleep, { force: true })
      rmSync(lock, { recursive: true, force: true })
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
      assert.equal(await pc.waitJobs(1), 1)

      // The same PC, now to another hub: the job moves there and the first hub keeps none of it. (On Windows the sign-in
      // key made for --limits-only was deleted half way through this, and the second hub got nothing.)
      const hub2 = `${pc.dirs.hub}-2`
      mkdirSync(join(hub2, 'bin'), { recursive: true })
      writeFileSync(join(hub2, 'bin', 'orca'), readFileSync(join(pc.dirs.hub, 'bin', 'orca')))
      chmodSync(join(hub2, 'bin', 'orca'), 0o755)
      writeFileSync(join(hub2, 'state.json'), readFileSync(join(pc.dirs.hub, 'state.json')))
      if (kind === 'sh') writeFileSync(join(hub2, 'open'), '')
      const keysOf = (hub: string) => (existsSync(join(hub, '.ssh', 'authorized_keys')) ? readFileSync(join(hub, '.ssh', 'authorized_keys'), 'utf8') : '')
      const reportOn2 = () => existsSync(join(hub2, '.config', 'scinco', 'pc-limits', `${pcId('집 PC')}.json`))
      const moved = await pc.paste((l) => {
        const m = l.replace('me@hub.test', 'me@hub2.test')
        return kind === 'sh' ? `${m} --limits-only` : m.replace(/"$/, ' --limits-only"')
      })
      assert.equal(moved.code, 0, moved.out)
      assert.match(moved.out, /limits: sent to me@hub2\.test/)
      assert.ok(reportOn2(), 'the second hub has the report')
      assert.equal(pc.report(), undefined, 'the first hub has it no more')
      assert.doesNotMatch(pc.keys(), /scinco-limits/, 'nor the job\'s line')
      assert.equal(keysOf(hub2).split('\n').filter((l) => l.startsWith('restrict,command=')).length, 1)
      assert.equal(await pc.waitJobs(1), 1)
      if (kind === 'ps1') {
        assert.ok(existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')), 'the sign-in key is still here')
        assert.match(moved.out, /the line of the sign-in key \(scinco-[0-9a-f]{12}\) stays on me@hub\.test/)
      }
      rmSync(join(hub2, '.config', 'scinco', 'pc-limits', `${pcId('집 PC')}.json`))
      for (let i = 0; i < 40 && !reportOn2(); i++) await sleep(250)
      assert.ok(reportOn2(), 'the job sends to the second hub')
      assert.equal(pc.report(), undefined, 'and not to the first')

      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.doesNotMatch(gone.out, /tunnel removed/)
      assert.match(gone.out, /limits job removed, here and on me@hub2\.test/)
      assert.ok(!reportOn2())
      assert.doesNotMatch(keysOf(hub2), /scinco-/, kind === 'ps1' ? 'the sign-in key made for it goes too' : 'its key')
      if (kind === 'ps1') assert.ok(!existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')))
      assert.deepEqual(Object.keys(pc.hubState().envs), ['e-1'], 'the hand-made pairing stays')
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [])
    } finally {
      await pc.remove()
      pc.close()
    }
  })

  test(`add-pc.${kind}: switched off in the app, the job sends nothing and only asks; on again, its limits are back in one round`, { skip: missing }, async () => {
    const pc = await setup(kind)
    // The hub's bridge, reading the same folder the job's key writes to.
    const hub = new PcLimits(join(pc.dirs.hub, '.config', 'scinco', 'pc-limits'), 0)
    const id = pcId('집 PC')
    const offHere = join(pc.t, 'conf', 'hub-limits.off')
    const until = async (what: () => boolean, ms = 20_000) => {
      for (const end = Date.now() + ms; !what() && Date.now() < end; ) await sleep(200)
      return what()
    }
    /** How many times the PC's ssh was used with the job's key. */
    const asked = () => pc.log().filter((l) => l.key && /scinco_limits/.test(l.key)).length
    // Every time this PC's limits are read (`orca account list`), a line here.
    const reads = join(pc.t, 'reads.log')
    const count = () => (existsSync(reads) ? readFileSync(reads, 'utf8').split('\n').length - 1 : 0)
    const sh = join(pc.dirs.bin, 'orca'), cmd = join(pc.dirs.bin, 'orca.cmd')
    writeFileSync(sh, readFileSync(sh, 'utf8').replace('\n', `\n[ "$1" != account ] || echo read >>"${reads.replaceAll('\\', '/')}"\n`))
    // (cmd.exe reads its file in the PC's code page: the path from where it is, as the fake's own line does.)
    writeFileSync(cmd, `@if "%1"=="account" echo read>>"%~dp0..\\reads.log"\r\n${readFileSync(cmd, 'utf8')}`)
    try {
      writeFileSync(join(pc.dirs.hub, 'state.json'), JSON.stringify({ repos: [], chats: {}, n: 0, req: 0, envs: { 'e-1': { name: '집 PC', code: 'orca://pair?code=127.0.0.1%3A1' } } }))
      const r = await pc.add('--limits-only')
      assert.equal(r.code, 0, r.out)
      assert.deepEqual(hub.switches(), [{ id, on: true }])

      // Off on the phone: the report goes, and the job (every 2 s here) is told and stops reading and sending.
      hub.set(id, false)
      assert.ok(await until(() => existsSync(offHere)), 'the job heard it')
      assert.ok(await until(() => hub.switchOf(id).pc === 'stopped'), JSON.stringify(hub.switchOf(id)))
      const n = asked(), m = count()
      await sleep(5000)
      assert.ok(asked() > n, 'it still asks')
      assert.equal(count(), m, 'but reads nothing here, so nothing is sent')
      assert.equal(pc.report(), undefined, 'and the hub keeps nothing')
      assert.equal(hub.read(id), undefined)

      // Running add-pc again keeps the owner's choice and says so.
      const again = await pc.add('--limits-only')
      assert.equal(again.code, 0, again.out)
      assert.match(again.out, /limits: switched off on me@hub\.test \(the app's settings\)/)
      assert.equal(pc.report(), undefined)
      assert.equal(await pc.waitJobs(1), 1)

      // On again: at the job's next round (5 minutes; 2 s here) its limits are back.
      hub.set(id, true)
      const before = count()
      assert.ok(await until(() => !!pc.report()), 'sent again')
      assert.ok(hub.read(id), 'and shown')
      assert.ok(await until(() => count() > before), 'read here again')
      assert.ok(!existsSync(offHere))

      // A PC still on add-pc 1.0.7 (its line from then): it cannot hear the switch and keeps sending. Off still hides
      // it, the hub keeps nothing of it, and says that PC still sends.
      const keysFile = join(pc.dirs.hub, '.ssh', 'authorized_keys')
      const now = readFileSync(keysFile, 'utf8')
      writeFileSync(keysFile, now.replace(FORCED.replaceAll('PCID', id), () => FORCED_107.replaceAll('PCID', id)))
      assert.ok(readFileSync(keysFile, 'utf8').includes(FORCED_107.replaceAll('PCID', id)))
      hub.set(id, false, Date.now() - 20_000)
      assert.ok(await until(() => hub.switchOf(id).pc === 'sends'), JSON.stringify(hub.switchOf(id)))
      assert.equal(hub.read(id), undefined)
      assert.equal(pc.report(), undefined, 'what arrives is not kept')
      assert.ok(!existsSync(offHere), 'that line never answers: the job keeps sending (as 1.0.7 does)')
      // add-pc again: the one line is the new one, the owner's other lines stay, and now the PC stops.
      const fixed = await pc.add('--limits-only')
      assert.equal(fixed.code, 0, fixed.out)
      const lines = pc.keys().split('\n').filter((l) => l.startsWith('restrict,command='))
      assert.equal(lines.length, 1)
      assert.ok(lines[0].includes(FORCED.replaceAll('PCID', id)))
      assert.match(fixed.out, /limits: switched off on me@hub\.test/)
      assert.ok(await until(() => existsSync(offHere)))
      // And the hub says so: the PC asked and was told, after the last report that came anyway (review 29, F1).
      assert.ok(await until(() => hub.switchOf(id).pc === 'stopped'), JSON.stringify(hub.switchOf(id)))

      // --remove takes the switch away too: a PC added again starts with its limits on.
      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.deepEqual(hub.switches(), [])
      assert.ok(!existsSync(join(pc.dirs.hub, '.config', 'scinco', 'pc-limits', `${id}.off`)))
      assert.deepEqual(readdirSync(join(pc.t, 'conf')), [], 'nothing of the job here either')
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

test('a pid file from before a restart: the process that has that number now is left alone', { skip: !shell('bash') && 'no bash' }, async () => {
  const sh = read('add-pc.sh')
  const fn = sh.slice(sh.indexOf('kill_pidfile() {'), sh.indexOf('\n}\n', sh.indexOf('kill_pidfile() {')) + 3)
  const t = mkdtempSync(join(tmpdir(), 'scinco-pid-'))
  try {
    writeFileSync(join(t, 'lib.sh'), fn)
    writeFileSync(join(t, 'hub-limits.sh'), 'sleep 30\n')
    // Two processes that run on: one is the job (its script in its command line), the other just has its number.
    const start = (what: string) => spawnSync(shell('bash')!, ['-c', `cd "$0" && { nohup ${what} </dev/null >/dev/null 2>&1 & echo $!; }`, t.replaceAll('\\', '/')], { encoding: 'utf8' }).stdout.trim()
    const job = start('bash hub-limits.sh'), other = start('sleep 30')
    const alive = (p: string) => spawnSync(shell('bash')!, ['-c', `kill -0 ${p}`]).status === 0
    assert.ok(alive(job) && alive(other))
    const stop = (pid: string, ...patterns: string[]) => {
      writeFileSync(join(t, 'x.pid'), `${pid}\n`)
      const r = spawnSync(shell('bash')!, ['-c', '. "$0"; kill_pidfile "$@"', join(t, 'lib.sh').replaceAll('\\', '/'), join(t, 'x.pid').replaceAll('\\', '/'), ...patterns], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      assert.ok(!existsSync(join(t, 'x.pid')), 'the pid file goes either way')
    }
    stop(other, 'hub-limits.sh', '127.0.0.1:47001:127.0.0.1:')
    await sleep(300)
    assert.ok(alive(other), 'not the job: left running')
    stop(job, '127.0.0.1:47001:127.0.0.1:', 'hub-limits.sh')
    for (let i = 0; i < 20 && alive(job); i++) await sleep(100)
    assert.ok(!alive(job), 'the job: ended')
    for (const bad of ['', 'abc', '1 2']) stop(bad, 'x')
    spawnSync(shell('bash')!, ['-c', `kill ${other}`])
  } finally {
    rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

// ---------- the limits job: the same report and the same PC id from both scripts and the hub ----------

const read = (f: string) => readFileSync(file(`../../scripts/${f}`), 'utf8').replaceAll('\r\n', '\n')

test('both scripts give the job\'s key the same single command', () => {
  const a = /^forced='(.*)'$/m.exec(read('add-pc.sh'))![1]
  const b = /^  \$forced = '(.*)'$/m.exec(read('add-pc.ps1'))![1]
  assert.equal(a, b)
  assert.doesNotMatch(a, /["'`\\]/, 'nothing to escape in authorized_keys')
  assert.equal(a, FORCED)
  // Run by sh whatever the login shell of the hub is (fish or csh would not take `$$` or `&&` the same way).
  assert.match(read('add-pc.sh'), /^limits_line\(\) \{ printf '%s' "restrict,command=\\"exec sh -c '\$\{forced\/\/PCID\/\$1\}'\\" \$2"; \}$/m)
  assert.match(read('add-pc.ps1'), /^  function Get-LimitsLine\(\[string\]\$Id, \[string\]\$Public\) \{ 'restrict,command="exec sh -c ''' \+ \$forced\.Replace\('PCID', \$Id\) \+ '''" ' \+ \$Public \}$/m)
})

/** PowerShell, where there is one: 5.1 on Windows, pwsh (7) elsewhere. add-pc.ps1 runs on 5.1 only. */
const POWERSHELL = WIN ? 'powershell.exe' : spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0 ? 'pwsh' : null
const runPs = (script: string, ...args: string[]) => spawnSync(POWERSHELL!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { encoding: 'utf8', windowsHide: true })

test('the PC id: add-pc.sh, add-pc.ps1 and the hub agree, or add-pc.ps1 refuses the name', () => {
  // Names PowerShell must take: the scripts people name their PCs in.
  const common = ['집 PC', '  Home   PC ', 'HOME\u00a0pc', 'Cafe\u0301 Desk', 'Café\u3000Desk', 'Ünïcode Box', 'a'.repeat(60), 'Œuvre ÿ Ÿ ı ſ',
    'Москва ПК', 'Ελλάδα', '東京 PC', '北京办公室', 'とうきょう', 'مكتب', 'משרד', 'สำนักงาน', 'कार्यालय', '🍎 Mac', '𠀀 desk', 'x\u2003y\u2028z\ufeff']
  // Names whose letters .NET and JavaScript may lower differently: the same id, or refused.
  const hard = ['İstanbul PC', 'ΣΣ', 'Straẞe', 'ΌΣΟΣ', 'Ἀθῆναι', 'Ǆ desk', 'ǅ', 'K\u212a', 'µ', 'Հայաստան', 'ᏣᎳᎩ', 'ꭰ', 'ᲒᲔᲝ', 'ⴂ',
    '𐐔𐐯', 'Ⓐ box', 'ＡＢＣ ｄｅｆ', 'Ⅻ PC', 'ⅻ', 'ǰ', 'ﬀ', 'ŉ', 'Ꞵ', 'ꙋ', 'Ⱥ', 'ɐ', 'ᾈ', 'ᵹ', '\u0378', '\ud801\udc00 X', 'e\u0301\u0302 mark']
  const names = [...common, ...hard]
  // add-pc.sh works the id out with Node.js, as the hub does: the same id for every name, on every system.
  const js = /^PCID_JS='(.*)'$/m.exec(read('add-pc.sh'))![1]
  const fromSh = names.map((n) => spawnSync(process.execPath, ['-e', `${js}; process.stdout.write(id(process.argv[1]))`, n], { encoding: 'utf8' }).stdout)
  assert.deepEqual(fromSh, names.map(pcId))
  if (!POWERSHELL) return
  const t = mkdtempSync(join(tmpdir(), 'scinco-id-'))
  try {
    const ps = /^  function Get-PcId[^]*?\n  \}\n/m.exec(read('add-pc.ps1'))![0]
    writeFileSync(join(t, 'names.json'), JSON.stringify(names))
    writeFileSync(join(t, 'id.ps1'), `$utf8 = New-Object Text.UTF8Encoding($false)\n${ps}\n(ConvertFrom-Json ([IO.File]::ReadAllText($args[0], $utf8))) | ForEach-Object { '<' + (Get-PcId $_) + '>' }\n`)
    const r = runPs(join(t, 'id.ps1'), join(t, 'names.json'))
    assert.equal(r.status, 0, r.stderr)
    const fromPs = r.stdout.trim().split(/\r?\n/).map((l) => l.slice(1, -1))
    assert.equal(fromPs.length, names.length)
    names.forEach((n, i) => assert.ok(fromPs[i] === pcId(n) || fromPs[i] === '', `${JSON.stringify(n)}: ${fromPs[i]} on Windows, ${pcId(n)} on the hub`))
    assert.deepEqual(fromPs.slice(0, common.length), common.map(pcId), 'every common name is taken')
    for (const n of ['İstanbul PC', 'ΣΣ', 'Straẞe']) assert.equal(fromPs[names.indexOf(n)], '', `${n}: refused, with a line that says why`)
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

test('the report: both scripts send the same bytes, numbers only, that the hub reads', () => {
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
      assert.equal(a.status, 0, `${k}: ${a.stderr}`)
      // When it was sent, by this PC's clock (the hub goes by when it got it): the one field the two may tell apart.
      const sent = /^\{"v":1,"sent":(\d+),/.exec(a.stdout)
      assert.ok(sent && Math.abs(Number(sent[1]) - Date.now()) < 60_000, a.stdout)
      if (POWERSHELL) {
        const b = runPs(join(t, 'job.ps1'), '-From', join(t, `${k}.json`))
        assert.equal(b.status, 0, `${k}: ${b.stderr}`)
        const same = (x: string) => x.replace(/\r?\n$/, '').replace(/"sent":\d+/, '"sent":0')
        assert.equal(same(b.stdout), same(a.stdout), k)
      }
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
    assert.match(out.empty, /^\{"v":1,"sent":\d+,"limits":\{\}\}\n$/, 'nothing read: an empty report, the hub shows nothing')
    for (const bad of ['', 'not json', '{"ok":false,"error":{"message":"x"}}']) {
      writeFileSync(join(t, 'bad.json'), bad)
      assert.notEqual(spawnSync(process.execPath, [join(t, 'read.cjs')], { input: bad }).status, 0, bad)
      if (POWERSHELL) assert.notEqual(runPs(join(t, 'job.ps1'), '-From', join(t, 'bad.json')).status, 0, bad)
    }
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})

// ---------- the hub's ~/.ssh/authorized_keys: add-pc takes out only its own lines ----------

/** The hub script both add-pc scripts send to change authorized_keys (keys_script in add-pc.sh), run in a fake home. */
function keysHub() {
  const t = mkdtempSync(join(tmpdir(), 'scinco-keys-'))
  const sh = read('add-pc.sh')
  const lib = join(t, 'keys.sh')
  writeFileSync(lib, sh.slice(sh.indexOf("NL='\n'\nKEYS_SH="), sh.indexOf('\n}\n', sh.indexOf('keys_script() {')) + 3))
  const home = join(t, 'home')
  mkdirSync(join(home, '.ssh'), { recursive: true })
  const f = join(home, '.ssh', 'authorized_keys')
  const fake = join(t, 'fake')
  mkdirSync(fake)
  const slash = (s: string) => s.replaceAll('\\', '/')
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
    const e: NodeJS.ProcessEnv = { ...process.env, HOME: slash(home), ...extra }
    for (const k of Object.keys(e)) if (/^path$/i.test(k)) delete e[k]
    e.PATH = [fake, join(shell('sh')!, '..'), process.env.PATH].join(delimiter)
    return e
  }
  /** The script for: lines ending with m1 or m2 out, `line` in. */
  const script = (m1: string, m2: string, line = '') => spawnSync(shell('bash')!, ['-c', '. "$0"; keys_script "$@"', slash(lib), m1, m2, line], { encoding: 'utf8' }).stdout
  const run = (m1: string, m2: string, line = '', extra?: NodeJS.ProcessEnv) => spawnSync(shell('sh')!, ['-s'], { input: script(m1, m2, line), cwd: home, env: env(extra), encoding: 'utf8' })
  const runAsync = (m1: string, m2: string, line = '') => new Promise<number | null>((done) => {
    const p = spawn(shell('sh')!, ['-s'], { cwd: home, env: env(), stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    p.on('exit', done)
    p.stdin.end(script(m1, m2, line))
  })
  /** A tool of the hub that fails (or does what `body` says), first on its PATH. */
  const breakTool = (name: string, body = 'exit 1') => {
    writeFileSync(join(fake, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(fake, name), 0o755)
  }
  return {
    t, f, script, run, runAsync, breakTool,
    put: (s: string) => writeFileSync(f, s),
    get: () => (existsSync(f) ? readFileSync(f, 'utf8') : undefined),
    raw: () => readFileSync(f),
    ssh: join(home, '.ssh'),
    left: () => readdirSync(join(home, '.ssh')).filter((n) => n !== 'authorized_keys'),
    close: () => rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }),
  }
}
const noSh = !shell('sh') || !shell('bash') ? 'no sh and bash' : false
const K = (n: string) => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${n} `
const OWN = `${K('own')}owner@laptop`, BACKUP = `${K('backup')}backup-key`
const OURS = `restrict,command="exec sh -c 'true'" ${K('job')}scinco-limits-0123456789ab`
const NEW = `restrict,command="exec sh -c 'true'" ${K('job2')}scinco-limits-ba9876543210`

test('both scripts send the hub the same authorized_keys script', { skip: noSh }, () => {
  const ps1 = read('add-pc.ps1')
  const ps = /^  \$keysSh = @'\n[^]*?\n'@\n  function Get-KeysScript[^]*?\n  \}\n/m.exec(ps1)![0]
  const hub = keysHub()
  try {
    const cases: Array<[string, string, string]> = [['scinco-limits-0123456789ab', 'scinco-limits-ba9876543210', NEW], ['scinco-0123456789ab', 'scinco-0123456789ab', ''], ['scinco-0123456789ab', 'x$(touch y)', '']]
    if (POWERSHELL) {
      writeFileSync(join(hub.t, 'k.ps1'), `${ps}\n$a = $args; [Console]::Out.Write((Get-KeysScript $a[0] $a[1] $a[2]))\n`)
      for (const c of cases) {
        // An empty argument does not reach a script through -File in 5.1: none is the same as empty.
        const r = runPs(join(hub.t, 'k.ps1'), ...c.filter(Boolean))
        assert.equal(r.status, 0, r.stderr)
        assert.equal(r.stdout, hub.script(...c), c.join(' '))
      }
    }
    assert.match(hub.script(...cases[0]), /^M1=scinco-limits-0123456789ab\nM2=scinco-limits-ba9876543210\nLINE=\$\(cat <<'SCINCO_LINE'\nrestrict,command="exec sh -c 'true'" ssh-ed25519 \S+ scinco-limits-ba9876543210\nSCINCO_LINE\n\)\ncd \|\| exit 4\n/)
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: our lines out, ours in, every other line kept', { skip: noSh }, () => {
  const hub = keysHub()
  const m1 = 'scinco-limits-0123456789ab', m2 = 'scinco-limits-ba9876543210'
  try {
    const ok = (r: ReturnType<typeof hub.run>) => assert.equal(r.status, 0, r.stderr)
    // Others before and after ours: ours replaced, at the end.
    hub.put(`${OWN}\n${OURS}\n# a comment\n\n${BACKUP}\n`)
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${OWN}\n# a comment\n\n${BACKUP}\n${NEW}\n`)
    // Again: still one.
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${OWN}\n# a comment\n\n${BACKUP}\n${NEW}\n`)
    // No newline at the end, nothing of ours: added on a line of its own.
    hub.put(`${OWN}\n${BACKUP}`)
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${OWN}\n${BACKUP}\n${NEW}\n`)
    // No newline at the end, ours last.
    hub.put(`${OWN}\n${OURS}`)
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${OWN}\n${NEW}\n`)
    // A line that only has our mark inside it, or one like ours with more after it, is not ours.
    const near = `${K('x')}${m1} more`, inside = `${K('y')}a-${m1}`
    hub.put(`${near}\n${inside}\n${OURS}\n`)
    ok(hub.run(m1, m2))
    assert.equal(hub.get(), `${near}\n${inside}\n`)
    // No file: made, with our line only (and no one else can read it).
    rmSync(hub.f)
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${NEW}\n`)
    if (!WIN) assert.equal(statSync(hub.f).mode & 0o777, 0o600)
    // A file with only our line: removing it leaves an empty file.
    ok(hub.run(m1, m2))
    assert.equal(hub.get(), '')
    // Removing when nothing is ours, or there is no file: nothing changes.
    hub.put(`${OWN}\n`)
    ok(hub.run(m1, m2))
    assert.equal(hub.get(), `${OWN}\n`)
    rmSync(hub.f)
    ok(hub.run(m1, m2))
    assert.equal(hub.get(), undefined)
    // Its mode stays as it was.
    if (!WIN) {
      hub.put(`${OWN}\n${OURS}\n`)
      chmodSync(hub.f, 0o640)
      ok(hub.run(m1, m2, NEW))
      assert.equal(statSync(hub.f).mode & 0o777, 0o640)
    }
    // Someone appends a key just before the new file takes the old one's place: it is added back after.
    const late = `${K('late')}late@desk`
    hub.put(`${OWN}\n${OURS}\n`)
    hub.breakTool('mv', `printf '%s\\n' '${late}' >>.ssh/authorized_keys; PATH="\${PATH#*:}" exec mv "$@"`)
    ok(hub.run(m1, m2, NEW))
    rmSync(join(hub.t, 'fake', 'mv'))
    assert.equal(hub.get(), `${OWN}\n${NEW}\n${late}\n`)
    // Someone rewrites the file meanwhile (not only appends): worked out again from what they wrote.
    hub.put(`${OWN}\n${OURS}\n${BACKUP}\n`)
    hub.breakTool('ln', `printf '%s\\n' '${BACKUP}' >.ssh/authorized_keys; PATH="\${PATH#*:}" exec ln "$@"`)
    ok(hub.run(m1, m2, NEW))
    rmSync(join(hub.t, 'fake', 'ln'))
    assert.equal(hub.get(), `${BACKUP}\n${NEW}\n`)
    // A lock left by a run that died over 2 minutes ago is taken over.
    mkdirSync(join(hub.f, '..', '.scinco-lock'))
    utimesSync(join(hub.f, '..', '.scinco-lock'), new Date(Date.now() - 5 * 60_000), new Date(Date.now() - 5 * 60_000))
    hub.put(`${OWN}\n${OURS}\n`)
    ok(hub.run(m1, m2, NEW))
    assert.equal(hub.get(), `${OWN}\n${NEW}\n`)
    assert.deepEqual(hub.left(), [], 'no lock and no copy left behind')
    // Marks that are not add-pc's are refused before anything is read.
    hub.put(`${OWN}\n`)
    for (const [a, b, l] of [['', m2], ['scinco-', m2], ['owner@laptop', m2], [m1, 'x$(touch y)'], [m1, m2, `${NEW}\nSCINCO_LINE\ntouch y`]]) {
      const r = hub.run(a, b, l)
      assert.equal(r.status, 4, `${a} ${b}`)
      assert.match(r.stderr, /scinco: /)
    }
    assert.equal(hub.get(), `${OWN}\n`)
    assert.ok(!existsSync(join(hub.f, '..', '..', 'y')), 'nothing ran')
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: when a step fails, the file is left as it was and add-pc is told', { skip: noSh }, () => {
  const hub = keysHub()
  const m1 = 'scinco-limits-0123456789ab', m2 = 'scinco-limits-ba9876543210'
  const before = `${OWN}\n${OURS}\n${BACKUP}`
  try {
    // The copy cannot be made or written (a full disk, no room in ~/.ssh), the filter stops short, the rename fails.
    const broken: Array<[string, string]> = [
      ['cp', 'exit 1'],
      // grep cannot write the copy (exit 2), or stops short and says nothing.
      ['grep', `case "$*" in *-v*) case "$*" in *-c*) ;; *) echo '${OWN}'; exit 2 ;; esac ;; esac; PATH="\${PATH#*:}" exec grep "$@"`],
      ['grep', `case "$*" in *-v*) case "$*" in *-c*) ;; *) echo '${OWN}'; exit 0 ;; esac ;; esac; PATH="\${PATH#*:}" exec grep "$@"`],
      ['mv', 'exit 1'],
      // The file keeps changing under it.
      ['cksum', 'echo $$'],
    ]
    for (const [tool, body] of broken) {
      hub.put(before)
      hub.breakTool(tool, body)
      const r = hub.run(m1, m2, NEW)
      rmSync(join(hub.t, 'fake', tool))
      assert.equal(r.status, 4, `${tool}: ${body}: ${r.stderr}`)
      assert.match(r.stderr, /scinco: could not change ~\/\.ssh\/authorized_keys safely: it was left as it was/)
      assert.equal(hub.get(), before, `${tool}: ${body}`)
      assert.deepEqual(hub.left(), [], `${tool}: nothing left behind`)
    }
    // Appending fails (a file it cannot write to stands in for a full disk): said, not hidden.
    hub.put(`${OWN}\n`)
    if (!WIN && process.getuid?.() !== 0) {
      chmodSync(hub.f, 0o400)
      const r = hub.run(m1, m2, NEW)
      assert.equal(r.status, 4, r.stderr)
      assert.match(r.stderr, /could not add to ~\/\.ssh\/authorized_keys/)
      chmodSync(hub.f, 0o600)
      assert.equal(hub.get(), `${OWN}\n`)
      // A link, or a file of someone else's: left alone.
      writeFileSync(join(hub.t, 'elsewhere'), `${OWN}\n${OURS}\n`)
      rmSync(hub.f)
      symlinkSync(join(hub.t, 'elsewhere'), hub.f)
      assert.equal(hub.run(m1, m2, NEW).status, 4)
      assert.equal(readFileSync(join(hub.t, 'elsewhere'), 'utf8'), `${OWN}\n${OURS}\n`)
    }
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: every byte of the lines not ours comes out as it went in, whatever the locale', { skip: noSh }, () => {
  const hub = keysHub()
  const m1 = 'scinco-limits-0123456789ab', m2 = 'scinco-limits-ba9876543210'
  // The hub's session in a UTF-8 locale, as on most Linux servers (GNU grep 3.4 and older took a line with a byte that
  // is not UTF-8 for "binary" there, and printed "Binary file … matches" in its place).
  const utf8 = { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' }
  const b = (...parts: Array<string | Buffer>) => Buffer.concat(parts.map((x) => (typeof x === 'string' ? Buffer.from(x, 'latin1') : x)))
  const latin = b(`${K('main')}Ren`, Buffer.from([0xe9]), '\n')
  const comment = b('# cl', Buffer.from([0xe9]), ' de secours\n')
  const others: Record<string, Buffer> = {
    'one Latin-1 byte in a key\'s comment': latin,
    'one in a # line': comment,
    'several': b(latin, `${BACKUP}\n`, comment, `${K('z')}Z`, Buffer.from([0xfc, 0xe4]), 'rich\n'),
    'a NUL byte': b(`${K('nul')}a`, Buffer.from([0]), 'b\n'),
    'CRLF lines': b(`${OWN}\r\n# windows\r\n`),
    'a very long line': b(`${K('long')}${'x'.repeat(200_000)}\n`),
    'invalid UTF-8 of every kind': b(Buffer.from([0x80, 0xbf, 0xc0, 0xc1, 0xf5, 0xff, 0xed, 0xa0, 0x80, 0x0a])),
  }
  const ours = b(`${OURS}\n`), next = b(`${NEW}\n`)
  try {
    for (const [what, other] of Object.entries(others)) {
      for (const [where, before] of [['before ours', b(other, ours)], ['around ours', b(other, ours, other)]] as const) {
        const ok = (r: ReturnType<typeof hub.run>, want: Buffer, how: string) => {
          // Byte for byte as it should be; or, where a tool cannot be trusted with it, refused and left exactly as it was.
          const got = hub.raw()
          assert.ok((r.status === 0 && got.equals(want)) || (r.status === 4 && got.equals(before)), `${what}, ${where}, ${how}: exit ${r.status} ${r.stderr}\n${JSON.stringify(got.toString('latin1').slice(0, 300))}`)
          // GNU grep takes all of it. (Git's grep on Windows drops the CR of CRLF lines: the bytes do not add up, refused.)
          if (process.platform === 'linux' || (WIN && !what.startsWith('CRLF'))) assert.equal(r.status, 0, `${what}, ${where}, ${how}: GNU grep takes it`)
        }
        // A re-run: ours replaced. --remove: ours out.
        writeFileSync(hub.f, before)
        ok(hub.run(m1, m2, NEW, utf8), b(before.toString('latin1').replace(ours.toString('latin1'), ''), next), 're-run')
        writeFileSync(hub.f, before)
        ok(hub.run(m1, m2, '', utf8), b(before.toString('latin1').replace(ours.toString('latin1'), '')), '--remove')
      }
    }
    // The last line has no newline and is not ours: it keeps having none after --remove; a line added goes on its own.
    const tail = b(latin.subarray(0, latin.length - 1))
    writeFileSync(hub.f, b(ours, tail))
    assert.equal(hub.run(m1, m2, '', utf8).status, 0)
    assert.ok(hub.raw().equals(tail), JSON.stringify(hub.raw().toString('latin1')))
    writeFileSync(hub.f, b(ours, tail))
    assert.equal(hub.run(m1, m2, NEW, utf8).status, 0)
    assert.ok(hub.raw().equals(b(tail, '\n', next)))
    // Ours with CRLF (a file someone converted): still ours, taken out (Git's grep on Windows: refused, unchanged).
    const crlf = b(latin, `${OURS}\r\n`, comment)
    writeFileSync(hub.f, crlf)
    const r = hub.run(m1, m2, '', utf8)
    assert.ok((r.status === 0 && hub.raw().equals(b(latin, comment))) || (WIN && r.status === 4 && hub.raw().equals(crlf)), r.stderr)
    // A file that ends in a NUL byte, nothing of ours: our line goes on a line of its own.
    writeFileSync(hub.f, b(`${OWN}`, Buffer.from([0])))
    assert.equal(hub.run(m1, m2, NEW, utf8).status, 0)
    assert.ok(hub.raw().equals(b(`${OWN}`, Buffer.from([0]), '\n', next)))
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: what is refused stays refused, and says why', { skip: noSh }, () => {
  const hub = keysHub()
  const m1 = 'scinco-limits-0123456789ab', m2 = 'scinco-limits-ba9876543210'
  try {
    // A grep that does not know -a (BusyBox may not): nothing is read, nothing changed.
    hub.put(`${OWN}\n${OURS}\n`)
    hub.breakTool('grep', `case " $* " in *" -a "*) echo "grep: invalid option -- 'a'" >&2; exit 2 ;; esac; PATH="\${PATH#*:}" exec grep "$@"`)
    let r = hub.run(m1, m2, NEW)
    rmSync(join(hub.t, 'fake', 'grep'))
    assert.equal(r.status, 4, r.stderr)
    assert.match(r.stderr, /grep here has no -a/)
    assert.equal(hub.get(), `${OWN}\n${OURS}\n`)
    // A grep that takes -a but ignores it and the locale (prints "Binary file … matches" in place of a line, as GNU grep
    // 3.4 and older in a UTF-8 locale): the bytes do not add up, refused, unchanged.
    const before = Buffer.concat([Buffer.from(`${K('main')}Ren`), Buffer.from([0xe9, 0x0a]), Buffer.from(`${OURS}\n`)])
    writeFileSync(hub.f, before)
    hub.breakTool('grep', `for a; do shift; [ "$a" = -a ] || set -- "$@" "$a"; done; LC_ALL=C.UTF-8 PATH="\${PATH#*:}" exec grep "$@"`)
    r = hub.run(m1, m2, NEW)
    rmSync(join(hub.t, 'fake', 'grep'))
    assert.ok(hub.raw().equals(before) || r.status === 0, 'unchanged when refused')
    if (WIN) assert.equal(r.status, 4, `Git's grep 3.0 prints "Binary file … matches" here: ${r.stderr}`)
    // The lock's name taken by something else: refused at once, not after a minute.
    hub.put(`${OWN}\n${OURS}\n`)
    writeFileSync(join(hub.ssh, '.scinco-lock'), '')
    const t0 = Date.now()
    r = hub.run(m1, m2, NEW)
    assert.equal(r.status, 4, r.stderr)
    assert.match(r.stderr, /\.scinco-lock is not add-pc's lock/)
    assert.ok(Date.now() - t0 < 20_000, 'at once')
    rmSync(join(hub.ssh, '.scinco-lock'))
    assert.equal(hub.get(), `${OWN}\n${OURS}\n`)
    if (!WIN) {
      // A link: refused on the first run too (nothing of ours there yet), so later runs and --remove agree with it.
      const real = join(hub.t, 'dotfiles-keys')
      writeFileSync(real, `${OWN}\n`)
      rmSync(hub.f)
      symlinkSync(real, hub.f)
      r = hub.run(m1, m2, NEW)
      assert.equal(r.status, 4, r.stderr)
      assert.match(r.stderr, /is a link or not yours/)
      assert.equal(readFileSync(real, 'utf8'), `${OWN}\n`)
      // Nothing of ours in it and nothing to add (--remove): nothing to do, not an error.
      assert.equal(hub.run(m1, m2).status, 0)
      rmSync(hub.f)
      // ~/.ssh that cannot be written: said, at once (not "another add-pc").
      if (process.getuid?.() !== 0) {
        hub.put(`${OWN}\n${OURS}\n`)
        chmodSync(hub.ssh, 0o500)
        try {
          r = hub.run(m1, m2, NEW)
        } finally {
          chmodSync(hub.ssh, 0o700)
        }
        assert.equal(r.status, 4, r.stderr)
        assert.match(r.stderr, /~\/\.ssh cannot be written here/)
        assert.equal(hub.get(), `${OWN}\n${OURS}\n`)
      }
    }
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: what a killed run left is cleared later, and nothing else', { skip: noSh }, () => {
  const hub = keysHub()
  const m1 = 'scinco-limits-0123456789ab', m2 = 'scinco-limits-ba9876543210'
  try {
    // A process number that is gone, and one that runs (as the hub's sh sees them).
    const gone = spawnSync(shell('sh')!, ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim()
    const live = spawnSync(shell('bash')!, ['-c', '{ nohup sleep 30 </dev/null >/dev/null 2>&1 & echo $!; }'], { encoding: 'utf8' }).stdout.trim()
    const old = new Date(Date.now() - 10 * 60_000)
    const at = (n: string) => join(hub.ssh, n)
    const make = (n: string, aged = true) => {
      writeFileSync(at(n), 'old key list\n')
      if (aged) utimesSync(at(n), old, old)
    }
    hub.put(`${OWN}\n${OURS}\n`)
    // Left by a killed run: the copy, the snapshot, the cut, and a hard link to an old key list.
    make(`.scinco-new.${gone}`); make(`.scinco-was.${gone}`); make(`.scinco-cut.${gone}`)
    linkSync(hub.f, at(`.scinco-old.${gone}`))
    utimesSync(hub.f, old, old)
    // Not provably a dead run's, old: kept.
    make(`.scinco-new.${live}`)
    make('.scinco-new.12x'); make('.scinco-newer.1'); make('.scinco-new.'); make('scinco-new.1')
    make(`.scinco-was.${Number(gone) + 1}`, false) // too new
    mkdirSync(at(`.scinco-cut.${Number(gone) + 2}`))
    const r = hub.run(m1, m2, NEW)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(hub.get(), `${OWN}\n${NEW}\n`)
    assert.deepEqual(hub.left().sort(), [`.scinco-cut.${Number(gone) + 2}`, `.scinco-new.${live}`, '.scinco-new.', '.scinco-new.12x', '.scinco-newer.1', `.scinco-was.${Number(gone) + 1}`, 'scinco-new.1'].sort())
    spawnSync(shell('bash')!, ['-c', `kill ${live}`])
  } finally {
    hub.close()
  }
})

test('the hub\'s authorized_keys: many add-pc at once, and someone appending meanwhile, lose no line', { skip: noSh, timeout: 600_000 }, async () => {
  // SCINCO_KEYS_ROUNDS=… for a longer run.
  const rounds = Number(process.env.SCINCO_KEYS_ROUNDS) || 4, runs = 6
  const hub = keysHub()
  const others = [OWN, BACKUP, `${K('ci')}ci@build`]
  const mark = (i: number) => `scinco-limits-${String(i).padStart(12, '0')}`
  const line = (i: number, r: number) => `restrict,command="exec sh -c 'true'" ${K(`r${r}`)}${mark(i)}`
  let lost = 0, extra = 0, failed = 0, appended = 0
  try {
    hub.put(others.join('\n') + '\n')
    for (let r = 0; r < rounds; r++) {
      // Every PC's line in (or replaced), while another program appends keys the way ssh-copy-id does.
      const mine = Array.from({ length: runs }, (_, i) => i)
      let appending = true
      const appender = (async () => {
        for (let k = 0; appending; k++) {
          // Windows refuses the open while the file is being renamed: that key was not written, the next one is tried.
          try { appendFileSync(hub.f, `${K(`copy${r}x${k}`)}copied-${r}-${k}\n`) } catch (e: any) { if (e.code === 'EBUSY' || e.code === 'EPERM') continue; throw e }
          others.push(`${K(`copy${r}x${k}`)}copied-${r}-${k}`)
          appended++
          await sleep(15)
        }
      })()
      const codes = await Promise.all(mine.map((i) => hub.runAsync(mark(i), mark(i), line(i, r))))
      appending = false
      await appender
      failed += codes.filter((c) => c !== 0).length
      let now = hub.get()!.split('\n')
      lost += others.filter((o) => !now.includes(o)).length
      extra += mine.filter((i) => now.filter((l) => l.endsWith(` ${mark(i)}`)).length !== 1).length
      // Then half of them out again.
      const out = mine.filter((i) => i % 2 === r % 2)
      const codes2 = await Promise.all(out.map((i) => hub.runAsync(mark(i), mark(i))))
      failed += codes2.filter((c) => c !== 0).length
      now = hub.get()!.split('\n')
      lost += others.filter((o) => !now.includes(o)).length
      extra += out.filter((i) => now.some((l) => l.endsWith(` ${mark(i)}`))).length
    }
    process.stdout.write(`# authorized_keys: ${rounds} rounds of ${runs} add-pc at once (+${runs / 2} removals), ${appended} keys appended meanwhile: ${lost} lines lost, ${extra} wrong, ${failed} runs failed\n`)
    assert.deepEqual({ lost, extra, failed }, { lost: 0, extra: 0, failed: 0 })
    assert.deepEqual(hub.left(), [])
  } finally {
    hub.close()
  }
})

test('the job key\'s command on the hub: on, it keeps what came; off, it keeps nothing and answers "off"; a 1.0.7 line is dropped by the hub', { skip: noSh }, () => {
  const t = mkdtempSync(join(tmpdir(), 'scinco-forced 한-'))
  const id = 'pc-1a2b3c4d'
  const dir = join(t, '.config', 'scinco', 'pc-limits')
  const run = (cmd: string, input: string) => spawnSync(shell('sh')!, ['-c', `exec sh -c '${cmd.replaceAll('PCID', id)}'`], { cwd: t, input, encoding: 'utf8', env: { ...process.env, HOME: t.replaceAll('\\', '/') }, windowsHide: true })
  const report = () => (existsSync(join(dir, `${id}.json`)) ? readFileSync(join(dir, `${id}.json`), 'utf8') : undefined)
  const hub = new PcLimits(dir, 0)
  try {
    let r = run(FORCED, '{"v":1}\n')
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, 'on\n')
    assert.equal(report(), '{"v":1}\n')
    // Nothing sent (a job that only asks): the report stays as it was.
    r = run(FORCED, '')
    assert.equal(r.stdout, 'on\n')
    assert.equal(report(), '{"v":1}\n')
    assert.deepEqual(readdirSync(dir), [`${id}.json`], 'no temp file left')
    // At most 4097 bytes, as before.
    run(FORCED, 'x'.repeat(5000))
    assert.equal(report()!.length, 4097)

    hub.set(id, false, Date.now() - 5000)
    const set = statSync(join(dir, `${id}.off`)).mtimeMs
    for (const input of ['{"v":1}\n', '']) {
      r = run(FORCED, input)
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stdout, 'off\n')
      assert.equal(report(), undefined, 'nothing kept')
    }
    assert.ok(statSync(join(dir, `${id}.off`)).mtimeMs >= set, 'marked as asked')
    assert.equal(readFileSync(join(dir, `${id}.off`), 'utf8').startsWith('{"v":1,"at":'), true, 'the switch\'s own time is kept')

    // The line add-pc 1.0.7 left: it writes whatever comes, and says nothing. The hub drops it.
    r = run(FORCED_107, '{"v":1}\n')
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '')
    assert.equal(hub.read(id), undefined)
    assert.equal(report(), undefined)

    // Review 29, F4: switched on just between the test and the touch (here: a touch that waits for it). The file
    // stays gone, so the PC is not switched off again behind the owner's back.
    const bin = join(t, 'bin')
    mkdirSync(bin)
    const where = (c: string) => spawnSync(shell('sh')!, ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim()
    const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^path$/i.test(k)))
    env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? process.env.Path}`
    env.HOME = t.replaceAll('\\', '/')
    const runWith = (cmd: string, input: string) => spawnSync(shell('sh')!, ['-c', `exec sh -c '${cmd.replaceAll('PCID', id)}'`], { cwd: t, input, encoding: 'utf8', env, windowsHide: true })
    writeFileSync(join(bin, 'touch'), `#!/bin/sh\nrm -f "$HOME/.config/scinco/pc-limits/${id}.off"\nexec '${where('touch')}' "$@"\n`, { mode: 0o755 })
    r = runWith(FORCED, '')
    assert.equal(r.stdout, 'off\n', r.stderr)
    assert.ok(!existsSync(join(dir, `${id}.off`)), 'not made again by the touch')
    rmSync(join(bin, 'touch'))
    // Review 29: a write that fails (a full disk; here a head that fails) leaves no temp file, and answers nothing.
    writeFileSync(join(bin, 'head'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    r = runWith(FORCED, '{"v":1}\n')
    assert.notEqual(r.status, 0)
    assert.equal(r.stdout, '')
    assert.deepEqual(readdirSync(dir).filter((n) => !n.endsWith('.json')), [], 'no PCID.<pid> left')
  } finally {
    rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
})

test('taking the job away takes the owner\'s switch on the hub too; both scripts say the same', { skip: noSh }, () => {
  const fn = (src: string, start: string) => src.slice(src.indexOf(start), src.indexOf('\n}\n', src.indexOf(start)) + 3)
  const sh = `keys_script() { printf 'KEYS %s %s %s\\n' "$1" "$2" "\${3:-}"; }\n${fn(read('add-pc.sh'), 'limits_hub() {')}`
  const cases: string[][] = [['m1', 'm1', 'pc-00000001', 'pc-00000001'], ['m1', 'm0', 'pc-00000001', 'pc-00000002', 'LINE'], ['m1', 'm1', 'pc-00000001', 'pc-00000001', 'LINE'], ['m1', 'm0', 'pc-00000001', 'pc-00000002']]
  const fromSh = cases.map((c) => spawnSync(shell('bash')!, ['-c', `${sh}\nlimits_hub "$@"`, 'x', ...c], { encoding: 'utf8' }).stdout.split('\n')[0])
  const d = '.config/scinco/pc-limits'
  assert.deepEqual(fromSh, [
    `cd && rm -f ${d}/pc-00000001.json ${d}/pc-00000001.json ${d}/pc-00000001.off ${d}/pc-00000001.on`,
    `cd && rm -f ${d}/pc-00000001.json ${d}/pc-00000002.json ${d}/pc-00000002.off ${d}/pc-00000002.on`,
    `cd && rm -f ${d}/pc-00000001.json ${d}/pc-00000001.json`,
    `cd && rm -f ${d}/pc-00000001.json ${d}/pc-00000002.json ${d}/pc-00000001.off ${d}/pc-00000001.on ${d}/pc-00000002.off ${d}/pc-00000002.on`,
  ], 'removed: its switch; added again: its switch stays; another name before: that one\'s goes')
  if (!POWERSHELL) return
  const t = mkdtempSync(join(tmpdir(), 'scinco-hubscript-'))
  try {
    const ps = /^  function Get-LimitsHubScript[^]*?\n  \}\n/m.exec(read('add-pc.ps1'))![0]
    writeFileSync(join(t, 'h.ps1'), `function Get-KeysScript { 'KEYS' }\n${ps}\n$a = $args; [Console]::Out.Write((Get-LimitsHubScript $a[0] $a[1] $a[2] $a[3] $(if ($a.Count -gt 4) { $a[4] } else { '' })))\n`)
    const fromPs = cases.map((c) => runPs(join(t, 'h.ps1'), ...c).stdout.split('\n')[0])
    assert.deepEqual(fromPs, fromSh)
  } finally {
    rmSync(t, { recursive: true, force: true })
  }
})
