// What Windows does differently, in one place. On macOS and Linux every function here is the plain
// Node call it replaces.
//
//  - npm installs CLIs as `claude.cmd`, which Node cannot spawn. commandLine() finds the command on PATH
//    (never in the project folder, where Windows would look first) and, for npm's own .cmd files, runs the
//    program behind them, so no cmd.exe re-reads the arguments and stopping the process stops the program.
//  - Every child gets windowsHide: the bridge has no console, so each `orca` call would flash a window.
//  - Ending a process does not end its children (killTree), and a file that is open for a moment in
//    another program cannot be replaced (replaceFile).
//  - Unix socket paths do not exist; the admin socket is a named pipe.

import { execFile, spawn, spawnSync, type ChildProcess, type ExecFileOptions, type SpawnOptions } from 'node:child_process'
import { readFileSync, renameSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

export const WIN = process.platform === 'win32'

export interface CommandLine {
  file: string
  args: string[]
  options: { windowsHide?: boolean; windowsVerbatimArguments?: boolean }
}

const isFile = (p: string) => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

const envOf = (env: NodeJS.ProcessEnv, name: string) => env[name] ?? env[Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase()) ?? '']

/** Windows: the file `cmd` means, from PATH and PATHEXT (or as a path with the extension left out). */
export function findWindowsCommand(cmd: string, extraPath: string[] = [], env: NodeJS.ProcessEnv = process.env): string | null {
  const exts = (envOf(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase())
  const known = [...exts, '.js', '.mjs', '.cjs']
  const named = (base: string) => {
    if (known.includes(extname(base).toLowerCase()) && isFile(base)) return base
    const ext = exts.find((e) => isFile(base + e))
    return ext ? base + ext : null
  }
  if (/[\\/]/.test(cmd)) return named(resolve(cmd))
  for (const dir of [...extraPath, ...(envOf(env, 'PATH') ?? '').split(';')]) {
    const d = dir.trim().replace(/^"(.*)"$/, '$1')
    const hit = d && isAbsolute(d) ? named(join(d, cmd)) : null
    if (hit) return hit
  }
  return null
}

/** The program and fixed arguments behind one of npm's .cmd files, or null for any other batch file. */
export function npmShim(file: string): { target: string; args: string[] } | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const m = /^.*?"%(?:_prog%|~?dp0%?\\node\.exe)"\s+((?:--?[\w=.-]+\s+)*)"%(?:dp0%|~dp0)\\?([^"%]+)"\s+%\*\s*$/m.exec(text)
    ?? /^()\s*@?"%(?:dp0%|~dp0)\\?([^"%]+\.exe)"\s+%\*\s*$/im.exec(text)
  if (!m) return null
  const target = join(dirname(file), m[2])
  return isFile(target) ? { target, args: m[1].split(/\s+/).filter(Boolean) } : null
}

/** One argument for a batch file: quoted for the program, then escaped twice for cmd.exe (the file re-reads %*). */
function batchArg(a: string): string {
  if (/[\r\n]/.test(a)) throw new Error('a batch file cannot take an argument with a line break')
  const quoted = `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`
  const caret = (s: string) => s.replace(/[()\][%!^"`<>&|;, *?]/g, '^$&')
  return caret(caret(quoted))
}

/** How to start `bin`: on Windows through PATH, PATHEXT, npm's .cmd files and scripts; elsewhere as given. */
export function commandLine(bin: string, args: string[], env: NodeJS.ProcessEnv = process.env): CommandLine {
  if (!WIN) return { file: bin, args, options: {} }
  const options = { windowsHide: true }
  const system = join(envOf(env, 'SystemRoot') || 'C:\\Windows', 'System32')
  const found = findWindowsCommand(bin, [], env)
  // Not found: a path that cannot exist, because a bare name would still be looked up in the project folder.
  if (!found) return { file: /[\\/]/.test(bin) ? resolve(bin) : join(system, `${basename(bin)}.exe`), args, options }
  const node = () => findWindowsCommand('node', [], env) ?? process.execPath
  const ext = extname(found).toLowerCase()
  if (['.js', '.mjs', '.cjs'].includes(ext)) return { file: process.execPath, args: [found, ...args], options }
  if (ext !== '.cmd' && ext !== '.bat') return { file: found, args, options }
  const shim = npmShim(found)
  if (shim) {
    return /\.exe$/i.test(shim.target)
      ? { file: shim.target, args: [...shim.args, ...args], options }
      : { file: node(), args: [...shim.args, shim.target, ...args], options }
  }
  const line = [found.replace(/[()\][%!^"`<>&|;, *?]/g, '^$&'), ...args.map(batchArg)].join(' ')
  return { file: join(system, 'cmd.exe'), args: ['/d', '/s', '/c', `"${line}"`], options: { ...options, windowsVerbatimArguments: true } }
}

type Done = (err: (Error & { code?: number | string | null }) | null, stdout: string, stderr: string) => void

/** execFile with `bin` found the way the system's shell would. */
export function execCommand(bin: string, args: string[], opts: ExecFileOptions, done: Done): void {
  let c: CommandLine
  try {
    c = commandLine(bin, args, opts.env)
  } catch (err) {
    return done(err as Error, '', '')
  }
  execFile(c.file, c.args, { ...opts, ...c.options }, (err, out, stderr) => done(err, String(out), String(stderr)))
}

/** The same as a promise (rejects like promisify(execFile)). */
export async function runCommand(bin: string, args: string[], opts: ExecFileOptions & { encoding?: BufferEncoding | 'buffer' } = {}) {
  const c = commandLine(bin, args, opts.env)
  return (await promisify(execFile)(c.file, c.args, { ...opts, ...c.options } as ExecFileOptions)) as { stdout: string; stderr: string }
}

export function spawnCommand(bin: string, args: string[], opts: SpawnOptions): ChildProcess {
  const c = commandLine(bin, args, opts.env)
  return spawn(c.file, c.args, { ...opts, ...c.options })
}

/** Windows: ends a process and everything it started. */
export function killTree(pid: number | undefined): void {
  if (!pid) return
  spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
}

/** rename over `file`; on Windows again for a moment while another program (a virus scanner, the CLI) has it open. */
export function replaceFile(tmp: string, file: string): void {
  for (let i = 0; ; i++) {
    try {
      return renameSync(tmp, file)
    } catch (err) {
      if (!WIN || i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (i + 1))
    }
  }
}

/** A named pipe: no file to remove before listening and no file mode to set. */
export const isPipe = (p: string) => WIN && /^\\\\[.?]\\pipe\\/i.test(p)

/** The same folder: Windows ignores case, and Orca writes C:/a/b where Node writes C:\a\b. */
export function samePath(a: string, b: string): boolean {
  if (!WIN) return a === b
  const n = (p: string) => p.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
  return n(a) === n(b)
}
