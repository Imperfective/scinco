// `scinco restore`: brings a memory repo back onto this PC.
//
// 1. clone (shallow), 2. unlock with the passphrase or the recovery code, 3. recreate each bot's
// entry in bots.json and its home files, 4. queue a priming message per bot: agent CLIs cannot
// resume another machine's raw session, so the bot starts a NEW session that reads the summary
// and the recent conversation (CONTINUE.md in its home). 5. this PC gets its own pc id and the
// writer continues from here. Paired devices are never restored (no tokens in the repo): the
// glasses re-pair with a new 6-digit code; their old names are listed to help.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decrypt } from './age.ts'
import { type ContinuityConfig, newPcId, paths, readJson, type RepoInfo, saveConfig, unlock, writeJson } from './config.ts'
import { GitStore } from './store.ts'
import { archiveFile, parseTranscript, type SnapSession } from './snapshot.ts'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'

export interface RestoreOptions {
  stateDir: string
  /** `owner/name` (GitHub) or any git remote / local path. */
  repo: string
  remote: string
  /** Passphrase or recovery code. */
  secret: string
  /** Home folder of the default bot on this PC (ORCA_TARGET home:<dir>). */
  defaultHome?: string
  /** Where other bots' homes go (`<botsDir>/<id>`). */
  botsDir: string
  pcName: string
  token?: () => Promise<string | undefined>
  tokenFrom?: ContinuityConfig['tokenFrom']
  /** Overwrite home files that already exist here (default: keep them, write `<file>.restored`). */
  force?: boolean
  /** Characters of recent conversation in the priming message. */
  primeChars?: number
  /** Agent bots (Claude Code, Codex, ACP): where their project folders are looked for / cloned (default ~). */
  projectsDir?: string
  /** Clone a missing project folder from its git remote (default true). */
  clone?: boolean
}

export interface RestoredBot { id: string; name: string; home?: string; folder?: string; turns: number; agent: string }
export interface RestoreResult { bots: RestoredBot[]; devices: string[]; pcId: string; repoDir: string }

/** A message the bridge sends to a restored bot as its first turn on this PC. */
export interface PendingPrime { botId: string; message: string }

export async function restore(o: RestoreOptions): Promise<RestoreResult> {
  const p = paths(o.stateDir)
  mkdirSync(p.root, { recursive: true, mode: 0o700 })
  if (existsSync(join(p.repo, '.git'))) throw new Error(`${p.repo} already exists: this PC is already connected (remove it to restore again)`)
  const store = new GitStore({ dir: p.repo, remote: o.remote, token: o.token, helperDir: p.root })
  const had = await store.open()
  if (!had) throw new Error('the repo is empty: nothing to restore')
  const identity = unlock(p.repo, o.secret)
  const info = readJson<RepoInfo>(join(p.repo, 'scinco.json'), {} as RepoInfo)
  const read = (rel: string): string | null => {
    const f = join(p.repo, rel + '.age')
    return existsSync(f) ? decrypt(readFileSync(f), [{ x25519: identity }]).toString('utf8') : null
  }

  const botsJson = readJson<{ bots: Record<string, unknown>[]; last?: string }>(join(o.stateDir, 'bots.json'), { bots: [] })
  const restored: RestoredBot[] = []
  const primes: PendingPrime[] = readJson<PendingPrime[]>(p.primes, [])
  const archive: Record<string, SnapSession[]> = {}
  const takeLease: string[] = []
  const botDirs = existsSync(join(p.repo, 'bots')) ? readdirSync(join(p.repo, 'bots')) : []
  for (const dir of botDirs) {
    const meta = JSON.parse(read(`bots/${dir}/bot.json`) ?? 'null') as
      | { id: string; name: string; purpose: string; agent?: string; default?: boolean; off?: boolean; createdAt?: number; project?: { name: string; remote?: string } }
      | null
    if (!meta) continue
    // Agent bots (Claude Code, Codex, ACP) work in a project folder and have no home; Orca bots have a home.
    const agentBot = !meta.default && !!meta.agent && meta.agent !== 'orca' && meta.agent !== 'hermes'
    const home = meta.default ? o.defaultHome : agentBot ? undefined : join(o.botsDir, meta.id)
    const folder = agentBot && meta.project ? await projectFolder(meta.project, o) : undefined
    if (home) copyHome(p.repo, `bots/${dir}/home`, home, read, !!o.force)
    const sessions = readSessions(p.repo, `bots/${dir}/sessions`, read)
    const turns = sessions.reduce((n, s) => n + s.turns, 0)
    if (!meta.default) {
      const spec = {
        id: meta.id, name: meta.name, purpose: meta.purpose, createdAt: meta.createdAt ?? Date.now(),
        ...(home ? { home } : {}), ...(agentBot ? { provider: meta.agent } : {}), ...(folder ? { folder } : {}),
        ...(meta.off ? { off: true } : {}), restoredFrom: info.created ? o.repo : undefined,
      }
      const i = botsJson.bots.findIndex((b) => b.id === meta.id)
      if (i >= 0) botsJson.bots[i] = { ...botsJson.bots[i], ...spec }
      else botsJson.bots.push(spec)
    }
    if (!meta.off && sessions.length) {
      const cont = continueText(meta.name, sessions, meta.project, o.primeChars ?? 12_000)
      if (home) {
        mkdirSync(home, { recursive: true })
        writeFileSync(join(home, 'CONTINUE.md'), cont)
      }
      primes.push({ botId: meta.default ? 'default' : meta.id, message: primeMessage(meta.name, !!home, cont) })
    }
    restored.push({ id: meta.id, name: meta.name, ...(home ? { home } : {}), ...(folder ? { folder } : {}), turns, agent: meta.agent ?? 'orca' })
    archive[meta.default ? 'default' : meta.id] = sessions.map((s) => toSnap(s, meta.name))
    takeLease.push(meta.id)
  }
  // The phone's history (GET /memory/snapshot) shows the old PCs' sessions too.
  writeJson(archiveFile(o.stateDir), archive)
  writePcs(o.stateDir, p.repo, read, '', archive)
  // This PC takes the restored bots (their old PC is gone or handing over).
  writeJson(p.state, { bots: {}, hashes: {}, takeLease })
  writeJson(join(o.stateDir, 'bots.json'), botsJson)
  writeJson(p.primes, primes)
  // The writer's local state starts fresh for this PC; old PCs' chunks stay as they are in the repo.
  const pcId = newPcId()
  saveConfig(o.stateDir, { repo: o.repo, remote: o.remote, recipient: info.recipient, pcId, pcName: o.pcName, ...(o.tokenFrom ? { tokenFrom: o.tokenFrom } : {}) })
  const devices = [...new Set((existsSync(join(p.repo, 'pcs')) ? readdirSync(join(p.repo, 'pcs')) : [])
    .flatMap((pc) => (JSON.parse(read(`pcs/${pc}/devices.json`) ?? '[]') as { name: string }[]).map((d) => d.name)))]
  return { bots: restored, devices, pcId, repoDir: p.repo }
}

