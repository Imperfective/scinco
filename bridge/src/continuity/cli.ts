// Continuity CLI (run by `scinco memory …` / `scinco restore` with the bridge's env, or directly):
//
//   node bridge/src/continuity/cli.ts connect [--repo-name=scinco-memory] [--token-from=file|gh|env]
//        [--client-id=Iv…] [--passphrase-file=f] [--pc-name=…] [--remote=<git url or path>]
//   node bridge/src/continuity/cli.ts status
//   node bridge/src/continuity/cli.ts sync
//   node bridge/src/continuity/cli.ts restore --repo=<owner/name> [--passphrase-file=f] [--force] [--remote=…]
//   node bridge/src/continuity/cli.ts cat <path-in-repo> [--passphrase-file=f]
//   node bridge/src/continuity/cli.ts watch          keep syncing (a service next to a bridge that has no Continuity hook)
//   node bridge/src/continuity/cli.ts lease take <bot-id|all>   "이 PC 로 가져오기" on the next sync
//   node bridge/src/continuity/cli.ts passphrase     change the passphrase (the recovery code stays)
//   node bridge/src/continuity/cli.ts archive        other PCs' sessions into this PC's phone history (asks for the passphrase)
//
// Env: BRIDGE_STATE_DIR, BRIDGE_STATE_FILE, ORCA_TARGET (home:<dir>), ORCA_BOTS_DIR, BOT_NAME,
// BOT_PURPOSE, SCINCO_GITHUB_CLIENT_ID, SCINCO_PASSPHRASE (tests only).

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { decrypt, encrypt } from './age.ts'
import { checkPassphrase, type ContinuityConfig, defaultPcName, loadConfig, makeKeys, newPcId, paths, readJson, saveConfig, tokenSource, unlock } from './config.ts'
import { addToInstallation, currentToken, ensureRepo, initRepoFiles, saveToken, startDeviceFlow, waitForToken } from './github.ts'
import { buildArchive, restore, type RestoreOptions } from './restore.ts'
import { GitStore } from './store.ts'
import { botsFromState, ContinuityWriter, deviceNames } from './writer.ts'

const env = process.env
const args = process.argv.slice(2)
const cmd = args[0]
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const flag = (name: string) => args.includes(`--${name}`)
const ko = (env.BRIDGE_LANG ?? 'ko') !== 'en'
const T = (k: string, e: string) => (ko ? k : e)

const stateDir = env.BRIDGE_STATE_DIR ?? (env.BRIDGE_STATE_FILE ? dirname(env.BRIDGE_STATE_FILE) : join(homedir(), '.config', 'scinco'))
const defaultHome = /^home:(.+)$/.exec(env.ORCA_TARGET ?? '')?.[1]
const botsDir = env.ORCA_BOTS_DIR ?? join(homedir(), 'Scinco', 'bots')
const clientId = opt('client-id') ?? env.SCINCO_GITHUB_CLIENT_ID ?? ''

function die(msg: string): never {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

async function ask(question: string, hidden = true): Promise<string> {
  if (!process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin })
    for await (const line of rl) { rl.close(); return line }
    return ''
  }
  process.stdout.write(question)
  const stdin = process.stdin
  stdin.setRawMode(hidden)
  stdin.resume()
  return new Promise((resolve) => {
    let s = ''
    const on = (b: Buffer) => {
      for (const c of b.toString('utf8')) {
        if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); process.stdout.write('\n'); resolve(s); return }
        if (c === '\u0003') process.exit(130)
        if (c === '\u007f') s = s.slice(0, -1)
        else { s += c; if (!hidden) process.stdout.write(c) }
      }
    }
    stdin.on('data', on)
  })
}

async function secretInput(confirm: boolean): Promise<string> {
  const file = opt('passphrase-file')
  if (file) return readFileSync(file, 'utf8').trim()
  if (env.SCINCO_PASSPHRASE) return env.SCINCO_PASSPHRASE
  const a = await ask(T('암호문 (복구 코드도 됨): ', 'Passphrase (or recovery code): '))
  if (confirm) {
    const b = await ask(T('한 번 더: ', 'Again: '))
    if (a !== b) die(T('두 암호문이 달라요', 'The passphrases differ'))
  }
  return a
}

function tokenFor(from: ContinuityConfig['tokenFrom']): () => Promise<string | undefined> {
  if ((from ?? 'file') === 'file' && clientId) return () => currentToken(stateDir, clientId)
  return tokenSource(stateDir, from)
}

async function githubToken(from: ContinuityConfig['tokenFrom']): Promise<string> {
  let token = await tokenFor(from)()
  if (!token && (from ?? 'file') === 'file') {
    if (!clientId) die('SCINCO_GITHUB_CLIENT_ID is not set')
    const code = await startDeviceFlow(clientId)
    console.log(T(`\nGitHub 연결: ${code.verification_uri} 에서 코드 ${code.user_code} 를 입력하세요 (${Math.round(code.expires_in / 60)}분 안에).\n`,
      `\nConnect GitHub: open ${code.verification_uri} and enter ${code.user_code} (within ${Math.round(code.expires_in / 60)} min).\n`))
    const t = await waitForToken(clientId, code)
    saveToken(stateDir, t)
    token = t.access_token
  }
  if (!token) die(T('GitHub 토큰이 없어요', 'No GitHub token'))
  return token
}

