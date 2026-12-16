#!/usr/bin/env node
// Scinco Link in a REAL VS Code, headless (repeatable):
//   node vscode/e2e/run.mjs [--vsix path] [--keep] [--codium]
//   --codium: the same run in VSCodium (latest release; the Open VSX build of VS Code, the same
//   extension format Cursor / Windsurf / Antigravity install), instead of Microsoft's VS Code.
//
// 1. Downloads VS Code (stable, @vscode/test-electron) and the two libraries this server lacks
//    (libxkbfile, libsecret: apt-get download, no sudo) into $SCINCO_E2E_TOOLS (default
//    /tmp/scinco-vscode-e2e-tools); starts its own Xvfb on display :95 (Xvfb on PATH, else the
//    simulator's no-sudo build; or SCINCO_E2E_DISPLAY for a display you already run).
// 2. Builds the .vsix (vsce) unless --vsix is given and installs it with `code --install-extension`.
// 3. Starts a throwaway bridge (fake backend, temp state, port 8798) and a workspace with a type
//    error, two tasks and a README; VS Code opens it; the runner pairs the installed extension with a
//    one-time code (scinco.connectWith).
// 4. From the glasses' side (the bridge API the glasses use): the editor shows up with its problem
//    counts; problems, open files and tasks come back; running a task really runs it; opening a
//    file at a line moves the editor there; a notification arrives (the extension's own record,
//    plus a screenshot shots/vscode-e2e-notify.png). The glasses' editor screen is rendered from
//    these real answers with the plugin's own render().
// Exit code 0 = every check passed. Never touches another bridge, Glass or its tokens.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')
const args = process.argv.slice(2)
const keep = args.includes('--keep')
const tools = process.env.SCINCO_E2E_TOOLS ?? '/tmp/scinco-vscode-e2e-tools'
const PORT = Number(process.env.SCINCO_E2E_PORT ?? 8798)
const DISPLAY = process.env.SCINCO_E2E_DISPLAY ?? ':95'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const run = (cmd, a, opts = {}) => {
  const r = spawnSync(cmd, a, { encoding: 'utf8', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${a.join(' ')} failed: ${r.stderr || r.stdout}`)
  return r.stdout
}

// ── 1. tools ──
mkdirSync(tools, { recursive: true })
if (!['test-electron', 'vsce'].every((m) => existsSync(join(tools, 'node_modules', '@vscode', m)))) {
  console.log('installing @vscode/test-electron and @vscode/vsce into', tools)
  if (!existsSync(join(tools, 'package.json'))) writeFileSync(join(tools, 'package.json'), '{"private":true}')
  run('npm', ['install', '--silent', '--prefix', tools, '@vscode/test-electron', '@vscode/vsce'])
}
const req = createRequire(join(tools, 'package.json'))
const { downloadAndUnzipVSCode, runTests, resolveCliArgsFromVSCodeExecutablePath } = req('@vscode/test-electron')
const libroot = join(tools, 'libroot', 'usr', 'lib', 'x86_64-linux-gnu')
if (!existsSync(join(libroot, 'libxkbfile.so.1'))) {
  const debs = join(tools, 'debs')
  mkdirSync(debs, { recursive: true })
  run('apt-get', ['download', 'libxkbfile1', 'libsecret-1-0'], { cwd: debs })
  for (const d of readdir(debs).filter((f) => f.endsWith('.deb'))) run('dpkg', ['-x', join(debs, d), join(tools, 'libroot')])
}
function readdir(d) {
  return spawnSync('ls', [d], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
}
const codium = args.includes('--codium')
let vscodeExe, cli, cliArgs
if (codium) {
  const dir = join(tools, 'codium')
  if (!existsSync(join(dir, 'codium'))) {
    const rel = await fetch('https://api.github.com/repos/VSCodium/vscodium/releases/latest').then((r) => r.json())
    const asset = rel.assets.find((a) => /^VSCodium-linux-x64-.*\.tar\.gz$/.test(a.name))
    console.log('downloading', asset.name)
    mkdirSync(dir, { recursive: true })
    run('bash', ['-c', `curl -sSL "${asset.browser_download_url}" | tar xz -C "${dir}"`])
  }
  vscodeExe = join(dir, 'codium')
  cli = join(dir, 'bin', 'codium')
  cliArgs = []
} else {
  vscodeExe = await downloadAndUnzipVSCode({ version: process.env.SCINCO_E2E_VSCODE ?? 'stable', cachePath: join(tools, '.vscode-test') })
  ;[cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExe)
}
console.log('editor:', run(cli, [...cliArgs, '--version']).split('\n')[0], codium ? '(VSCodium)' : '(VS Code)')
const work = mkdtempSync(join(tmpdir(), 'scinco-vscode-e2e-'))
const extDir = join(work, 'extensions')
const userDir = join(work, 'user-data')
const env = { ...process.env, DISPLAY, LD_LIBRARY_PATH: `${libroot}${process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : ''}` }
for (const k of Object.keys(env)) if (k.startsWith('ORCA_') || k === 'CLAUDECODE') delete env[k]
Object.assign(process.env, { DISPLAY: env.DISPLAY, LD_LIBRARY_PATH: env.LD_LIBRARY_PATH })
for (const k of Object.keys(process.env)) if (k.startsWith('ORCA_')) delete process.env[k]

const children = []
const cleanup = () => {
  for (const c of children) c.kill('SIGTERM')
  if (!keep) rmSync(work, { recursive: true, force: true })
}
process.on('exit', cleanup)

// Xvfb (the simulator's no-sudo build) unless a display is given.
if (!process.env.SCINCO_E2E_DISPLAY) {
  // Xvfb on PATH (apt install xvfb), else this repo's no-sudo simulator build (scripts/sim-env.sh).
  const simEnv = join(repo, 'scripts', 'sim-env.sh')
  const xvfb = spawnSync('bash', ['-c', 'command -v Xvfb'], { encoding: 'utf8' }).stdout.trim()
  const cmd = xvfb ? `exec Xvfb ${DISPLAY} -screen 0 1600x1000x24 -nolisten tcp`
    : existsSync(simEnv) ? `source "${simEnv}"; exec Xvfb-g2 ${DISPLAY} -screen 0 1600x1000x24 -nolisten tcp -xkbdir "$XKB_CONFIG_ROOT"`
    : null
  if (!cmd) throw new Error('no Xvfb: install xvfb or set SCINCO_E2E_DISPLAY to a running X display')
  const x = spawn('bash', ['-c', cmd], { stdio: 'ignore' })
  children.push(x)
  await sleep(1500)
}

// ── 2. the .vsix ──
let vsix = args.includes('--vsix') ? args[args.indexOf('--vsix') + 1] : null
if (!vsix) {
  vsix = join(work, 'scinco-link.vsix')
  run(join(tools, 'node_modules', '.bin', 'vsce'), ['package', '--allow-missing-repository', '--skip-license', '-o', vsix], { cwd: join(repo, 'vscode') })
}
run(cli, [...cliArgs, '--extensions-dir', extDir, '--user-data-dir', userDir, '--install-extension', vsix], { env })
const listed = run(cli, [...cliArgs, '--extensions-dir', extDir, '--user-data-dir', userDir, '--list-extensions', '--show-versions'], { env })
const version = JSON.parse(readFileSync(join(repo, 'vscode', 'package.json'), 'utf8')).version
check('vsix installs with `code --install-extension`', listed.includes(`scinco.scinco-link@${version}`), listed.trim())

// ── 3. throwaway bridge + workspace ──
const token = 'e2e-' + randomBytes(12).toString('hex')
const state = join(work, 'state')
mkdirSync(state, { recursive: true })
const bridge = spawn(process.execPath, ['src/main.ts'], {
  cwd: join(repo, 'bridge'), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...env, BRIDGE_TOKEN: token, BRIDGE_PORT: String(PORT), BRIDGE_ADAPTER: 'fake', FAKE_WORKERS: '0', BRIDGE_STATE_DIR: state, BRIDGE_TRASH_DIR: join(state, 'trash'), BRIDGE_AGENTS: '0' },
})
children.push(bridge)
let bridgeLog = ''
bridge.stdout.on('data', (d) => (bridgeLog += d))
bridge.stderr.on('data', (d) => (bridgeLog += d))
const B = `http://127.0.0.1:${PORT}`
const api = async (method, path, body) => {
  const r = await fetch(B + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return r.json()
}
for (let i = 0; i < 50; i++) {
  if (await fetch(B + '/healthz').then((r) => r.ok, () => false)) break
  await sleep(200)
}
const ws = join(work, 'demo-app')
mkdirSync(join(ws, 'src'), { recursive: true })
mkdirSync(join(ws, '.vscode'), { recursive: true })
writeFileSync(join(ws, 'README.md'), '# demo-app\n\nline three\nline four\n')
writeFileSync(join(ws, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['src'] }))
writeFileSync(join(ws, 'src', 'bad.ts'), 'export const count: number = "three"\n')
const marker = join(work, 'task-ran.txt')
writeFileSync(join(ws, '.vscode', 'tasks.json'), JSON.stringify({
  version: '2.0.0',
  tasks: [
    { label: 'scinco-build', type: 'shell', command: 'echo build' },
    { label: 'scinco-test', type: 'shell', command: `echo ran > "${marker}"` },
  ],
}, null, 1))
const code = (await api('POST', '/pair', {})).code
const ready = join(work, 'ready.json')
const done = join(work, 'done')
const report = join(work, 'report.json')

// ── 4. the glasses' side, while VS Code runs ──
async function drive() {
  for (let i = 0; i < 600 && !existsSync(ready); i++) await sleep(100)
  check('runner paired the installed extension (scinco.connectWith)', existsSync(ready) && JSON.parse(readFileSync(ready, 'utf8')).paired)
  let ed = null
  for (let i = 0; i < 120; i++) {
    ed = (await api('GET', '/editors')).editors?.find((e) => e.connected)
    if (ed?.diagnostics?.errors) break
    await sleep(500)
  }
  check('editor registered with the bridge (GET /editors)', ed?.connected && ed.app === (codium ? 'vscodium' : 'vscode') && ed.workspace?.[0] === ws, ed ? `${ed.name} · ${ed.app} · ${ed.workspace}` : 'none')
  check('problem counts pushed (TypeScript error in bad.ts)', ed?.diagnostics?.errors >= 1, JSON.stringify(ed?.diagnostics))
  const cmd = (action, a = {}) => api('POST', '/editors/command', { editor: ed?.id, action, args: a })
  const probs = await cmd('diagnostics')
  const bad = probs.result?.items?.find((d) => d.path.endsWith('bad.ts'))
  check('problems list has the real error with file:line', bad?.severity === 'error' && bad.line === 1, bad ? `${bad.line}: ${bad.message}` : JSON.stringify(probs))
  const files = await cmd('files')
  const names = (files.result?.files ?? []).map((f) => f.path.split('/').pop())
  check('open files are the editor tabs', names.includes('bad.ts') && names.includes('README.md'), names.join(', '))
  const tasks = await cmd('tasks')
  check('tasks come from tasks.json', ['scinco-build', 'scinco-test'].every((t) => tasks.result?.tasks?.includes(t)), (tasks.result?.tasks ?? []).join(', '))
  const ran = await cmd('task', { name: 'scinco-test' })
  for (let i = 0; i < 60 && !existsSync(marker); i++) await sleep(250)
  check('running a task from the glasses runs it', ran.ok && existsSync(marker))
  const opened = await cmd('open', { path: join(ws, 'README.md'), line: 3 })
  await sleep(800)
  const after = await cmd('files')
  check('open file at a line makes it the active tab', opened.ok && after.result?.files?.find((f) => f.active)?.path.endsWith('README.md'))
  const note = 'Hello from the glasses ' + Date.now()
  const shown = await cmd('notify', { text: note })
  await sleep(1500)
  mkdirSync(join(repo, 'shots'), { recursive: true })
  const shot = join(repo, 'shots', codium ? 'vscodium-e2e-notify.png' : 'vscode-e2e-notify.png')
  const grab = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'x11grab', '-video_size', '1600x1000', '-i', DISPLAY, '-frames:v', '1', shot], { env })
  check('notify accepted by the editor', shown.ok && shown.result?.shown, grab.status === 0 ? `screenshot ${shot.slice(repo.length + 1)}` : 'no screenshot')
  // The glasses' editor screen, rendered by the plugin from these real answers.
  const { render, buttons } = await import(join(repo, 'plugin', 'src', 'screens.ts'))
  const base = { connected: true, bots: [], bot: { id: 'glass', name: 'Glass' }, botFocus: 0, sessions: [], listFocus: 0, focus: 0, page: 0, armed: false, reply: '', active: false, levels: [], heard: '' }
  const editors = (await api('GET', '/editors')).editors
  const menu = render({ ...base, screen: 'editor', editors, editor: { id: ed?.id, mode: 'menu' } })
  const menuText = menu.boxes.map((b) => b.text).join('\n')
  const items = (probs.result?.items ?? []).map((d) => ({ label: `${d.severity === 'error' ? '✕' : '!'} ${d.path.split('/').pop()}:${d.line}`, detail: d.message, action: 'open', args: { path: d.path, line: d.line } }))
  const list = { ...base, screen: 'editor', editors, editor: { id: ed?.id, mode: 'problems', items } }
  const listText = render(list).boxes.map((b) => b.text).join('\n')
  check('glasses editor screen shows the real counts and problems', /오류 [1-9]/.test(menuText) && /demo-app/.test(menuText) && /bad\.ts:1/.test(listText) && buttons(list).length === items.length + 1,
    menuText.split('\n').filter((l) => /오류|파일|폴더/.test(l)).join(' | '))
  writeFileSync(join(work, 'glasses-editor.txt'), `${menuText}\n----\n${listText}\n`)
  return note
}

let note = null
const driving = drive().then((n) => (note = n), (err) => check('driver', false, String(err))).finally(() => writeFileSync(done, '1'))
try {
  await runTests({
    vscodeExecutablePath: vscodeExe,
    extensionDevelopmentPath: join(here, 'runner'),
    extensionTestsPath: join(here, 'runner', 'index.js'),
    launchArgs: [ws, '--extensions-dir', extDir, '--user-data-dir', userDir, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--no-sandbox'],
    extensionTestsEnv: { SCINCO_URL: B, SCINCO_CODE: code, SCINCO_READY: ready, SCINCO_DONE: done, SCINCO_REPORT: report },
  })
} catch (err) {
  check('VS Code run', false, String(err))
}
await driving
const rep = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : {}
check('the notification reached the editor (extension record)', note && rep.notifications?.some((n) => n.text.includes(note)), JSON.stringify(rep.notifications?.at(-1)))
check('editor is on README.md line 3 after "open"', rep.activeFile?.endsWith('README.md') && rep.activeLine === 3, `${rep.activeFile}:${rep.activeLine}`)
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed${keep ? `  (kept ${work})` : ''}`)
if (failed.length) console.log('bridge log tail:\n' + bridgeLog.split('\n').slice(-15).join('\n'))
process.exit(failed.length ? 1 : 0)