function copyHome(repo: string, rel: string, home: string, read: (rel: string) => string | null, force: boolean): void {
  const root = join(repo, rel)
  if (!existsSync(root)) return
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const full = join(dir, n)
      if (statSync(full).isDirectory()) { walk(full); continue }
      if (!n.endsWith('.age')) continue
      const sub = full.slice(root.length + 1, -4)
      const text = read(`${rel}/${sub}`)
      if (text == null) continue
      const target = join(home, sub)
      mkdirSync(dirname(target), { recursive: true })
      if (existsSync(target) && !force) {
        if (readFileSync(target, 'utf8') !== text) writeFileSync(target + '.restored', text)
      } else writeFileSync(target, text)
    }
  }
  walk(root)
}

interface SessionText { id: string; title: string; updatedAt: string; turns: number; summary: string; transcript: string; pc?: string; state?: string; worker?: boolean }

function readSessions(repo: string, rel: string, read: (rel: string) => string | null): SessionText[] {
  const root = join(repo, rel)
  if (!existsSync(root)) return []
  const out: SessionText[] = []
  for (const sid of readdirSync(root)) {
    const meta = JSON.parse(read(`${rel}/${sid}/meta.json`) ?? '{}') as { title?: string; updatedAt?: string; turns?: number; pc?: string; state?: string; worker?: boolean }
    const tdir = join(root, sid, 'transcript')
    const chunks = existsSync(tdir) ? readdirSync(tdir).filter((f) => f.endsWith('.age')).sort() : []
    const transcript = chunks.map((f) => read(`${rel}/${sid}/transcript/${f.slice(0, -4)}`) ?? '').join('\n')
    out.push({ id: sid, title: meta.title ?? sid, updatedAt: meta.updatedAt ?? '', turns: meta.turns ?? 0, summary: read(`${rel}/${sid}/summary.md`) ?? '', transcript, pc: meta.pc, state: meta.state, worker: meta.worker })
  }
  return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
}

/** CONTINUE.md: the latest session's summary and the tail of its conversation. */
export function continueText(name: string, sessions: SessionText[], project: { name: string; remote?: string } | undefined, chars: number): string {
  const last = sessions.filter((s) => !s.worker).at(-1) ?? sessions.at(-1)!
  const tail = last.transcript.length > chars ? '(… 앞부분 생략)\n\n' + last.transcript.slice(-chars).replace(/^[^\n]*\n/, '') : last.transcript
  return [
    `# 이어가기: ${name}`,
    '',
    `이 봇은 다른 PC 에서 옮겨 왔습니다. 마지막 세션: ${last.title} (${last.updatedAt.slice(0, 16)}), 세션 ${sessions.length}개.`,
    ...(project ? ['', `작업 폴더: ${project.name}${project.remote ? ` (git: ${project.remote})` : ''}. 이 PC 에 없으면 소유자에게 위치를 물어보세요.`] : []),
    '',
    '## 요약',
    '',
    last.summary.trim() || '(요약 없음)',
    '',
    '## 최근 대화',
    '',
    tail.trim(),
    '',
  ].join('\n')
}