async function connect(): Promise<void> {
  const from = (opt('token-from') as ContinuityConfig['tokenFrom']) ?? 'file'
  const pcName = opt('pc-name') ?? defaultPcName()
  let repo = opt('repo-name') ?? 'scinco-memory'
  let remote = opt('remote') ?? ''
  if (!remote) {
    const token = await githubToken(from)
    const { repo: r, created } = await ensureRepo(token, repo)
    repo = r.full_name
    remote = r.clone_url
    console.log(`  ✓ ${created ? T('비공개 저장소를 만들었어요', 'created the private repo') : T('기존 저장소', 'existing repo')}: ${r.full_name}`)
    if (from === 'file') {
      const a = await addToInstallation(token, r.id)
      console.log(a.status === 204 ? `  ✓ ${T('앱 설치에 이 저장소만 추가', 'added to the app installation (this repo only)')}`
        : `  ! ${T('앱 설치에 추가하지 못했어요', 'could not add to the app installation')} (${a.status})`)
    }
  }
  const p = paths(stateDir)
  const store = new GitStore({ dir: p.repo, remote, token: tokenFor(from), helperDir: p.root })
  await store.open()
  let recipient: string
  if (existsSync(join(p.repo, 'scinco.json'))) {
    // Another PC set this repo up: this PC joins it (the passphrase proves it is the same owner).
    const identity = unlock(p.repo, await secretInput(false))
    recipient = readJson<{ recipient: string }>(join(p.repo, 'scinco.json'), { recipient: '' }).recipient
    void identity
    console.log(`  ✓ ${T('이미 쓰던 저장소에 이 PC 를 연결했어요', 'joined the existing repo')}`)
  } else {
    console.log(T('\n기록은 암호문으로 암호화됩니다. 암호문과 복구 코드를 모두 잃으면 아무도 (Scinco 도) 열 수 없어요.',
      '\nRecords are encrypted. If you lose both the passphrase and the recovery code, nobody (not Scinco either) can open them.'))
    const pass = await secretInput(true)
    checkPassphrase(pass)
    const keys = makeKeys(pass, Number(env.SCINCO_SCRYPT_LOGN ?? 18))
    initRepoFiles(p.repo, keys.recipient, keys.identityFile)
    await store.commit('init: Scinco memory')
    await store.push()
    recipient = keys.recipient
    const rf = opt('recovery-file')
    if (rf) {
      // Unattended setups (a server): the recovery code goes only into a 600 file, never to the terminal.
      writeFileSync(rf, [
        '# Scinco / Orca Glass memory repo: recovery. Keep this file private (600); copy it to a password manager.',
        `repo: ${repo}`,
        ...(opt('passphrase-file') ? [] : []),
        `recovery code: ${keys.identity}`,
        '',
        'Restore on another computer: scinco restore --repo=' + repo + '  (enter the passphrase or this recovery code)',
        'Read one file by hand: put the recovery code in a file k, then: age -d -i k <file>.age',
        '',
      ].join('\n'), { mode: 0o600 })
      console.log(`  ✓ ${T('복구 코드를 파일에만 저장', 'recovery code saved only to')} ${rf} (600)`)
    } else if (!flag('quiet')) {
      console.log(T('\n복구 코드 (지금 한 번만 보여요, 암호 관리자나 종이에 적어 두세요):', '\nRecovery code (shown once; keep it in a password manager or on paper):'))
      console.log(`\n  ${keys.identity}\n`)
    }
  }
  saveConfig(stateDir, { repo, remote, recipient, pcId: loadConfig(stateDir)?.pcId ?? newPcId(), pcName, tokenFrom: from })
  console.log(`  ✓ ${T('연결됨', 'connected')}: ${repo} · PC ${pcName}`)
}

function writerFor(c: ContinuityConfig): ContinuityWriter {
  const p = paths(stateDir)
  return new ContinuityWriter({
    stateDir, config: c, lang: env.BRIDGE_LANG,
    store: new GitStore({ dir: p.repo, remote: c.remote, token: tokenFor(c.tokenFrom), helperDir: p.root, conflictTag: c.pcId }),
    bots: () => botsFromState(stateDir, {
      id: 'glass', name: env.BOT_NAME || 'Scinco', purpose: env.BOT_PURPOSE ?? '', ...(defaultHome ? { home: defaultHome } : {}),
      turnsFile: env.BRIDGE_STATE_FILE ?? join(stateDir, 'turns.json'),
    }),
    devices: () => deviceNames(stateDir),
    defaultAgent: env.BRIDGE_ADAPTER,
    log: (l) => console.log(l),
  })
}

