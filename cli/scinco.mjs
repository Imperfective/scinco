#!/usr/bin/env node
// scinco: sets up and runs the Scinco bridge on this PC (macOS, Linux, Windows), on top of Orca.
//
//   scinco setup        checks Orca, gets cloudflared, sets up voice (faster-whisper), makes the
//                           default bot, installs the user services, prints a pairing code
//   scinco pair         a new 6-digit pairing code (+ PC address, QR for the web chat)
//   scinco memory …     Continuity: connect / status / sync your encrypted memory repo; scinco restore
//   scinco status       services, tunnel URL, relay, paired devices
//   scinco devices      paired devices;  scinco revoke <id>  cuts one off
//   scinco url          the PC address and URLs only
//   scinco logs         recent bridge and tunnel logs
//   scinco start|stop|restart
//   scinco update       installs the newest version (the install line again, with your settings kept)
//   scinco add-pc       on a hub: prints the line to paste on another PC, for each OS
//   scinco run          bridge + tunnel in the foreground (no service manager, e.g. containers)
//   scinco uninstall [--purge]
//
// Everything stays on this PC: config and paired devices in ~/.config/scinco (0700), the bots'
// folders in ~/Scinco, the app, cloudflared and the voice model in ~/.local/share/scinco. Windows has the same
// folders under %USERPROFILE%; what else is different there is in windows.mjs.

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream, readdirSync } from 'node:fs'
import { request } from 'node:http'
import { homedir, platform, arch, userInfo } from 'node:os'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addPcLines, ownAddress, SITE } from './add-pc.mjs'

const HOME = homedir()
const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const EDITION = JSON.parse(readFileSync(join(APP, 'edition.json'), 'utf8'))
const CLI = EDITION.cli ?? 'scinco'
const CONF = process.env.SCINCO_CONFIG ?? join(HOME, '.config', 'scinco')
const DATA = process.env.SCINCO_DATA ?? join(HOME, '.local', 'share', 'scinco')
const ENV_FILE = join(CONF, 'bridge.env')
const BOTS_ROOT = process.env.SCINCO_BOTS ?? join(HOME, 'Scinco')
const OS = platform()
const IS_MAC = OS === 'darwin'
const IS_WIN = OS === 'win32'
const win = IS_WIN ? await import('./windows.mjs') : null
// Set on a setup run, these choose the ports; otherwise setup keeps the ones in bridge.env.
const PORT = process.env.SCINCO_PORT ? Number(process.env.SCINCO_PORT) : null
const METRICS = process.env.SCINCO_METRICS_PORT ? `127.0.0.1:${process.env.SCINCO_METRICS_PORT}` : null
const LABEL = 'app.scinco'

const LANG = process.env.SCINCO_LANG ?? (/^ko/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '') || macKorean() || win?.korean() ? 'ko' : 'en')
const T = (ko, en) => (LANG === 'ko' ? ko : en)

function macKorean() {
  if (!IS_MAC) return false
  try {
    return /^ko/.test(execFileSync('defaults', ['read', '-g', 'AppleLocale'], { encoding: 'utf8' }))
  } catch {
    return false
  }
}

const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s)
const ok = (s) => console.log(`  ✓ ${s}`)
const warn = (s) => console.log(`  ! ${s}`)
function die(s) {
  console.error(`\n✗ ${s}`)
  process.exit(1)
}

// ---------- env file ----------

function readEnv() {
  if (!existsSync(ENV_FILE)) return null
  const env = {}
  for (const line of readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m) env[m[1]] = /^'.*'$/.test(m[2]) ? m[2].slice(1, -1).replaceAll("'\\''", "'") : m[2]
  }
  return env
}

const ENV_BACKUP = `${ENV_FILE}.bak`

function writePrivate(file, text) {
  writeFileSync(file, text, { mode: 0o600 })
  chmodSync(file, 0o600)
}

/** Writes the settings; with `backup`, a file that is about to change is first copied to bridge.env.bak (one copy,
 * replaced by the next change). Returns the backup's path when one was made. */
function writeEnv(env, { backup = false } = {}) {
  const lines = ['# Scinco bridge settings (scinco setup). Secret: keep this file private.']
  // Sourced by /bin/sh (run-bridge.sh): single-quote every value.
  for (const [k, v] of Object.entries(env)) lines.push(`${k}='${String(v).replaceAll("'", "'\\''")}'`)
  const text = lines.join('\n') + '\n'
  const before = backup && existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : null
  const saved = before !== null && before !== text
  if (saved) writePrivate(ENV_BACKUP, before)
  writePrivate(ENV_FILE, text)
  return saved ? ENV_BACKUP : null
}

// ---------- Orca ----------

function findOrca() {
  if (win) return win.findOrca()
  const cands = [process.env.ORCA_BIN, which('orca'), join(HOME, '.orca', 'cli', 'bin', 'orca'), '/Applications/Orca.app/Contents/Resources/bin/orca'].filter(Boolean)
  return cands.find((c) => existsSync(c)) ?? null
}

function which(cmd) {
  if (win) return win.which(cmd)
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' })
  const p = r.stdout?.trim()
  return r.status === 0 && p ? p : null
}

const runOrca = (orca, args, timeout) => (win ? win.runSync : spawnSync)(orca, [...args, '--json'], { encoding: 'utf8', timeout })

function orcaJson(orca, args, timeout = 30_000) {
  const r = runOrca(orca, args, timeout)
  try {
    return JSON.parse(r.stdout)
  } catch {
    return { ok: false, error: (r.stderr || r.stdout || '').slice(0, 300) }
  }
}

function checkOrca() {
  const orca = findOrca()
  if (!orca) die(T('Orca CLI 를 찾지 못했어요.\n  다음: https://orca.dev 에서 Orca 를 설치하고 한 번 열어 로그인한 뒤 `scinco setup` 을 다시 실행하세요.', 'Orca CLI not found.\n  Next: install Orca from https://orca.dev, open it once and sign in, then run `scinco setup` again.'))
  ok(`Orca CLI: ${orca}`)
  const st = orcaJson(orca, ['status'])
  if (!st.ok || !st.result?.runtime?.reachable) {
    die(T('Orca 런타임에 연결할 수 없어요. Orca 앱을 열어 두거나 `orca serve` 로 런타임을 띄운 뒤 다시 실행하세요.', 'Cannot reach the Orca runtime. Keep the Orca app open (or run `orca serve`) and run this again.'))
  }
  ok(T(`Orca 런타임 연결됨 (${st.result.runtime.appVersion ?? '?'})`, `Orca runtime reachable (${st.result.runtime.appVersion ?? '?'})`))
  const agents = orcaJson(orca, ['agent', 'installed'])
  const claude = agents.result?.agents?.some((a) => a.id === 'claude')
  if (!claude) die(T('Orca 에서 Claude 에이전트를 찾지 못했어요. Orca 에 Claude Code 를 설치하고 내 Claude 계정으로 로그인하세요.', 'Orca has no Claude agent. Install Claude Code in Orca and sign in with your own Claude account.'))
  ok(T('Claude 에이전트 있음 (내 Claude 계정·구독으로 동작)', 'Claude agent installed (runs on your own Claude account/subscription)'))
  return orca
}

