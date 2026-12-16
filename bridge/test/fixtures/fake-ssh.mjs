// A stand-in for `ssh me@hub …` in the add-pc tests: the "hub" is the folder $FAKE_HUB on this machine.
// Signing in works with a key that is in its authorized_keys, when $FAKE_HUB/open exists, or by "typing the
// password" (any call without BatchMode). Commands run in its sh; -R really forwards.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { delimiter, dirname, join } from 'node:path'

const home = process.env.FAKE_HUB
const opts = []
let key, forward, stay = false, host
const args = process.argv.slice(2)
while (args.length && !host) {
  const a = args.shift()
  if (a === '-o') opts.push(args.shift())
  else if (a === '-i') key = args.shift()
  else if (a === '-R') forward = args.shift()
  else if (a === '-p') opts.push(`port ${args.shift()}`)
  else if (a === '-N') stay = true
  else if (a !== '-T') host = a
}
const command = args.join(' ')
writeFileSync(join(home, 'ssh.log'), JSON.stringify({ host, opts, key, forward, command }) + '\n', { flag: 'a' })
const die = (text) => {
  process.stderr.write(text + '\n')
  process.exit(255)
}

if (host !== 'me@hub.test') die(`ssh: Could not resolve hostname ${host}: not known`)
const keys = join(home, '.ssh', 'authorized_keys')
const known = key && existsSync(keys) && readFileSync(keys, 'utf8').includes(readFileSync(`${key}.pub`, 'utf8').trim())
if (opts.includes('BatchMode=yes') && !known && !existsSync(join(home, 'open'))) die('me@hub.test: Permission denied (publickey,password).')

const servers = []
if (forward) {
  const [, hubPort, , port] = forward.split(':')
  const server = createServer((hub) => {
    const pc = connect(Number(port), '127.0.0.1')
    for (const s of [hub, pc]) s.on('error', () => { hub.destroy(); pc.destroy() })
    hub.pipe(pc).pipe(hub)
  })
  server.on('error', () => die('Error: remote port forwarding failed'))
  await new Promise((r) => server.listen(Number(hubPort), '127.0.0.1', r))
  servers.push(server)
}
if (stay) {
  // Windows: the launcher that started this may be ended without a word.
  const parent = process.ppid
  setInterval(() => { try { process.kill(parent, 0) } catch { process.exit(0) } }, 200)
} else {
  const sh = process.env.FAKE_HUB_SH || 'sh'
  const path = [join(home, 'bin'), dirname(sh), process.env.PATH].join(delimiter)
  const p = spawn(sh, ['-c', command], { env: { ...process.env, HOME: home.replaceAll('\\', '/'), PATH: path }, stdio: 'inherit', windowsHide: true })
  p.on('close', (code) => process.exit(code ?? 1))
}
