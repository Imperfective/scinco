// Optional: when the bridge knows the project directory (BRIDGE_WORKDIR), read the real
// changed files and diff lines from git instead of trusting what the backend narrated.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { TurnFacts } from './types.ts'

const run = promisify(execFile)

export async function gitFacts(dir: string, maxDiffLines = 5): Promise<TurnFacts> {
  const git = (...args: string[]) => run('git', ['-C', dir, ...args], { maxBuffer: 4 << 20 }).then((r) => r.stdout)
  const names = (await git('diff', '--name-only', 'HEAD')).split('\n').filter(Boolean)
  const untracked = (await git('ls-files', '--others', '--exclude-standard')).split('\n').filter(Boolean)
  const patch = await git('diff', '-U0', '--no-color', 'HEAD')
  const diff = patch
    .split('\n')
    .filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l) && l.trim().length > 1)
    .slice(0, maxDiffLines)
  return { changedFiles: [...names, ...untracked], diff }
}