// ---------- node ----------

function checkNode() {
  const [maj, min] = process.versions.node.split('.').map(Number)
  if (maj < 22 || (maj === 22 && min < 18)) die(T(`Node ${process.versions.node} 은 너무 오래됐어요 (22.18 이상 필요).`, `Node ${process.versions.node} is too old (22.18 or newer needed).`))
  ok(`Node ${process.versions.node}: ${process.execPath}`)
  return process.execPath
}

// ---------- cloudflared ----------

async function download(url, to) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  const out = createWriteStream(to, { mode: 0o755 })
  for await (const chunk of res.body) out.write(chunk)
  await new Promise((r) => out.end(r))
}

async function ensureCloudflared() {
  const own = join(DATA, 'bin', IS_WIN ? 'cloudflared.exe' : 'cloudflared')
  if (existsSync(own)) return ok(`cloudflared: ${own}`), own
  const sys = which('cloudflared')
  if (sys) return ok(`cloudflared: ${sys}`), sys
  mkdirSync(join(DATA, 'bin'), { recursive: true })
  const a = arch() === 'arm64' ? 'arm64' : arch() === 'x64' ? 'amd64' : arch() === 'arm' ? 'arm' : null
  if (!a) die(`cloudflared: unsupported CPU ${arch()}`)
  const base = 'https://github.com/cloudflare/cloudflared/releases/latest/download/'
  console.log(T('  … cloudflared 받는 중', '  … downloading cloudflared'))
  if (IS_MAC) {
    const tgz = join(DATA, 'bin', 'cloudflared.tgz')
    await download(`${base}cloudflared-darwin-${a}.tgz`, tgz)
    execFileSync('tar', ['-xzf', tgz, '-C', join(DATA, 'bin')])
    rmSync(tgz)
  } else if (IS_WIN) {
    // There is no ARM build; Windows on ARM runs the 64-bit one.
    await download(`${base}cloudflared-windows-amd64.exe`, own)
  } else {
    await download(`${base}cloudflared-linux-${a}`, own)
  }
  chmodSync(own, 0o755)
  ok(`cloudflared: ${own}`)
  return own
}

// ---------- voice (faster-whisper) ----------

const venvPython = () => (IS_WIN ? join(DATA, 'stt-venv', 'Scripts', 'python.exe') : join(DATA, 'stt-venv', 'bin', 'python'))

function ensureVoice(skip) {
  if (skip) return warn(T('음성 입력 건너뜀 (--no-voice)', 'voice input skipped (--no-voice)')), null
  const venv = join(DATA, 'stt-venv')
  const py = venvPython()
  const has = () => spawnSync(py, ['-c', 'import faster_whisper, qrcode'], { stdio: 'ignore' }).status === 0
  if (existsSync(py) && has()) return ok(T('음성 인식 (faster-whisper) 준비됨', 'speech-to-text (faster-whisper) ready')), py
  const sysPy = win ? win.findPython() : [which('python3')].filter(Boolean)
  if (win && !sysPy) return warn(T('Python 이 없어 음성 입력은 꺼 둡니다. 켜려면: https://python.org 에서 Python 3 을 설치하고 새 터미널에서 scinco setup.', 'no Python: voice input is off. To turn it on, install Python 3 from https://python.org and run scinco setup in a new terminal.')), null
  if (!sysPy.length) return warn(T('python3 가 없어 음성 입력은 꺼 둡니다 (나중에 python3 설치 후 scinco setup).', 'no python3: voice input is off (install python3 and run scinco setup again).')), null
  console.log(T('  … 음성 인식 설치 중 (faster-whisper, 몇 분 걸릴 수 있어요)', '  … installing speech-to-text (faster-whisper, may take a few minutes)'))
  let r = spawnSync(sysPy[0], [...sysPy.slice(1), '-m', 'venv', venv], { stdio: 'inherit' })
  if (r.status !== 0) return warn(T(`python venv 를 만들 수 없어요${IS_WIN ? '' : ' (Debian/Ubuntu: sudo apt install python3-venv)'}. 음성 입력은 꺼 둡니다.`, `could not create a python venv${IS_WIN ? '' : ' (Debian/Ubuntu: sudo apt install python3-venv)'}. Voice input is off.`)), null
  r = spawnSync(py, ['-m', 'pip', 'install', '--quiet', '--upgrade', 'pip', 'faster-whisper', 'qrcode'], { stdio: 'inherit' })
  if (r.status !== 0 || !has()) return warn(T('faster-whisper 설치 실패: 음성 입력은 꺼 둡니다.', 'faster-whisper failed to install: voice input is off.')), null
  ok(T('음성 인식 설치됨 (모델은 처음 쓸 때 받아요)', 'speech-to-text installed (the model downloads on first use)'))
  return py
}

// ---------- default bot ----------

/** Shared Orca (--shared): the default bot tags its Run too, so another bridge on this Orca never takes its workers. */
function runRule(tag, name) {
  if (!tag) return ''
  return T(`워커를 띄우기 전에 한 번: \`orca orchestration run-current --json\` 의 objective 에 \`[bot:${tag}]\` 가 없으면 \`orca orchestration run-create --objective "[bot:${tag}] ${name}"\` 로 네 Run 을 만든다. 브리지는 이 표시로 네 워커만 안경의 네 세션 목록에 보여 준다. 다른 봇의 워커는 건드리지 않는다.`,
    `Before you start a worker, once: if the objective of \`orca orchestration run-current --json\` has no \`[bot:${tag}]\`, create your Run with \`orca orchestration run-create --objective "[bot:${tag}] ${name}"\`. The bridge uses this tag to show only your workers in your session list. Never touch other bots' workers.`)
}

function renderRules(template, bot, tag = '') {
  return template.replaceAll('{{BOT_NAME}}', bot.name).replaceAll('{{BOT_ID}}', bot.id).replaceAll('{{PURPOSE}}', bot.purpose).replaceAll('{{RUN_RULE}}', runRule(tag, bot.name))
}

const botHome = (name) => join(BOTS_ROOT, name.replace(/[^\w.-]+/g, '-'))

