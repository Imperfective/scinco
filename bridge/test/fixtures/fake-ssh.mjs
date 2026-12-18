// A stand-in for `ssh me@hub …` in the add-pc tests: the "hub" is the folder $FAKE_HUB on this machine (and a second
// hub, me@hub2.test, the folder $FAKE_HUB-2 when it exists).
// Signing in works with a key that is in its authorized_keys, when $FAKE_HUB/open exists, or by "typing the
// password" (any call without BatchMode). Commands run in its sh; -R really forwards. As on a real hub, the forwarded
// port belongs to a session process of the hub, not to this client: if the client ends while $FAKE_HUB/cut exists
// (the network is gone), that session never notices and keeps the port.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

let home = process.env.FAKE_HUB
const WIN = process.platform === 'win32'

/** The hub's side of one connection: holds the port, runs the command, ends when the client is gone. */
async function session({ forward, command, client }) {
  if (forward) {
    const [, hubPort, , port] = forward.split(':')
    const server = createServer((hub) => {
      const pc = connect(Number(port), '127.0.0.1')
      for (const s of [hub, pc]) s.on('error', () => { hub.destroy(); pc.destroy() })
      hub.pipe(pc).pipe(hub)
    })
    server.on('error', (err) => {
      process.stderr.write(`Error: remote port forwarding failed for listen port ${hubPort} (${err.code})\n`)
      process.exit(255)
    })
    await new Promise((r) => server.listen(Number(hubPort), '127.0.0.1', r))
  }
  const sh = process.env.FAKE_HUB_SH || 'sh'
  const env = { ...process.env, HOME: home.replaceAll('\\', '/'), PATH: [join(home, 'bin'), dirname(sh), process.env.PATH].join(delimiter) }
  // Git's sh on Windows sees neither this process as its parent nor any other Windows process: say it in other words.
  if (WIN) {
    command = command.replaceAll('$PPID', String(process.pid)).replace(/\bkill /g, 'hubkill ')
    env.FAKE_NODE = process.execPath.replaceAll('\\', '/')
  }
  const p = spawn(sh, ['-c', command.replace('sleep 20', 'sleep 1')], { cwd: home, env, stdio: 'inherit', windowsHide: true })
  p.on('close', (code) => process.exit(code ?? 1))
  const watch = setInterval(() => {
    try {
      process.kill(client, 0)
    } catch {
      if (!existsSync(join(home, 'cut'))) process.exit(255)
      clearInterval(watch)
    }
  }, 100)
}

function client() {
  const opts = []
  let key, forward, host
  const args = process.argv.slice(2)
  while (args.length && !host) {
    const a = args.shift()
    if (a === '-o') opts.push(args.shift())
    // Git's bash hands a Windows program its own paths (/tmp/…) when MSYS2_ARG_CONV_EXCL is set (the tests do).
    else if (a === '-i') key = WIN && args[0].startsWith('/') ? spawnSync(join(dirname(process.env.FAKE_HUB_SH || 'sh'), 'cygpath.exe'), ['-w', args.shift()], { encoding: 'utf8' }).stdout.trim() : args.shift()
    else if (a === '-R') forward = args.shift()
    else if (a === '-p') opts.push(`port ${args.shift()}`)
    else if (a !== '-T' && a !== '-n') host = a
  }
  const command = args.join(' ')
  if (host === 'me@hub2.test' && existsSync(`${home}-2`)) home = `${home}-2`
  writeFileSync(join(home, 'ssh.log'), JSON.stringify({ pid: process.pid, host, opts, key, forward, command }) + '\n', { flag: 'a' })
  const die = (text) => {
    process.stderr.write(text + '\n')
    process.exit(255)
  }
  if (host !== 'me@hub.test' && home === process.env.FAKE_HUB) die(`ssh: Could not resolve hostname ${host}: not known`)
  const keys = join(home, '.ssh', 'authorized_keys')
  const pub = key && existsSync(`${key}.pub`) ? readFileSync(`${key}.pub`, 'utf8').trim() : ''
  const line = pub && existsSync(keys) ? readFileSync(keys, 'utf8').split('\n').find((l) => l.includes(pub)) : undefined
  if (opts.includes('BatchMode=yes') && !line && !existsSync(join(home, 'open'))) die('me@hub.test: Permission denied (publickey,password).')
  // As sshd: a key's line may set the only command it runs (`command="…"`), and `restrict` takes forwarding away.
  const forced = line && /^(?:[^ ]*,)?command="([^"]*)"/.exec(line)?.[1]
  if (line && /^restrict[, ]/.test(line) && forward) die('remote port forwarding failed: administratively prohibited')
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    detached: true, stdio: 'inherit', windowsHide: true, env: { ...process.env, FAKE_HUB: home, FAKE_SESSION: JSON.stringify({ forward, command: forced ?? command, client: process.pid }) },
  })
  p.on('exit', (code) => process.exit(code ?? 255))
  // Windows: the launcher that started this may be ended without a word.
  const parent = process.ppid
  if (WIN) setInterval(() => { try { process.kill(parent, 0) } catch { process.exit(0) } }, 100)
}

if (process.env.FAKE_SESSION) {
  const s = JSON.parse(process.env.FAKE_SESSION)
  delete process.env.FAKE_SESSION
  await session(s)
} else client()
