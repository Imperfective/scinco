// The line `scinco add-pc` prints, run as pasted, against a fake ssh, a fake hub and two fake Orcas.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createWeb } from 'node:http'
import { connect, createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-ignore plain JavaScript
import { SITE, addPcLines, ownAddress } from '../../cli/add-pc.mjs'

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

async function setup(kind: 'sh' | 'ps1') {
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
  script(join(dirs.bin, 'orca'), `FAKE_ORCA_STATE="${slash(join(t, 'pc.json'))}" exec "${node}" "${slash(FAKE_ORCA)}" "$@"`)
  script(join(dirs.bin, 'ssh'), `exec "${node}" "${slash(FAKE_SSH)}" "$@"`)
  writeFileSync(join(dirs.bin, 'orca.cmd'), `@set "FAKE_ORCA_STATE=%~dp0..\\pc.json" & "${process.execPath}" "${FAKE_ORCA}" %*\r\n`)
  const orca = createServer((s) => void s.on('error', () => {}).end('hi'))
  await new Promise<void>((r) => orca.listen(0, '127.0.0.1', r))
  const web = createWeb((req, res) => res.setHeader('content-type', 'text/plain; charset=utf-8').end(readFileSync(file(`../../scripts${req.url}`), 'utf8')))
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: dirs.home, USERPROFILE: dirs.home, SCINCO_CONFIG: join(t, 'conf'), SCINCO_NO_SERVICE: '1',
    FAKE_HUB: dirs.hub, FAKE_HUB_SH: shell('sh') ?? '', MSYS2_ARG_CONV_EXCL: '*',
  }
  // Windows may hold it as Path: two spellings would be two variables.
  for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k]
  const bash = shell('bash')
  env.PATH = [dirs.bin, ...(WIN && bash ? [join(bash, '..')] : []), process.env.PATH].join(delimiter)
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
  return {
    t, dirs, port, add,
    remove: () => paste((l) => l.replace(/me@hub\.test '집 PC'/, '--remove')),
    conf: () => Object.fromEntries(readFileSync(join(t, 'conf', 'hub-tunnel'), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])),
    hubState: () => JSON.parse(readFileSync(join(dirs.hub, 'state.json'), 'utf8')),
    pcState: () => JSON.parse(readFileSync(join(t, 'pc.json'), 'utf8')),
    log: () => readFileSync(join(dirs.hub, 'ssh.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    close: () => { orca.close(); web.close(); rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) },
  }
}

/** What the hub gets at its end of the tunnel. */
const through = (port: number) => new Promise<string>((r) => {
  const s = connect(port, '127.0.0.1')
  s.on('data', (d) => { r(String(d)); s.destroy() }).on('error', () => r('closed')).on('close', () => r('closed'))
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
      const c = pc.conf()
      assert.equal(c.hub, 'me@hub.test')
      assert.equal(c.name, '집 PC')
      assert.equal(c.sshport, '2222')
      const saved = pc.hubState().envs[c.env]
      assert.equal(saved.name, '집 PC')
      assert.match(saved.code, /desktop=false$/, 'desktop control is never granted')
      assert.deepEqual(pc.pcState().devices, [c.device])
      assert.equal(await through(Number(c.hport)), 'hi', 'the hub reaches the Orca here')
      assert.ok(pc.log().slice(-3).every((x) => x.opts.includes('port 2222')))
      assert.ok(!pc.log().some((x) => /s3cret/.test(x.command)) , 'the pairing link is not on a command line')
      if (kind === 'ps1') {
        assert.ok(existsSync(join(pc.dirs.home, '.ssh', 'scinco_hub')), 'a key was made for the hub')
        assert.match(readFileSync(join(pc.dirs.hub, '.ssh', 'authorized_keys'), 'utf8'), new RegExp(`${c.keymark}\\s*$`))
      }

      const again = await pc.add(`--port ${pc.port} --ssh-port 2222`)
      assert.equal(again.code, 0, again.out)
      assert.equal(pc.conf().hport, c.hport, 'the same port on the hub')
      assert.equal(Object.keys(pc.hubState().envs).length, 1, 'no second entry')
      assert.equal(pc.pcState().devices.length, 1)

      const gone = await pc.remove()
      assert.equal(gone.code, 0, gone.out)
      assert.deepEqual(pc.hubState().envs, {})
      assert.deepEqual(pc.pcState().devices, [])
      assert.ok(!existsSync(join(pc.t, 'conf', 'hub-tunnel')))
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
}