/** The default bot's folder, made if missing, and known to Orca. Run again over the same folder, it changes nothing. */
function ensureDefaultBot(orca, { home, name, purpose, lang, tag = '' }) {
  mkdirSync(home, { recursive: true })
  const rules = join(home, 'CLAUDE.md')
  if (!existsSync(rules)) {
    const tpl = readFileSync(join(APP, 'templates', `rules.${lang}.md`), 'utf8')
    writeFileSync(rules, renderRules(tpl, { id: 'glass', name, purpose }, tag))
  }
  const notes = join(home, 'NOTES.md')
  const day = new Date().toISOString().slice(0, 10)
  if (!existsSync(notes)) writeFileSync(notes, lang === 'ko' ? `# ${name} 메모\n\n- ${day}: scinco setup 으로 만듦.\n` : `# ${name} notes\n\n- ${day}: made by scinco setup.\n`)
  const r = runOrca(orca, ['repo', 'add', '--path', home, '--kind', 'folder'], 60_000)
  if (r.status !== 0 && !/already|exists|duplicate/i.test(r.stdout + r.stderr)) warn(`orca repo add: ${(r.stdout + r.stderr).slice(0, 200)}`)
  ok(T(`기본 봇 "${name}": ${home}`, `default bot "${name}": ${home}`))
  return home
}

// ---------- services ----------

function wrappers(node, cloudflared, { port, metrics }) {
  mkdirSync(DATA, { recursive: true })
  if (IS_WIN) return null // windows.mjs starts the programs itself, with the settings in bridge.env
  const bridge = join(DATA, 'run-bridge.sh')
  writeFileSync(bridge, `#!/bin/sh
# Scinco bridge (written by scinco setup)
set -a
. "${ENV_FILE}"
set +a
exec "${node}" "${join(APP, 'bridge', 'src', 'main.ts')}"
`, { mode: 0o755 })
  const tunnel = join(DATA, 'run-tunnel.sh')
  writeFileSync(tunnel, `#!/bin/sh
# Scinco tunnel: a free Cloudflare quick tunnel to the bridge (no account). Set BRIDGE_PUBLIC_URL in
# ${ENV_FILE} to use your own named tunnel or LAN address instead (then this service is not needed).
: > "${join(CONF, 'cloudflared.log')}"
exec "${cloudflared}" tunnel --no-autoupdate --url http://127.0.0.1:${port} --metrics ${metrics} --logfile "${join(CONF, 'cloudflared.log')}"
`, { mode: 0o755 })
  return { bridge, tunnel }
}

const UNITS = ['scinco', 'scinco-tunnel']

function systemdOk() {
  return OS === 'linux' && spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' }).status === 0
}

