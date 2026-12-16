// The local clone of the memory repo and the git commands around it. The token never touches
// .git/config or the remote URL: git asks GIT_ASKPASS, which reads it from the environment of
// that one command.

import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runCommand as run, WIN } from '../platform.ts'

/** Git for Windows may be set to change line ends on checkout and to refuse paths over 260 characters. */
const WINDOWS = WIN ? ['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true'] : []

export interface GitStoreOptions {
  /** The clone (created when missing). */
  dir: string
  /** `https://github.com/<owner>/<repo>.git`, a local bare repo path, or '' for local only. */
  remote: string
  /** Returns the token for https remotes (called per command, so refreshed tokens are picked up). */
  token?: () => Promise<string | undefined>
  /** Where the askpass helper is written (default: next to the clone). */
  helperDir?: string
  branch?: string
  /** Names the copy kept when two PCs changed the same file (`MEMORY.conflict-<tag>.md.age`). */
  conflictTag?: string
}

export class GitStore {
  readonly dir: string
  private readonly branch: string
  private readonly askpass: string
  private readonly o: GitStoreOptions

  constructor(o: GitStoreOptions) {
    this.o = o
    this.dir = o.dir
    this.branch = o.branch ?? 'main'
    const hd = o.helperDir ?? join(o.dir, '..')
    mkdirSync(hd, { recursive: true, mode: 0o700 })
    this.askpass = join(hd, 'askpass.sh')
    if (!existsSync(this.askpass)) {
      writeFileSync(this.askpass, '#!/bin/sh\ncase "$1" in Username*) echo x-access-token ;; *) printf %s "$SCINCO_GIT_TOKEN" ;; esac\n', { mode: 0o700 })
      chmodSync(this.askpass, 0o700)
    }
  }

  async git(args: string[], cwd = this.dir): Promise<string> {
    const token = /^https:/.test(this.o.remote) ? await this.o.token?.() : undefined
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: this.askpass,
      SCINCO_GIT_TOKEN: token ?? '',
      // Commits are the tool's, not the user's: no name or e-mail from their git config.
      GIT_AUTHOR_NAME: 'Scinco', GIT_AUTHOR_EMAIL: 'noreply@scinco.dev',
      GIT_COMMITTER_NAME: 'Scinco', GIT_COMMITTER_EMAIL: 'noreply@scinco.dev',
      GIT_CONFIG_NOSYSTEM: '1',
    }
    const r = await run('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null', ...WINDOWS, ...args], { cwd, env, maxBuffer: 64 << 20 })
    return r.stdout
  }

  /** Clones (shallow) or initialises the repo; true when it already had commits. */
  async open(): Promise<boolean> {
    if (existsSync(join(this.dir, '.git'))) return true
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    if (this.o.remote) {
      try {
        await this.git(['clone', '--depth', '1', '--branch', this.branch, this.o.remote, this.dir], join(this.dir, '..'))
        return true
      } catch (err) {
        // An empty repo has no branch to clone: start one locally and push it later.
        if (!/not found in upstream|Remote branch .* not found|empty repository/i.test(String(err))) throw err
      }
    }
    await this.git(['init', '-q', '-b', this.branch])
    if (this.o.remote) await this.git(['remote', 'add', 'origin', this.o.remote])
    return false
  }

  /** Stages everything; commits when something changed. Returns the new commit or null. */
  async commit(message: string): Promise<string | null> {
    await this.git(['add', '-A'])
    const status = await this.git(['status', '--porcelain'])
    if (!status.trim()) return null
    await this.git(['commit', '-q', '-m', message])
    return (await this.git(['rev-parse', 'HEAD'])).trim()
  }

  /** fetch + rebase + push, retried: other PCs write other files, so a rebase is always clean. */
  async push(tries = 3): Promise<void> {
    if (!this.o.remote) return
    for (let i = 0; ; i++) {
      try {
        const remoteHas = (await this.git(['ls-remote', '--heads', 'origin', this.branch])).trim() !== ''
        if (remoteHas) {
          await this.git(['fetch', '-q', '--depth', '50', 'origin', this.branch])
          await this.rebase()
        }
        await this.git(['push', '-q', 'origin', `HEAD:${this.branch}`])
        return
      } catch (err) {
        if (i + 1 >= tries) throw err
        await new Promise((r) => setTimeout(r, 1000 * 2 ** i))
      }
    }
  }

  /** Files the last rebase had to keep twice (both PCs changed them). */
  conflicts: string[] = []

  /**
   * Rebases onto the remote. Per-PC files never collide; a shared file both PCs changed (a bot's
   * MEMORY.md) keeps the remote version and ours next to it as `<name>.conflict-<tag>.<ext>.age`,
   * so no memory is dropped silently.
   */
  private async rebase(): Promise<void> {
    try {
      await this.git(['rebase', '-q', `origin/${this.branch}`])
      return
    } catch (err) {
      for (let round = 0; round < 50; round++) {
        const files = (await this.git(['diff', '--name-only', '--diff-filter=U']).catch(() => '')).trim().split('\n').filter(Boolean)
        if (!files.length) {
          await this.git(['rebase', '--abort']).catch(() => {})
          throw err
        }
        for (const f of files) {
          // During a rebase "theirs" (stage 3) is our own commit, "ours" (stage 2) is the remote.
          const mine = await this.gitRaw(['show', `:3:${f}`]).catch(() => null)
          await this.git(['checkout', '--ours', '--', f]).catch(async () => { await this.git(['rm', '-q', '--', f]) })
          if (mine && !f.endsWith('lease.json')) {
            const copy = conflictName(f, this.o.conflictTag ?? 'pc')
            mkdirSync(dirname(join(this.dir, copy)), { recursive: true })
            writeFileSync(join(this.dir, copy), mine)
            await this.git(['add', '--', copy])
            this.conflicts.push(f)
          }
          await this.git(['add', '--', f]).catch(() => {})
        }
        try {
          await this.git(['-c', 'core.editor=true', 'rebase', '--continue'])
          return
        } catch { /* next commit of the rebase may conflict too */ }
      }
      await this.git(['rebase', '--abort']).catch(() => {})
      throw err
    }
  }

  private async gitRaw(args: string[]): Promise<Buffer> {
    const r = await run('git', args, { cwd: this.dir, encoding: 'buffer', maxBuffer: 64 << 20 })
    return r.stdout as unknown as Buffer
  }

  async pull(): Promise<void> {
    if (!this.o.remote) return
    if ((await this.git(['ls-remote', '--heads', 'origin', this.branch])).trim() === '') return
    await this.git(['fetch', '-q', '--depth', '50', 'origin', this.branch])
    const local = (await this.git(['rev-parse', '--verify', '-q', 'HEAD']).catch(() => '')).trim()
    if (!local) await this.git(['reset', '-q', '--hard', `origin/${this.branch}`])
    else await this.rebase()
  }

  async head(): Promise<string> {
    return (await this.git(['rev-parse', 'HEAD']).catch(() => '')).trim()
  }
}

/** `bots/x/home/MEMORY.md.age` → `bots/x/home/MEMORY.conflict-<tag>.md.age`. */
export function conflictName(file: string, tag: string): string {
  const m = /^(.*?)((?:\.[A-Za-z0-9]+)?\.age)$/.exec(file)
  const [stem, ext] = m ? [m[1], m[2]] : [file, '']
  return `${stem}.conflict-${tag.replace(/[^A-Za-z0-9-]/g, '')}${ext}`
}
