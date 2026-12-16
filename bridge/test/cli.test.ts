// The `scinco` command on a PC that misses something: no Orca, no voice install (no qrcode module).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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

function run(pc: Pc, args: string[], lang = 'en') {
  return new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
    const env = { HOME: pc.home, PATH: pc.bin, SCINCO_CONFIG: pc.conf, SCINCO_DATA: pc.data, SCINCO_BOTS: join(pc.home, 'bots'), SCINCO_LANG: lang, ...(WIN ? { USERPROFILE: pc.home, LOCALAPPDATA: join(pc.home, 'local'), SystemRoot: process.env.SystemRoot } : {}), ...pc.env }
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