/** Windows: how one service is started (by its sign-in task, and by `scinco run`). */
function windowsService(name, env, stdio) {
  if (name === 'bridge') {
    return win.start(process.execPath, [join(APP, 'bridge', 'src', 'main.ts')], {
      cwd: CONF, env: { ...process.env, ...env, SCINCO_SUPERVISED: '1' }, stdio: ['ignore', ...stdio, 'ipc'],
    })
  }
  const log = join(CONF, 'cloudflared.log')
  writeFileSync(log, '')
  return win.start(env.CLOUDFLARED_BIN || 'cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${env.BRIDGE_PORT}`, '--metrics', env.TUNNEL_METRICS, '--logfile', log], { cwd: CONF, stdio: ['ignore', ...stdio] })
}
const WIN_RESTART_MS = { bridge: 3000, tunnel: 5000 }

/** The hidden `scinco service <name>` command that the sign-in tasks run. */
function service(name) {
  const env = readEnv()
  if (!win || !win.SERVICES.includes(name) || !env) process.exit(2)
  win.serve(CONF, name, { start: (out) => windowsService(name, readEnv() ?? env, [out, out]), restartMs: WIN_RESTART_MS[name], log: join(CONF, `${name}.log`) })
}

async function installWindowsServices(withTunnel, lang) {
  for (const name of win.SERVICES) await win.stopService(CONF, name)
  if (!withTunnel) win.removeTask(CONF, 'tunnel')
  rmSync(join(CONF, 'tunnel.json'), { force: true }) // the address of the tunnel that just ended
  const env = { SCINCO_CONFIG: CONF, SCINCO_DATA: DATA, SCINCO_LANG: lang }
  for (const name of withTunnel ? win.SERVICES : ['bridge']) {
    const err = win.installTask(CONF, name, { node: process.execPath, cli: join(APP, 'cli', 'scinco.mjs'), env })
    if (err) return warn(T(`작업 스케줄러에 등록하지 못했어요 (${err}). \`scinco run\` 으로 직접 실행하세요.`, `Task Scheduler refused (${err}). Run \`scinco run\` yourself.`)), false
    if (!(await win.startService(CONF, name))) {
      return warn(win.scriptHostOff()
        ? T('이 PC 는 Windows Script Host 가 꺼져 있어 서비스를 시작할 수 없어요. `scinco run` 으로 직접 실행하세요.', 'Windows Script Host is turned off on this PC, so the service cannot start. Run `scinco run` yourself.')
        : T(`"${win.taskName(CONF, name)}" 작업이 시작되지 않았어요. scinco logs 를 보거나 \`scinco run\` 으로 직접 실행하세요.`, `The task "${win.taskName(CONF, name)}" did not start. See scinco logs, or run \`scinco run\` yourself.`)), false
    }
  }
  ok(T('작업 스케줄러에 등록됨 (로그인하면 자동 시작)', 'sign-in tasks installed (Task Scheduler, start when you sign in)'))
  return true
}

function installServices(w, withTunnel, lang) {
  if (IS_WIN) return installWindowsServices(withTunnel, lang)
  if (IS_MAC) {
    const dir = join(HOME, 'Library', 'LaunchAgents')
    mkdirSync(dir, { recursive: true })
    const plist = (label, script, log) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
 <key>Label</key><string>${label}</string>
 <key>ProgramArguments</key><array><string>/bin/sh</string><string>${script}</string></array>
 <key>RunAtLoad</key><true/>
 <key>KeepAlive</key><true/>
 <key>StandardOutPath</key><string>${log}</string>
 <key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`
    const uid = process.getuid()
    for (const [name, script] of [['bridge', w.bridge], ...(withTunnel ? [['tunnel', w.tunnel]] : [])]) {
      const label = `${LABEL}.${name}`
      const file = join(dir, `${label}.plist`)
      writeFileSync(file, plist(label, script, join(CONF, `${name}.log`)))
      spawnSync('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore' })
      const r = spawnSync('launchctl', ['bootstrap', `gui/${uid}`, file], { encoding: 'utf8' })
      if (r.status !== 0) warn(`launchctl ${label}: ${r.stderr.trim()}`)
    }
    ok(T('launchd 에이전트 설치됨 (로그인하면 자동 시작)', 'launchd agents installed (start at login)'))
    return true
  }
  if (!systemdOk()) {
    warn(T('systemd --user 를 쓸 수 없어요. `scinco run` 으로 직접 실행하세요.', 'systemd --user is not available. Run `scinco run` yourself.'))
    return false
  }
  const dir = join(HOME, '.config', 'systemd', 'user')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'scinco.service'), `[Unit]
Description=Scinco bridge (glasses <-> Orca)
After=network-online.target

[Service]
ExecStart=/bin/sh ${w.bridge}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
`)
  writeFileSync(join(dir, 'scinco-tunnel.service'), `[Unit]
Description=Scinco tunnel (Cloudflare quick tunnel to the bridge)
After=network-online.target

[Service]
ExecStart=/bin/sh ${w.tunnel}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`)
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' })
  spawnSync('systemctl', ['--user', 'enable', '--now', 'scinco.service', ...(withTunnel ? ['scinco-tunnel.service'] : [])], { stdio: 'inherit' })
  spawnSync('systemctl', ['--user', 'restart', 'scinco.service'], { stdio: 'inherit' })
  // Without lingering, user services stop at logout and do not start at boot.
  const linger = spawnSync('loginctl', ['enable-linger', process.env.USER ?? ''], { stdio: 'ignore' })
  ok(T('systemd user 서비스 설치됨', 'systemd user services installed'))
  if (linger.status !== 0) warn(T(`재부팅 후 로그인 없이 시작하려면: sudo loginctl enable-linger ${process.env.USER}`, `to start at boot without logging in: sudo loginctl enable-linger ${process.env.USER}`))
  return true
}

async function serviceCtl(verb) {
  if (IS_WIN) {
    if (verb !== 'start') for (const name of win.SERVICES) await win.stopService(CONF, name)
    if (verb === 'stop') return
    if (!win.hasTask(CONF, 'bridge')) die(T('아직 설정 전이에요: scinco setup', 'Not set up yet: scinco setup'))
    for (const name of win.SERVICES) if (win.hasTask(CONF, name) && !(await win.startService(CONF, name))) die(T(`${name} 이 시작되지 않았어요: scinco logs`, `${name} did not start: scinco logs`))
    return
  }
  if (IS_MAC) {
    const uid = process.getuid()
    for (const name of ['bridge', 'tunnel']) {
      const label = `${LABEL}.${name}`
      const file = join(HOME, 'Library', 'LaunchAgents', `${label}.plist`)
      if (!existsSync(file)) continue
      if (verb === 'stop') spawnSync('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'inherit' })
      else if (verb === 'start') spawnSync('launchctl', ['bootstrap', `gui/${uid}`, file], { stdio: 'inherit' })
      else spawnSync('launchctl', ['kickstart', '-k', `gui/${uid}/${label}`], { stdio: 'inherit' })
    }
    return
  }
  spawnSync('systemctl', ['--user', verb, ...UNITS.map((u) => `${u}.service`)], { stdio: 'inherit' })
}

// ---------- talking to the bridge (admin socket) ----------

function admin(method, path, body) {
  const env = readEnv()
  if (!env) die(T('아직 설정 전이에요: scinco setup', 'Not set up yet: scinco setup'))
  return new Promise((resolveP, reject) => {
    const data = body ? JSON.stringify(body) : undefined
    const req = request({ socketPath: env.BRIDGE_ADMIN_SOCKET, method, path, headers: { authorization: `Bearer ${env.BRIDGE_TOKEN}`, 'x-glass-client': 'cli', ...(data ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => {
        let j = {}
        try {
          j = JSON.parse(b || '{}')
        } catch {}
        if (res.statusCode >= 400) reject(new Error(j.error ?? `HTTP ${res.statusCode}`))
        else resolveP(j)
      })
    })
    req.on('error', reject)
    req.setTimeout(10_000, () => req.destroy(new Error('timeout')))
    req.end(data)
  })
}

async function waitBridge(seconds = 30) {
  for (let i = 0; i < seconds * 2; i++) {
    try {
      return await admin('GET', '/bots')
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  return null
}

function tunnelState() {
  try {
    return JSON.parse(readFileSync(join(CONF, 'tunnel.json'), 'utf8'))
  } catch {
    return null
  }
}

async function waitTunnel(seconds = 60) {
  for (let i = 0; i < seconds; i++) {
    const t = tunnelState()
    if (t?.url) return t
    await new Promise((r) => setTimeout(r, 1000))
  }
  return tunnelState()
}

/** What the phone types as "PC address", and the base URL the phone (and its browser) will use. */
function address() {
  const env = readEnv() ?? {}
  const t = tunnelState()
  const id = existsSync(join(CONF, 'bridge-id')) ? readFileSync(join(CONF, 'bridge-id'), 'utf8').trim() : ''
  if (env.RELAY_URL && t?.relay?.registered && id) return { address: id, base: `${env.RELAY_URL.replace(/\/+$/, '')}/b/${id}`, via: 'relay' }
  if (env.BRIDGE_PUBLIC_URL) return { address: env.BRIDGE_PUBLIC_URL, base: env.BRIDGE_PUBLIC_URL, via: 'url' }
  if (t?.url) return { address: t.url.replace(/^https:\/\//, '').replace(/\.trycloudflare\.com$/, ''), base: t.url, via: 'tunnel' }
  return null
}

/** The QR is a convenience: without the voice install there is no qrcode module, so say how to get it in one line, never a Traceback. */
function printQr(text) {
  const py = venvPython()
  const tries = [
    [py, ['-c', 'import qrcode; q=qrcode.QRCode(border=1); q.add_data(__import__("sys").argv[1]); q.print_ascii(invert=True)', text]],
    ['qrencode', ['-t', 'ANSIUTF8', '-m', '1', text]],
  ]
  for (const [cmd, args] of tries) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
    if (r.status === 0 && r.stdout) return void process.stdout.write(r.stdout)
  }
  if (IS_WIN) return void console.log(T('(QR 은 생략했어요: 음성 인식을 설치하면 QR 도 나와요: Python 3 설치 후 scinco setup)', '(QR skipped: it comes with voice input: install Python 3, then run scinco setup)'))
  const install = IS_MAC ? 'brew install qrencode' : 'sudo apt install qrencode'
  console.log(T(`(QR 은 생략했어요: qrcode 모듈이 없어요. QR 도 보려면: ${install})`, `(QR skipped: no qrcode module. To see it too: ${install})`))
}

async function pair() {
  const a = address()
  if (!a) die(T('터널 주소가 아직 없어요. 잠시 뒤 다시: scinco pair (상태: scinco status)', 'No tunnel address yet. Try again in a moment: scinco pair (see: scinco status)'))
  let code
  try {
    code = await admin('POST', '/pair')
  } catch (err) {
    die(T(`브리지에 연결할 수 없어요 (${err.message}). scinco status 로 확인하세요.`, `Cannot reach the bridge (${err.message}). Check: scinco status`))
  }
  const c = code.code
  console.log('')
  console.log(bold(T(`안경 앱(${EDITION.appName})에서 입력하세요:`, `Enter this in the glasses app (${EDITION.appName}):`)))
  console.log(`  ${T('PC 주소', 'PC address')}   ${bold(a.address)}`)
  console.log(`  ${T('6자리 코드', '6-digit code')} ${bold(`${c.slice(0, 3)} ${c.slice(3)}`)}   ${T(`(${Math.round(code.expiresIn / 60)}분 안에, 한 번만)`, `(within ${Math.round(code.expiresIn / 60)} min, once)`)}`)
  console.log('')
  console.log(`${T('휴대폰 브라우저 채팅 (같은 코드로 연결)', 'Phone browser chat (pair with the same code)')}: ${a.base}/chat`)
  printQr(`${a.base}/chat`)
}

// ---------- the settings setup writes ----------

const PURPOSE = { ko: '기본 봇 · 코딩 요청과 워커 세션 관리', en: 'Default bot · coding requests and worker sessions' }
const LANGS = Object.keys(PURPOSE)
const ownTemplate = (file) => /[\\/]templates[\\/]rules\.[a-z]+\.md$/.test(file)

/**
 * bridge.env for this run. Setup runs again over its own file on every update, so it keeps what it finds:
 *   1. what this run asked for (an option, or SCINCO_LANG / SCINCO_PORT / SCINCO_METRICS_PORT set)
 *   2. over what has to point at this install (config folder, app, Orca, cloudflared, voice)
 *   3. over what the file already holds (every key, also ones setup never writes)
 *   4. over the defaults of a first setup.
 * `chosen`: lang, url, botName, relay (undefined: not given on this run), shared (true: --shared);
 * orca, cloudflared and py: what this run found.
 */
function settings(old, chosen) {
  old ??= {}
  const lang = chosen.lang && LANGS.includes(chosen.lang) ? chosen.lang : LANGS.includes(old.BRIDGE_LANG) ? old.BRIDGE_LANG : LANG
  const botName = chosen.botName || undefined
  const shared = chosen.shared || old.BRIDGE_SHARED_ORCA === '1'
  const defaults = {
    BRIDGE_PUBLIC: '1',
    BRIDGE_ADAPTER: 'orca',
    BRIDGE_HOST: '127.0.0.1',
    BRIDGE_PORT: '8790',
    BRIDGE_CORS_ORIGIN: '*',
    ORCA_TARGET: `home:${botHome(EDITION.defaultBotName ?? 'Orca')}`,
    ORCA_SESSION_FILE: join(CONF, 'session-glass'),
    ORCA_BOTS_DIR: join(BOTS_ROOT, 'bots'),
    BOT_NAME: EDITION.defaultBotName ?? 'Orca',
    TUNNEL_METRICS: '127.0.0.1:20249',
    BRIDGE_PUBLIC_URL: '',
    RELAY_URL: EDITION.relayOrigin ?? '',
    ...(shared ? { BOT_RUN_TAG: 'scinco-main' } : {}),
    ...(chosen.py ? { STT_LANGUAGE: lang } : {}),
  }
  const install = {
    BRIDGE_TOKEN: old.BRIDGE_TOKEN || randomBytes(32).toString('hex'),
    // Windows: a pipe whose name only this (private) file knows.
    BRIDGE_ADMIN_SOCKET: win ? old.BRIDGE_ADMIN_SOCKET || `\\\\.\\pipe\\scinco-admin-${randomBytes(16).toString('hex')}` : join(CONF, 'admin.sock'),
    BRIDGE_STATE_DIR: CONF,
    BRIDGE_STATE_FILE: join(CONF, 'turns.json'),
    BRIDGE_LANG: lang,
    BRIDGE_APP_NAME: EDITION.appName,
    BRIDGE_TRASH_DIR: join(DATA, 'trash'),
    ORCA_BIN: chosen.orca,
    // The built-in texts follow the language; one written by hand stays.
    BOT_PURPOSE: !old.BOT_PURPOSE || Object.values(PURPOSE).includes(old.BOT_PURPOSE) ? PURPOSE[lang] : old.BOT_PURPOSE,
    BOT_RULES_TEMPLATE: !old.BOT_RULES_TEMPLATE || ownTemplate(old.BOT_RULES_TEMPLATE) ? join(APP, 'templates', `rules.${lang}.md`) : old.BOT_RULES_TEMPLATE,
    TUNNEL_LOG: join(CONF, 'cloudflared.log'),
    ...(win && chosen.cloudflared ? { CLOUDFLARED_BIN: chosen.cloudflared } : {}),
    ...(chosen.py ? { BRIDGE_STT_PYTHON: chosen.py, BRIDGE_STT_MODEL: old.BRIDGE_STT_MODEL || 'small', BRIDGE_STT_MODEL_DIR: join(DATA, 'models') } : {}),
  }
  const asked = {
    ...(chosen.lang && chosen.py ? { STT_LANGUAGE: lang } : {}),
    ...(PORT ? { BRIDGE_PORT: String(PORT) } : {}),
    ...(METRICS ? { TUNNEL_METRICS: METRICS } : {}),
    // Another name is another bot folder; the same name again changes nothing.
    ...(botName && botName !== old.BOT_NAME ? { BOT_NAME: botName, ORCA_TARGET: `home:${botHome(botName)}` } : {}),
    ...(chosen.url !== undefined ? { BRIDGE_PUBLIC_URL: chosen.url } : {}),
    ...(chosen.relay !== undefined ? { RELAY_URL: chosen.relay } : {}),
    ...(chosen.shared ? { BRIDGE_SHARED_ORCA: '1' } : {}),
  }
  const env = { ...defaults, ...old, ...install, ...asked }
  // Voice off on this run (--no-voice, or no Python): the bridge must not start a python that is not there.
  if (!chosen.py) delete env.BRIDGE_STT_PYTHON
  // Setup's keys in their usual order, then the others as they were.
  return Object.fromEntries([...ORDER.filter((k) => k in env).map((k) => [k, env[k]]), ...Object.entries(env).filter(([k]) => !ORDER.includes(k))])
}
const ORDER = ['BRIDGE_PUBLIC', 'BRIDGE_TOKEN', 'BRIDGE_ADAPTER', 'BRIDGE_HOST', 'BRIDGE_PORT', 'BRIDGE_ADMIN_SOCKET', 'BRIDGE_STATE_DIR', 'BRIDGE_STATE_FILE',
  'BRIDGE_CORS_ORIGIN', 'BRIDGE_LANG', 'BRIDGE_APP_NAME', 'BRIDGE_TRASH_DIR', 'ORCA_BIN', 'ORCA_TARGET', 'ORCA_SESSION_FILE', 'ORCA_BOTS_DIR', 'BOT_NAME',
  'BOT_PURPOSE', 'BOT_RULES_TEMPLATE', 'TUNNEL_METRICS', 'TUNNEL_LOG', 'BRIDGE_PUBLIC_URL', 'RELAY_URL', 'CLOUDFLARED_BIN', 'BRIDGE_SHARED_ORCA', 'BOT_RUN_TAG',
  'BRIDGE_STT_PYTHON', 'BRIDGE_STT_MODEL', 'BRIDGE_STT_MODEL_DIR', 'STT_LANGUAGE']

// ---------- commands ----------

async function setup(args) {
  console.log(bold(T(`${EDITION.appName} 설치`, `${EDITION.appName} setup`)))
  const old = readEnv()
  if (old && old.BRIDGE_PUBLIC !== '1') die(T(`${ENV_FILE} 에 다른 설정이 있어요. 건드리지 않고 멈춥니다.`, `${ENV_FILE} belongs to another setup. Stopping without touching it.`))
  if (OS !== 'linux' && !IS_MAC && !IS_WIN) die(T('지금은 macOS, Linux, Windows 만 지원해요.', 'Only macOS, Linux and Windows are supported for now.'))
  const node = checkNode()
  const orca = checkOrca()
  mkdirSync(CONF, { recursive: true, mode: 0o700 })
  chmodSync(CONF, 0o700)
  if (win && !win.privateFolder(CONF)) warn(T(`${CONF} 의 접근 권한을 좁히지 못했어요.`, `could not restrict access to ${CONF}.`))
  mkdirSync(DATA, { recursive: true })
  const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  const ownUrl = opt('url') ?? old?.BRIDGE_PUBLIC_URL ?? ''
  const cloudflared = ownUrl ? null : await ensureCloudflared()
  const py = ensureVoice(args.includes('--no-voice'))
  const env = settings(old, {
    lang: process.env.SCINCO_LANG ?? null, url: opt('url'), botName: opt('bot-name'), shared: args.includes('--shared'),
    relay: args.includes('--no-relay') ? '' : opt('relay'), orca, cloudflared, py,
  })
  // The default bot: its folder, made if missing. A kept bot is the same folder again, so an update makes no new bot.
  const home = /^home:(.+)$/.exec(env.ORCA_TARGET)?.[1]
  if (home) ensureDefaultBot(orca, { home, name: env.BOT_NAME, purpose: env.BOT_PURPOSE, lang: env.BRIDGE_LANG, tag: env.BRIDGE_SHARED_ORCA === '1' ? env.BOT_RUN_TAG : '' })
  const backup = writeEnv(env, { backup: true })
  ok(T(`설정: ${ENV_FILE}${IS_WIN ? '' : ' (600)'}`, `settings: ${ENV_FILE}${IS_WIN ? '' : ' (600)'}`))
  if (backup) ok(T(`이전 설정: ${backup} (되돌리려면 이 파일을 bridge.env 로 복사한 뒤 scinco restart)`, `previous settings: ${backup} (to undo, copy it over bridge.env, then scinco restart)`))
  const w = wrappers(node, cloudflared ?? 'cloudflared', { port: env.BRIDGE_PORT, metrics: env.TUNNEL_METRICS })
  const services = !args.includes('--no-service') && (await installServices(w, !ownUrl, env.BRIDGE_LANG))
  if (!services) {
    console.log(T('\n서비스 없이 끝났어요. 실행: scinco run  (그다음 다른 터미널에서 scinco pair)', '\nDone without services. Run: scinco run  (then, in another terminal: scinco pair)'))
    return
  }
  console.log(T('  … 브리지와 터널을 기다리는 중', '  … waiting for the bridge and the tunnel'))
  if (!(await waitBridge(40))) die(T('브리지가 뜨지 않았어요: scinco logs', 'The bridge did not come up: scinco logs'))
  ok(T('브리지 실행 중', 'bridge running'))
  const t = await waitTunnel(60)
  if (!t?.url) die(T('터널 주소를 아직 못 받았어요: scinco logs', 'No tunnel address yet: scinco logs'))
  ok(T(`터널: ${t.url}`, `tunnel: ${t.url}`))
  const relay = env.RELAY_URL
  if (relay) {
    for (let i = 0; i < 10 && !tunnelState()?.relay?.registered; i++) await new Promise((r) => setTimeout(r, 1000))
    const rs = tunnelState()?.relay
    if (rs?.registered) ok(T(`릴레이 등록됨: ${relay}`, `registered with the relay: ${relay}`))
    else warn(T(`릴레이(${relay})에 등록하지 못했어요 (${rs?.error ?? '?'}). 터널 주소로 연결합니다.`, `could not register with the relay ${relay} (${rs?.error ?? '?'}). Pair with the tunnel address instead.`))
  }
  await pair()
  console.log(T('\n다른 PC 에서 쓰던 봇과 세션이 있나요? scinco restore --repo=<내 GitHub 계정>/scinco-memory\n처음이면 기록 이어가기 켜기: scinco memory connect',
    '\nBots and sessions from another PC? scinco restore --repo=<your GitHub account>/scinco-memory\nFirst time? Keep them across PCs: scinco memory connect'))
}

async function status() {
  const env = readEnv()
  if (!env) die(T('아직 설정 전이에요: scinco setup', 'Not set up yet: scinco setup'))
  if (OS === 'linux' && systemdOk()) {
    for (const u of UNITS) {
      const s = spawnSync('systemctl', ['--user', 'is-active', `${u}.service`], { encoding: 'utf8' }).stdout.trim()
      console.log(`${u}: ${s}`)
    }
  }
  if (win) {
    for (const name of win.SERVICES) {
      const s = await win.control(CONF, name, 'status')
      if (s || win.hasTask(CONF, name)) console.log(`${win.taskName(CONF, name)}: ${s ? (s.running ? 'running' : 'restarting') : 'stopped'}`)
    }
  }
  const t = tunnelState()
  console.log(`tunnel: ${t?.url ?? '-'}${t?.since ? ` (since ${new Date(t.since).toLocaleString()})` : ''}`)
  if (env.RELAY_URL) console.log(`relay: ${env.RELAY_URL} ${t?.relay?.registered ? 'registered' : `not registered${t?.relay?.error ? ` (${t.relay.error})` : ''}`}`)
  const a = address()
  console.log(`${T('PC 주소', 'PC address')}: ${a?.address ?? '-'}`)
  try {
    const bots = await admin('GET', '/bots')
    console.log(`bots: ${bots.bots.map((b) => `${b.name} (${b.state})`).join(', ')}`)
    const d = await admin('GET', '/devices')
    console.log(`${T('연결된 기기', 'paired devices')}: ${d.devices.length}`)
  } catch (err) {
    console.log(`bridge: ${T('응답 없음', 'not answering')} (${err.message})`)
  }
}

async function devices() {
  const d = await admin('GET', '/devices')
  if (!d.devices.length) return console.log(T('연결된 기기 없음', 'no paired devices'))
  for (const x of d.devices) console.log(`${x.id}  ${x.name}  ${T('마지막', 'last seen')} ${new Date(x.last).toLocaleString()}`)
}

function logs() {
  if (OS === 'linux' && systemdOk()) return void spawnSync('journalctl', ['--user', '-n', '80', '--no-pager', ...UNITS.flatMap((u) => ['-u', `${u}.service`])], { stdio: 'inherit' })
  for (const f of ['bridge.log', 'tunnel.log', 'cloudflared.log']) {
    const p = join(CONF, f)
    if (existsSync(p)) {
      console.log(`--- ${p}`)
      console.log(readFileSync(p, 'utf8').split('\n').slice(-40).join('\n'))
    }
  }
}

/** Foreground: tunnel + bridge as children, restarted if they die (no service manager). */
function run() {
  const env = readEnv()
  if (!env) die(T('아직 설정 전이에요: scinco setup --no-service', 'Not set up yet: scinco setup --no-service'))
  const children = []
  const keep = (name, script) => {
    const start = () => {
      const p = win ? windowsService(name, env, ['inherit', 'inherit']) : spawn('/bin/sh', [script], { stdio: ['ignore', 'inherit', 'inherit'] })
      children.push(p)
      p.on('exit', (code) => {
        if (stopping) return
        console.log(`${name} exited (${code}), restarting in 3 s`)
        setTimeout(start, 3000)
      })
    }
    start()
  }
  let stopping = false
  keep('bridge', join(DATA, 'run-bridge.sh'))
  if (!env.BRIDGE_PUBLIC_URL) keep('tunnel', join(DATA, 'run-tunnel.sh'))
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => {
    stopping = true
    if (win) return void Promise.all(children.map((c) => win.stopChild(c))).then(() => process.exit(0))
    for (const c of children) c.kill('SIGTERM')
    setTimeout(() => process.exit(0), 500)
  })
}

async function uninstall(args) {
  const purge = args.includes('--purge')
  if (IS_WIN) {
    for (const name of win.SERVICES) {
      await win.stopService(CONF, name)
      win.removeTask(CONF, name)
    }
  } else if (IS_MAC) {
    serviceCtl('stop')
    for (const n of ['bridge', 'tunnel']) rmSync(join(HOME, 'Library', 'LaunchAgents', `${LABEL}.${n}.plist`), { force: true })
  } else if (systemdOk()) {
    spawnSync('systemctl', ['--user', 'disable', '--now', ...UNITS.map((u) => `${u}.service`)], { stdio: 'inherit' })
    for (const u of UNITS) rmSync(join(HOME, '.config', 'systemd', 'user', `${u}.service`), { force: true })
    spawnSync('systemctl', ['--user', 'daemon-reload'])
  }
  rmSync(join(HOME, '.local', 'bin', CLI), { force: true })
  if (win) {
    const bin = join(HOME, '.local', 'bin')
    rmSync(join(bin, `${CLI}.cmd`), { force: true })
    // Only what the installer added, and only when no other program's commands are in that folder.
    if (existsSync(join(DATA, 'path-added')) && win.emptyFolder(bin)) win.userPath('remove', bin)
    if (!win.removeFolder(DATA)) warn(T(`일부 파일이 사용 중이라 남았어요: ${DATA}`, `some files are still in use and stayed: ${DATA}`))
  } else rmSync(DATA, { recursive: true, force: true })
  ok(T('서비스, 앱, cloudflared, 음성 모델을 지웠어요.', 'removed the services, the app, cloudflared and the voice model.'))
  if (purge) {
    // Everything this tool wrote; other files there (e.g. a deploy token) are left alone.
    for (const f of existsSync(CONF) ? readdirSync(CONF) : []) if (f !== 'cloudflare.env') rmSync(join(CONF, f), { recursive: true, force: true })
    ok(T(`설정과 연결된 기기 목록도 지웠어요 (${CONF}).`, `removed settings and paired devices too (${CONF}).`))
  } else {
    console.log(T(`남겨 둔 것: ${CONF} (설정·연결된 기기, --purge 로 지움)`, `kept: ${CONF} (settings, paired devices; --purge removes it)`))
  }
  console.log(T(`봇 폴더는 그대로 둡니다: ${BOTS_ROOT} (Orca 에서 숨기거나 직접 지우세요).`, `bot folders are kept: ${BOTS_ROOT} (hide them in Orca or delete them yourself).`))
}

/** The installer's (hidden) step: ~/.local/bin on the user's PATH, remembered so that uninstall can undo it. */
function addToPath() {
  const r = win.userPath('add', join(HOME, '.local', 'bin'))
  if (r === 'changed') writeFileSync(join(DATA, 'path-added'), '')
  return r !== 'failed'
}

/** The install line again. Voice stays off when it was off. */
function update(args) {
  const env = readEnv()
  if (env && !env.BRIDGE_STT_PYTHON && !args.includes('--no-voice')) args = [...args, '--no-voice']
  const r = IS_WIN
    ? spawnSync(win.POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& ([scriptblock]::Create((irm ${SITE}/install.ps1))) @($env:SCINCO_UPDATE_ARGS -split '\\|')`], { stdio: 'inherit', env: { ...process.env, SCINCO_UPDATE_ARGS: args.join('|') } })
    : spawnSync('sh', ['-c', `curl -fsSL ${SITE}/install.sh | sh -s -- "$@"`, 'sh', ...args], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}

// ---------- adding a PC to this hub ----------

const listens = (port) => new Promise((r) => {
  const s = connect(port, '127.0.0.1', () => (s.destroy(), r(true)))
  s.on('error', () => r(false))
  s.setTimeout(2000, () => (s.destroy(), r(false)))
})

async function addPc(args) {
  if (IS_WIN) die(T('Windows PC 는 아직 허브가 될 수 없어요 (허브는 macOS 나 Linux).\n  대신 다른 PC 에도 Scinco 를 설치하고 폰의 PC 목록 아래 "PC 추가" 에 주소와 코드를 넣으세요: 허브가 필요 없어요.', 'A Windows PC cannot be a hub yet (a hub is macOS or Linux).\n  Instead, install Scinco on the other PC too and add it on the phone under "Add PC" with its address and code: no hub needed.'))
  const opt = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? ''
  const own = ownAddress()
  const given = opt('host')
  const port = Number(opt('ssh-port')) || (given ? 22 : own.port)
  const hub = given ? (given.includes('@') ? given : `${userInfo().username}@${given}`) : own.host && `${userInfo().username}@${own.host}`
  const lines = hub && addPcLines(hub, opt('name'), port)
  if (!lines) die(T('이 PC 의 주소를 알 수 없어요: scinco add-pc --host=<사용자>@<주소>', 'No usable address for this PC: scinco add-pc --host=<user>@<address>'))
  if (!findOrca()) warn(T('이 PC 에서 Orca CLI 를 찾지 못했어요: https://orca.dev', 'Orca CLI not found on this PC: https://orca.dev'))
  if (!(await listens(port))) warn(IS_MAC
    ? T('이 Mac 은 SSH 로그인을 받지 않아요. 시스템 설정 → 일반 → 공유 → 원격 로그인을 켜세요.', 'This Mac takes no SSH logins. Turn on System Settings → General → Sharing → Remote Login.')
    : T(`이 PC 는 포트 ${port} 에서 SSH 를 받지 않아요 (Debian/Ubuntu: sudo apt install openssh-server).`, `Nothing answers SSH on port ${port} here (Debian/Ubuntu: sudo apt install openssh-server).`))
  console.log(T(`\n붙일 PC 에서 Orca 를 켜 두고 한 줄을 붙여 넣으세요 (비밀 값은 들어 있지 않아요).`, `\nOn the PC to add, keep Orca open and paste one line (it holds no secret).`))
  console.log(`\n${bold('macOS, Linux')}\n${lines.posix}\n\n${bold(T('Windows (PowerShell 이나 명령 프롬프트)', 'Windows (PowerShell or Command Prompt)'))}\n${lines.windows}\n`)
  console.log(T(`그 PC 가 이 허브를 다른 주소로 찾는다면: scinco add-pc --host=<사용자>@<주소>\n되돌리기: 그 PC 에서 같은 줄의 ${hub} 자리에 --remove`, `If that PC reaches this hub at another address: scinco add-pc --host=<user>@<address>\nTo undo it: the same line on that PC with --remove in place of ${hub}`))
  console.log(T('이 허브가 이미 다른 방법으로 아는 PC (Orca 에서 직접 연결): 같은 줄 끝에 --limits-only, AI 계정 한도만 보내요', 'A PC this hub already reaches another way (paired by hand in Orca): add --limits-only at the end to send only its AI account limits'))
}

/** Continuity (docs/design/continuity.md): the bridge's own CLI with the bridge's settings. */
function continuity(args) {
  const env = readEnv()
  if (!env) die(T('먼저 scinco setup 을 실행하세요', 'Run scinco setup first'))
  const r = spawnSync(process.execPath, [join(APP, 'bridge', 'src', 'continuity', 'cli.ts'), ...args], {
    stdio: 'inherit', env: { ...process.env, ...env, ...(EDITION.githubAppClientId ? { SCINCO_GITHUB_CLIENT_ID: EDITION.githubAppClientId } : {}) },
  })
  if (args[0] === 'connect' && r.status === 0 && env.BRIDGE_CONTINUITY !== '1') {
    writeEnv({ ...env, BRIDGE_CONTINUITY: '1' })
    ok(T('브리지에서 켰어요 (scinco restart 뒤부터 저장)', 'turned on in the bridge (saves after scinco restart)'))
  }
  if (args[0] === 'restore' && r.status === 0 && env.BRIDGE_CONTINUITY !== '1') writeEnv({ ...env, BRIDGE_CONTINUITY: '1' })
  if (r.status) process.exit(r.status)
}

function help() {
  console.log(`${EDITION.appName} — scinco <command>

  setup [--no-voice] [--url=https://my.own.url] [--relay=<origin>|--no-relay] [--bot-name=Scinco] [--no-service]
        [--shared]   (this Orca also runs another Scinco bridge: keep their workers apart)
  pair                     ${T('새 6자리 연결 코드', 'a new 6-digit pairing code')}
  status | url | devices | revoke <id> | logs
  start | stop | restart | run
  update                   ${T('새 버전 설치 (설정은 그대로)', 'install the newest version (settings are kept)')}
  add-pc [--host=<user@address>] [--name=<PC>]   ${T('이 PC(허브)에 다른 PC 를 붙이는 한 줄을 보여 줌', 'the line that puts another PC on this hub')}
  memory connect | status | sync | cat <file>   ${T('기록 이어가기 (내 GitHub 의 암호화된 비공개 저장소)', 'Continuity (your own encrypted private GitHub repo)')}
  restore --repo=<owner/name>   ${T('다른 PC 의 봇과 세션을 이 PC 로', 'bring bots and sessions from another PC')}
  uninstall [--purge]`)
}

const [cmd, ...rest] = process.argv.slice(2)
try {
  switch (cmd) {
    case 'setup': await setup(rest); break
    case 'pair': await pair(); break
    case 'status': await status(); break
    case 'url': {
      const a = address()
      console.log(a ? `${a.address}\n${a.base}\n${a.base}/chat` : '-')
      break
    }
    case 'devices': await devices(); break
    case 'revoke': {
      if (!rest[0]) die('scinco revoke <id>  (ids: scinco devices)')
      await admin('POST', '/devices/revoke', { id: rest[0] })
      ok(T('연결을 끊었어요.', 'revoked.'))
      break
    }
    case 'logs': logs(); break
    case 'start': case 'stop': case 'restart': await serviceCtl(cmd); break
    case 'service': service(rest[0]); break
    case 'path': if (win) process.exitCode = addToPath() ? 0 : 1; break
    case 'update': update(rest); break
    case 'add-pc': await addPc(rest); break
    case 'run': run(); break
    case 'uninstall': await uninstall(rest); break
    case 'memory': continuity(rest); break
    case 'restore': continuity(['restore', ...rest]); break
    default: help()
  }
} catch (err) {
  die(err instanceof Error ? err.message : String(err))
}
