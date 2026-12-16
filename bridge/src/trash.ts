// "봇 삭제" (0.7.1) does not remove a bot's files right away: its home folder and its state files
// move to <trash>/<bot>-<timestamp>/ and stay 7 days, so a mistake can be undone by hand
// (move the folder back, then "+ 새 봇" with the same name … or copy what you need).

import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { WIN } from './platform.ts'

export const TRASH_KEEP_MS = 7 * 24 * 3600_000

function move(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (err) {
    // Another file system: copy, then remove.
    const code = (err as NodeJS.ErrnoException).code ?? ''
    // Windows does not move a folder some program still uses (a chat that is just closing).
    const inUse = WIN && ['EPERM', 'EACCES', 'EBUSY'].includes(code)
    if (code !== 'EXDEV' && !inUse) throw err
    cpSync(from, to, { recursive: true, preserveTimestamps: true })
    rmSync(from, { recursive: true, force: true, ...(inUse ? { maxRetries: 10, retryDelay: 200 } : {}) })
  }
}

/** Moves `paths` (those that exist) into a new <root>/<name>-<stamp>/ and returns it. */
export function moveToTrash(root: string, name: string, paths: string[], note: string, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const dir = join(root, `${name.replace(/[^\w.-]+/g, '_')}-${stamp}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const moved: string[] = []
  for (const p of paths) {
    if (!p || !existsSync(p)) continue
    let to = join(dir, basename(p))
    for (let n = 2; existsSync(to); n++) to = join(dir, `${basename(p)}.${n}`)
    move(p, to)
    moved.push(`${basename(to)} <- ${p}`)
  }
  writeFileSync(join(dir, 'RESTORE.txt'), `${note}\n\n${moved.join('\n')}\n\n되돌리기: 위 경로로 다시 옮기면 됩니다. ${new Date(now.getTime() + TRASH_KEEP_MS).toISOString().slice(0, 10)} 뒤에 자동으로 지워집니다.\n`)
  return dir
}

/** Removes trash entries older than `keepMs` (by the folder's own time). */
export function purgeTrash(root: string, keepMs = TRASH_KEEP_MS, now = Date.now()): string[] {
  if (!existsSync(root)) return []
  const gone: string[] = []
  for (const name of readdirSync(root)) {
    const p = join(root, name)
    const st = statSync(p, { throwIfNoEntry: false })
    if (!st || now - st.mtimeMs < keepMs) continue
    rmSync(p, { recursive: true, force: true })
    gone.push(name)
  }
  return gone
}