function primeMessage(name: string, inHome: boolean, cont: string): string {
  if (inHome) {
    return `이어가기: 너는 "${name}" 봇이고, 다른 PC 에서 이 PC 로 옮겨졌다. 홈 폴더의 CONTINUE.md (요약과 최근 대화)와 `
      + `기억 파일을 읽고, 하던 일을 2-3줄로 정리해 소유자에게 알려 줘. 예전 세션은 이어받을 수 없으니 새 세션으로 이어간다.`
  }
  return `이어가기: 너는 "${name}" 봇이고, 다른 PC 에서 옮겨졌다. 아래 요약과 최근 대화를 읽고 하던 일을 2-3줄로 정리해 줘.\n\n${cont}`
}

export function takePrimes(stateDir: string): PendingPrime[] {
  const p = paths(stateDir)
  const list = readJson<PendingPrime[]>(p.primes, [])
  if (list.length) writeJson(p.primes, [])
  return list
}

function toSnap(s: SessionText, bot: string): SnapSession {
  const messages = parseTranscript(s.transcript, bot).slice(-40)
  return {
    id: s.id, title: s.title, pc: s.pc ?? s.id.split('-')[0], updatedAt: Date.parse(s.updatedAt) || 0,
    ...(s.state === 'answer' || s.state === 'working' || s.state === 'done' ? { state: 'done' as const } : {}),
    summary: s.summary.replace(/^#.*\n+/, '').trim().slice(0, 2000), messages, ...(s.worker ? { worker: true } : {}),
  }
}

/** The project folder of an agent bot on this PC: `<projectsDir>/<name>`, cloned from its remote when missing. */
async function projectFolder(project: { name: string; remote?: string }, o: RestoreOptions): Promise<string | undefined> {
  const dir = join(o.projectsDir ?? homedir(), project.name.replace(/[\/]/g, '_'))
  if (existsSync(dir)) return dir
  if (!project.remote || o.clone === false) return undefined
  try {
    await promisify(execFile)('git', ['clone', '-q', project.remote, dir], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: 300_000 })
    return dir
  } catch {
    return undefined
  }
}

/**
 * The PCs the memory repo knows, for the PC list (pcs.ts): each PC that wrote to it, with the bots and
 * sessions it last had, and the PCs those were paired with. They show as off until they connect.
 */
function writePcs(stateDir: string, repoDir: string, read: (rel: string) => string | null, selfPc: string, archive: Record<string, SnapSession[]>): void {
  type Saved = { name: string; lastSeen?: number; bots: Array<{ id: string; name: string }>; sessions: unknown[] }
  const out = new Map<string, Saved>()
  const root = join(repoDir, 'pcs')
  for (const id of existsSync(root) ? readdirSync(root) : []) {
    if (id === selfPc) continue
    const card = JSON.parse(read(`pcs/${id}/pc.json`) ?? 'null') as { name?: string; lastSync?: string } | null
    if (card?.name) {
      const sessions = Object.values(archive).flat().filter((s) => s.pc === id || s.pc === card.name || s.id.startsWith(`${id}-`)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30)
      out.set(card.name, {
        name: card.name, lastSeen: Date.parse(card.lastSync ?? '') || undefined, bots: [],
        sessions: sessions.map((s) => ({ id: s.id, name: s.title, state: 'done', summary: s.summary.split('\n')[0].slice(0, 200), text: s.messages.at(-1)?.text.slice(0, 1500), updatedAt: s.updatedAt })),
      })
    }
    for (const p of JSON.parse(read(`pcs/${id}/paired.json`) ?? '[]') as Saved[]) if (p?.name && !out.has(p.name)) out.set(p.name, p)
  }
  writeJson(join(paths(stateDir).root, 'pcs-elsewhere.json'), [...out.values()])
}

/**
 * `cli.ts archive`: the sessions other PCs wrote, decrypted into archive.json so the phone's history
 * shows them on this PC too (restore does this once; run again to pick up newer ones).
 */
export function buildArchive(stateDir: string, repoDir: string, identity: string, selfPc: string): number {
  const read = (rel: string): string | null => {
    const f = join(repoDir, rel + '.age')
    return existsSync(f) ? decrypt(readFileSync(f), [{ x25519: identity }]).toString('utf8') : null
  }
  const archive: Record<string, SnapSession[]> = {}
  let n = 0
  for (const dir of existsSync(join(repoDir, 'bots')) ? readdirSync(join(repoDir, 'bots')) : []) {
    const meta = JSON.parse(read(`bots/${dir}/bot.json`) ?? 'null') as { id: string; name: string; default?: boolean } | null
    if (!meta) continue
    const others = readSessions(repoDir, `bots/${dir}/sessions`, read).filter((x) => !x.id.startsWith(selfPc + '-'))
    if (!others.length) continue
    archive[meta.default ? 'default' : meta.id] = others.map((x) => toSnap(x, meta.name))
    n += others.length
  }
  writeJson(archiveFile(stateDir), archive)
  writePcs(stateDir, repoDir, read, selfPc, archive)
  return n
}
