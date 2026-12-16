// GitHub for Continuity: the device flow of the Scinco GitHub App (user access token, no client
// secret, no Scinco server), creating the user's private memory repo, and adding it to the app's
// installation so the token can reach only that repo. Owner decision (2026-12-16): records live
// only in the user's own account; the app identity may be Scinco's, its access is one repo.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FORMAT, type RepoInfo, paths, readJson, writeJson } from './config.ts'

const API = 'https://api.github.com'
const ua = { 'User-Agent': 'scinco-continuity', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }

export interface DeviceCode { device_code: string; user_code: string; verification_uri: string; expires_in: number; interval: number }
export interface UserToken { access_token: string; refresh_token?: string; expires_in?: number; refresh_token_expires_in?: number; token_type: string; obtained_at?: number }

export async function startDeviceFlow(clientId: string): Promise<DeviceCode> {
  const r = await fetch('https://github.com/login/device/code', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId }),
  })
  const j = (await r.json()) as DeviceCode & { error?: string }
  if (!r.ok || j.error) throw new Error(`device flow: ${j.error ?? r.status}`)
  return j
}

/** Polls until the user approves (or the code expires). */
export async function waitForToken(clientId: string, code: DeviceCode, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<UserToken> {
  let interval = Math.max(5, code.interval) * 1000
  const until = Date.now() + code.expires_in * 1000
  while (Date.now() < until) {
    await sleep(interval)
    const r = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, device_code: code.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
    })
    const j = (await r.json()) as UserToken & { error?: string }
    if (j.access_token) return { ...j, obtained_at: Date.now() }
    if (j.error === 'slow_down') interval += 5000
    else if (j.error !== 'authorization_pending') throw new Error(`device flow: ${j.error}`)
  }
  throw new Error('device flow: the code expired')
}

/** Refreshes an expiring user token (8 h) with its refresh token (6 months). */
export async function refreshToken(clientId: string, t: UserToken): Promise<UserToken> {
  if (!t.refresh_token) return t
  const r = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, grant_type: 'refresh_token', refresh_token: t.refresh_token }),
  })
  const j = (await r.json()) as UserToken & { error?: string }
  if (!j.access_token) throw new Error(`token refresh: ${j.error ?? r.status}`)
  return { ...j, obtained_at: Date.now() }
}

export function saveToken(stateDir: string, t: UserToken): void {
  mkdirSync(paths(stateDir).root, { recursive: true, mode: 0o700 })
  writeJson(paths(stateDir).token, t)
}

/** The stored token, refreshed when it is within 10 minutes of expiring. */
export async function currentToken(stateDir: string, clientId: string): Promise<string | undefined> {
  const t = readJson<UserToken | null>(paths(stateDir).token, null)
  if (!t) return undefined
  if (t.expires_in && t.obtained_at && Date.now() > t.obtained_at + (t.expires_in - 600) * 1000) {
    const fresh = await refreshToken(clientId, t)
    saveToken(stateDir, fresh)
    return fresh.access_token
  }
  return t.access_token
}

export async function api<T>(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(API + path, {
    method, headers: { ...ua, Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await r.text()
  return { status: r.status, data: (text ? JSON.parse(text) : null) as T }
}

export interface Repo { id: number; full_name: string; private: boolean; clone_url: string; owner: { login: string } }

/** Finds or creates the private memory repo in the user's own account. */
export async function ensureRepo(token: string, name: string): Promise<{ repo: Repo; created: boolean }> {
  const me = await api<{ login: string }>(token, 'GET', '/user')
  if (me.status !== 200) throw new Error(`GitHub /user: ${me.status}`)
  const existing = await api<Repo>(token, 'GET', `/repos/${me.data.login}/${name}`)
  if (existing.status === 200) {
    if (!existing.data.private) throw new Error(`${existing.data.full_name} is public: refusing to write records there`)
    return { repo: existing.data, created: false }
  }
  const made = await api<Repo & { message?: string }>(token, 'POST', '/user/repos', {
    name, private: true, description: 'Scinco memory (encrypted). Created by Scinco on your request.', auto_init: false, has_issues: false, has_wiki: false, has_projects: false,
  })
  if (made.status !== 201) throw new Error(`create repo: ${made.status} ${made.data?.message ?? ''}`)
  return { repo: made.data, created: true }
}

/** Adds the repo to the user's installation of the app (repository_selection "selected"). */
export async function addToInstallation(token: string, repoId: number): Promise<{ installationId?: number; status: number }> {
  const list = await api<{ installations: { id: number; repository_selection: string }[] }>(token, 'GET', '/user/installations')
  const inst = list.data?.installations?.[0]
  if (!inst) return { status: 404 }
  if (inst.repository_selection === 'all') return { installationId: inst.id, status: 204 }
  // Spike 2026-12-16: a repo the user token creates is added to a "selected" installation by GitHub
  // itself; the explicit PUT then answers 403 (the app has no installation-access permission). So
  // check the installation's list first and only PUT when the repo is missing.
  const has = async () => (await api<{ repositories: { id: number }[] }>(token, 'GET', `/user/installations/${inst.id}/repositories?per_page=100`))
    .data?.repositories?.some((r) => r.id === repoId)
  if (await has()) return { installationId: inst.id, status: 204 }
  const r = await api<unknown>(token, 'PUT', `/user/installations/${inst.id}/repositories/${repoId}`)
  return { installationId: inst.id, status: r.status === 204 || (await has()) ? 204 : r.status }
}

/** The plain files of a new memory repo: scinco.json, README.md, keys/identity.age. */
export function initRepoFiles(dir: string, recipient: string, identityFile: Buffer, retentionDays = 180): void {
  const info: RepoInfo = { format: FORMAT, app: 'scinco', created: new Date().toISOString(), encryption: 'age-x25519', recipient, retentionDays }
  mkdirSync(join(dir, 'keys'), { recursive: true })
  writeFileSync(join(dir, 'scinco.json'), JSON.stringify(info, null, 1) + '\n')
  writeFileSync(join(dir, 'keys', 'identity.age'), identityFile)
  if (!existsSync(join(dir, '.gitattributes'))) writeFileSync(join(dir, '.gitattributes'), '*.age binary\n')
}
