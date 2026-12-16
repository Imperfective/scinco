// Where Continuity keeps its local state, the repo's own description (scinco.json) and the keys.
//
// Keys (owner decision 2026-12-16: encryption on by default):
// - At connect, a fresh age X25519 identity is made for the repo. Its public half (recipient) goes
//   into scinco.json; every content file is encrypted to it, so the bridge writes without any secret.
// - The identity itself is stored in the repo as keys/identity.age, encrypted with the user's
//   passphrase (age scrypt). Restore = passphrase → identity → files.
// - The identity string (AGE-SECRET-KEY-1…) is also shown once as the recovery code. Either one
//   opens the repo; losing both loses the records (Scinco cannot help, by design).

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { decrypt, encrypt, generateIdentity, recipientOf } from './age.ts'

export const FORMAT = 1

/** scinco.json at the repo root (plain text: no content, only how to read the rest). */
export interface RepoInfo {
  format: number
  app: string
  created: string
  encryption: 'age-x25519'
  recipient: string
  retentionDays: number
}

/** <stateDir>/continuity/config.json (local to this PC). */
export interface ContinuityConfig {
  /** `owner/name` on GitHub, or a git URL / local path for other stores. */
  repo: string
  remote: string
  recipient: string
  pcId: string
  pcName: string
  /** Where the token comes from: the device-flow file (default) or `gh auth token` (developer setups). */
  tokenFrom?: 'file' | 'gh' | 'env'
  /** Extra redaction patterns (regex sources). */
  redact?: string[]
  /** Debounce after a change (ms). */
  debounceMs?: number
}

export const paths = (stateDir: string) => {
  const root = join(stateDir, 'continuity')
  return {
    root,
    config: join(root, 'config.json'),
    token: join(root, 'github.json'),
    repo: join(root, 'repo'),
    state: join(root, 'state.json'),
    plain: join(root, 'plain'),
    quarantine: join(root, 'quarantine'),
    status: join(root, 'status.json'),
    primes: join(root, 'pending-primes.json'),
  }
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : fallback
  } catch {
    return fallback
  }
}

export function writeJson(file: string, value: unknown, mode = 0o600): void {
  writeFileSync(file + '.tmp', JSON.stringify(value, null, 1) + '\n', { mode })
  renameSync(file + '.tmp', file)
}

export function loadConfig(stateDir: string): ContinuityConfig | null {
  return readJson<ContinuityConfig | null>(paths(stateDir).config, null)
}

export function saveConfig(stateDir: string, c: ContinuityConfig): void {
  mkdirSync(paths(stateDir).root, { recursive: true, mode: 0o700 })
  writeJson(paths(stateDir).config, c)
}

export const newPcId = () => randomBytes(4).toString('hex')
export const defaultPcName = () => hostname().replace(/\.local$/, '').slice(0, 40)

/** The token for git and the GitHub API, by the configured source. */
export function tokenSource(stateDir: string, from: ContinuityConfig['tokenFrom'] = 'file'): () => Promise<string | undefined> {
  return async () => {
    if (from === 'env' || process.env.SCINCO_GITHUB_TOKEN) return process.env.SCINCO_GITHUB_TOKEN
    if (from === 'gh') {
      // Services often run without ~/.local/bin on PATH: try GH_BIN, then gh on PATH, then ~/.local/bin/gh.
      for (const bin of [process.env.GH_BIN, 'gh', join(homedir(), '.local', 'bin', 'gh')].filter(Boolean) as string[]) {
        const r = await promisify(execFile)(bin, ['auth', 'token']).catch(() => null)
        if (r?.stdout.trim()) return r.stdout.trim()
      }
      return undefined
    }
    const t = readJson<{ access_token?: string } | null>(paths(stateDir).token, null)
    return t?.access_token
  }
}

// ---------- keys ----------

export interface NewKeys { identity: string; recipient: string; identityFile: Buffer }

/** A new repo identity, its passphrase-wrapped copy and the recovery code (= the identity). */
export function makeKeys(passphrase: string, logN = 18): NewKeys {
  checkPassphrase(passphrase)
  const { identity, recipient } = generateIdentity()
  return { identity, recipient, identityFile: encrypt(identity + '\n', [{ passphrase, logN }]) }
}

export function checkPassphrase(p: string): void {
  if (p.length < 10) throw new Error('passphrase: at least 10 characters')
}

/** Opens the repo's identity with a passphrase or a recovery code (AGE-SECRET-KEY-1…). */
export function unlock(repoDir: string, secret: string): string {
  const info = readJson<RepoInfo | null>(join(repoDir, 'scinco.json'), null)
  if (!info) throw new Error('not a Scinco memory repo (no scinco.json)')
  const s = secret.trim()
  let identity: string
  if (/^AGE-SECRET-KEY-1/i.test(s)) identity = s.toUpperCase()
  else identity = decrypt(readFileSync(join(repoDir, 'keys', 'identity.age')), [{ passphrase: s }]).toString('utf8').trim()
  if (recipientOf(identity) !== info.recipient) throw new Error('this key does not belong to this repo')
  return identity
}
