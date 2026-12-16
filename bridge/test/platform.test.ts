// Windows: finding and starting commands the way npm installs them, folders, pipes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { commandLine, findWindowsCommand, isPipe, killTree, npmShim, replaceFile, runCommand, samePath, spawnCommand, WIN } from '../src/platform.ts'

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'scinco plat-')))
const ECHO = 'process.stdout.write(JSON.stringify(process.argv.slice(2)))'
/** The .cmd file npm's cmd-shim writes for a script. */
const shim = (target: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`
const NASTY = ['plain', 'two words', 'a"b', 'back\\slash\\', 'a & calc', '%PATH%', '^caret^', '(x)|<y>', '한글 말', '', '!x!', "it's"]

test('npm .cmd files: the program behind them is found, other batch files are not guessed', () => {
  const dir = tmp()
  mkdirSync(join(dir, 'node_modules', 'x', 'bin'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'x', 'bin', 'x.js'), ECHO)
  writeFileSync(join(dir, 'node_modules', 'x', 'bin', 'y.exe'), '')
  writeFileSync(join(dir, 'x.cmd'), shim('node_modules\\x\\bin\\x.js'))
  writeFileSync(join(dir, 'y.cmd'), '@ECHO off\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\x\\bin\\y.exe"   %*\r\n')
  writeFileSync(join(dir, 'other.cmd'), '@echo off\r\necho hello %*\r\n')
  writeFileSync(join(dir, 'gone.cmd'), shim('node_modules\\gone.js'))
  if (WIN) {
    assert.equal(npmShim(join(dir, 'x.cmd'))?.target, join(dir, 'node_modules', 'x', 'bin', 'x.js'))
    assert.equal(npmShim(join(dir, 'y.cmd'))?.target, join(dir, 'node_modules', 'x', 'bin', 'y.exe'))
  }
  assert.equal(npmShim(join(dir, 'other.cmd')), null)
  assert.equal(npmShim(join(dir, 'gone.cmd')), null)
})

test('macOS and Linux: commands are started exactly as given', { skip: WIN }, () => {
  assert.deepEqual(commandLine('claude', ['-p', 'a b']), { file: 'claude', args: ['-p', 'a b'], options: {} })
  assert.equal(samePath('/a/B', '/a/b'), false)
  assert.equal(isPipe('\\\\.\\pipe\\x'), false)
})

test('Windows: commands from PATH, never from the project folder; arguments arrive unchanged', { skip: !WIN }, async () => {
  const dir = tmp()
  const bin = join(dir, 'bin')
  mkdirSync(join(bin, 'lib'), { recursive: true })
  writeFileSync(join(bin, 'lib', 'echo.js'), ECHO)
  writeFileSync(join(bin, 'viashim.cmd'), shim('lib\\echo.js'))
  writeFileSync(join(bin, 'viacmd.cmd'), `@echo off\r\nrem a batch file of its own\r\n"${process.execPath}" "%~dp0lib\\echo.js" %*\r\n`)
  writeFileSync(join(dir, 'planted.cmd'), '@echo planted\r\n')
  const env = { ...process.env, PATH: `${bin};${process.env.PATH}` }
  for (const cmd of ['viashim', 'viacmd', join(bin, 'viacmd.cmd'), join(bin, 'lib', 'echo.js')]) {
    const r = await runCommand(cmd, NASTY, { env, cwd: dir })
    assert.deepEqual(JSON.parse(r.stdout), NASTY, cmd)
  }
  assert.equal(findWindowsCommand('viashim', [], env), join(bin, 'viashim.cmd'))
  await assert.rejects(runCommand('planted', [], { env, cwd: dir }), /ENOENT/)
  await assert.rejects(runCommand('viacmd', ['two\nlines'], { env, cwd: dir }), /line break/)
})

test('Windows: ending a process ends what it started', { skip: !WIN }, async () => {
  const dir = tmp()
  writeFileSync(join(dir, 'p.mjs'), `import { spawn } from 'node:child_process'\nconst c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' })\nconsole.log(c.pid)\nsetInterval(() => {}, 1e3)\n`)
  const p = spawnCommand(join(dir, 'p.mjs'), [], { stdio: ['ignore', 'pipe', 'inherit'] })
  const grandchild = Number(await new Promise((r) => p.stdout!.once('data', (d) => r(String(d)))))
  const gone = new Promise((r) => p.once('exit', r))
  killTree(p.pid)
  await gone
  await new Promise((r) => setTimeout(r, 200))
  assert.throws(() => process.kill(grandchild, 0))
})

test('Windows: the same folder in either spelling; pipes are no files', { skip: !WIN }, () => {
  assert.ok(samePath('C:/Users/me/Scinco', 'c:\\users\\me\\Scinco\\'))
  assert.ok(!samePath('C:/Users/me/Scinco', 'C:\\Users\\me\\Scinco2'))
  assert.ok(isPipe('\\\\.\\pipe\\scinco-x') && !isPipe('C:\\x\\admin.sock'))
})

test('replaceFile replaces; an error that is not "in use" is reported at once', () => {
  const f = join(tmp(), 'a.json')
  writeFileSync(f, 'old')
  writeFileSync(f + '.tmp', 'new')
  const h = openSync(f, 'r')
  closeSync(h)
  replaceFile(f + '.tmp', f)
  assert.equal(readFileSync(f, 'utf8'), 'new')
  assert.throws(() => replaceFile(f + '.none', f), /ENOENT/)
  assert.ok(dirname(f))
})