async function main(): Promise<void> {
  switch (cmd) {
    case 'connect': return connect()
    case 'status': {
      const c = loadConfig(stateDir)
      if (!c) return void console.log(T('연결 안 됨 (scinco memory connect)', 'not connected (scinco memory connect)'))
      const s = readJson<Record<string, unknown>>(paths(stateDir).status, {})
      console.log(JSON.stringify({ repo: c.repo, pc: `${c.pcName} (${c.pcId})`, ...s }, null, 1))
      return
    }
    case 'sync': {
      const c = loadConfig(stateDir) ?? die(T('연결 안 됨', 'not connected'))
      const r = await writerFor(c).sync('sync')
      console.log(JSON.stringify(r))
      if (r.error) process.exitCode = 1
      return
    }
    case 'restore': {
      const from = (opt('token-from') as ContinuityConfig['tokenFrom']) ?? 'file'
      let repo = opt('repo') ?? die('--repo=<owner/name>')
      let remote = opt('remote') ?? ''
      if (!remote) {
        await githubToken(from)
        remote = `https://github.com/${repo}.git`
      }
      const o: RestoreOptions = {
        stateDir, repo, remote, secret: await secretInput(false), defaultHome, botsDir, pcName: opt('pc-name') ?? defaultPcName(),
        token: tokenFor(from), tokenFrom: from, force: flag('force'),
      }
      const r = await restore(o)
      console.log(`  ✓ ${T('복원', 'restored')}: ${r.bots.map((b) => `${b.name} (${b.turns})`).join(', ')}`)
      if (r.devices.length) console.log(`  ! ${T('다시 연결할 기기', 'devices to pair again')}: ${r.devices.join(', ')} → scinco pair`)
      console.log(T('  다음: 브리지를 다시 시작하면 (scinco restart) 봇마다 이어가기 세션이 시작돼요.', '  Next: restart the bridge (scinco restart); each bot starts a continuing session.'))
      repo = r.repoDir
      return
    }
    case 'watch': {
      const c = loadConfig(stateDir) ?? die(T('연결 안 됨', 'not connected'))
      const w = writerFor(c)
      w.start(Number(env.CONTINUITY_POLL_MS ?? 15_000))
      console.log(`continuity: watching ${stateDir} → ${c.repo} as ${c.pcName}`)
      const stop = () => { w.stop(); process.exit(0) }
      process.on('SIGTERM', stop)
      process.on('SIGINT', stop)
      // The writer's timers do not hold the process (inside the bridge they must not): this one does.
      setInterval(() => {}, 1 << 30)
      await new Promise(() => {})
      return
    }
    case 'lease': {
      const c = loadConfig(stateDir) ?? die(T('연결 안 됨', 'not connected'))
      const id = args[2] ?? die('lease take <bot-id|all>')
      const w = writerFor(c)
      w.takeLeases([id === 'all' ? '*' : id])
      const r = await w.sync('lease')
      console.log(JSON.stringify(r))
      return
    }
    case 'passphrase': {
      const c = loadConfig(stateDir) ?? die(T('연결 안 됨', 'not connected'))
      const p = paths(stateDir)
      const store = new GitStore({ dir: p.repo, remote: c.remote, token: tokenFor(c.tokenFrom), helperDir: p.root, conflictTag: c.pcId })
      await store.pull()
      const identity = unlock(p.repo, opt('old-passphrase-file') ? readFileSync(opt('old-passphrase-file')!, 'utf8').trim() : await ask(T('지금 암호문 (또는 복구 코드): ', 'Current passphrase (or recovery code): ')))
      const next = await secretInput(true)
      checkPassphrase(next)
      writeFileSync(join(p.repo, 'keys', 'identity.age'), encrypt(identity + '\n', [{ passphrase: next, logN: Number(env.SCINCO_SCRYPT_LOGN ?? 18) }]))
      await store.commit('keys: new passphrase')
      await store.push()
      console.log(`  ✓ ${T('암호문을 바꿨어요 (복구 코드는 그대로)', 'passphrase changed (the recovery code stays the same)')}`)
      return
    }
    case 'archive': {
      const c = loadConfig(stateDir) ?? die(T('연결 안 됨', 'not connected'))
      const p = paths(stateDir)
      await new GitStore({ dir: p.repo, remote: c.remote, token: tokenFor(c.tokenFrom), helperDir: p.root, conflictTag: c.pcId }).pull()
      const n = buildArchive(stateDir, p.repo, unlock(p.repo, await secretInput(false)), c.pcId)
      console.log(`  ✓ ${T(`다른 PC 의 세션 ${n}개를 폰 기록에 넣었어요`, `${n} sessions from other PCs added to the phone history`)}`)
      return
    }
    case 'cat': {
      const rel = args[1] ?? die('cat <path>')
      const p = paths(stateDir)
      const identity = unlock(p.repo, await secretInput(false))
      process.stdout.write(decrypt(readFileSync(join(p.repo, rel.endsWith('.age') ? rel : rel + '.age')), [{ x25519: identity }]))
      return
    }
    default:
      console.log('usage: connect | status | sync | watch | lease take <bot|all> | passphrase | restore --repo=<owner/name> | cat <path>')
  }
}

main().catch((err) => die(String(err instanceof Error ? err.message : err)))
