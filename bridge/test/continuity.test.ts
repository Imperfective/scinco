// Continuity (P1): age on node:crypto, redaction and the fail-closed scan, the writer (encrypted,
// append-only per PC, debounced) and restore on a "new PC", all against a local bare git repo.
// AGE_BIN=/path/to/age adds interop checks with the real age CLI.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decrypt, encrypt, generateIdentity, isAge, recipientOf } from '../src/continuity/age.ts'
import { loadConfig, makeKeys, paths, saveConfig, unlock } from '../src/continuity/config.ts'
import { initRepoFiles } from '../src/continuity/github.ts'
import { deniedPath, homeFileAllowed, redact, scan } from '../src/continuity/redact.ts'
import { restore, takePrimes } from '../src/continuity/restore.ts'
import { GitStore } from '../src/continuity/store.ts'
import { botsFromState, ContinuityWriter, deviceNames, homeFiles } from '../src/continuity/writer.ts'

const tmp = (p: string) => mkdtempSync(join(tmpdir(), `cont-${p}-`))
// Fake secrets are assembled at run time so secret scanners do not flag this file.
const RANDOM = 'Xq9Lm2Rt7Vb4' + 'Nz8Kp3Wy6Hd1Gf5Jc0Ts'

test('age: X25519 and passphrase round trips, chunk edges, wrong key', () => {
  const id = generateIdentity()
  assert.match(id.identity, /^AGE-SECRET-KEY-1[0-9A-Z]+$/)
  assert.match(id.recipient, /^age1[0-9a-z]+$/)
  assert.equal(recipientOf(id.identity), id.recipient)
  for (const size of [0, 1, 65535, 65536, 65537, 200_000]) {
    const data = Buffer.alloc(size, 3)
    const c = encrypt(data, [{ x25519: id.recipient }])
    assert.ok(isAge(c))
    assert.ok(decrypt(c, [{ x25519: id.identity }]).equals(data), `size ${size}`)
  }
  const p = encrypt('한글 비밀', [{ passphrase: 'correct horse battery', logN: 10 }])
  assert.equal(decrypt(p, [{ passphrase: 'correct horse battery' }]).toString(), '한글 비밀')
  assert.throws(() => decrypt(p, [{ passphrase: 'wrong passphrase!' }]), /no identity matched/)
  assert.throws(() => decrypt(encrypt('x', [{ x25519: id.recipient }]), [{ x25519: generateIdentity().identity }]), /no identity matched/)
  const tampered = encrypt('hello', [{ x25519: id.recipient }])
  tampered[tampered.length - 3] ^= 1
  assert.throws(() => decrypt(tampered, [{ x25519: id.identity }]))
  assert.throws(() => decrypt(encrypt('x', [{ passphrase: 'pw-1234567890', logN: 10 }]), [{ passphrase: 'pw-1234567890', maxLogN: 9 }]), /work factor/)
})

test('age: interop with the age CLI (AGE_BIN)', { skip: !process.env.AGE_BIN }, () => {
  const age = process.env.AGE_BIN!
  const dir = tmp('age')
  const id = generateIdentity()
  writeFileSync(join(dir, 'id'), id.identity + '\n')
  writeFileSync(join(dir, 'c.age'), encrypt(Buffer.alloc(100_000, 9), [{ x25519: id.recipient }]))
  assert.equal(execFileSync(age, ['-d', '-i', join(dir, 'id'), join(dir, 'c.age')]).length, 100_000)
  const out = execFileSync(age, ['-r', id.recipient], { input: 'from the CLI' })
  assert.equal(decrypt(out, [{ x25519: id.identity }]).toString(), 'from the CLI')
})

test('redact + scan: secrets are rewritten, leftovers are found, normal text passes', () => {
  const gh = 'gh' + 'o_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'
  const text = [
    `token ${gh}`, 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345',
    'CLOUDFLARE_API_TOKEN=' + 'cfut_' + 'abcdefghijklmnopqrstuvwxyz', 'open https://x.dev/pair?tok' + 'en=abcdef1234567890',
    'key sk-' + 'ant-api03-abcdefghijklmnopqrstuvwxyz', 'AWS AK' + 'IAABCDEFGHIJKLMNOP', 'scinco://pair?c=1&t=zzz',
    '연결 코드 123456 을 입력', '-----BEGIN OPENSSH PRIVATE ' + 'KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----',
    `sha ${'a'.repeat(64)}`, `random ${RANDOM}`,
  ].join('\n')
  assert.ok(scan(text).length >= 8)
  const r = redact(text)
  for (const leak of [gh, 'cfut_' + 'abc', 'sk-' + 'ant-api03', 'AK' + 'IAABCD', 'abcdef1234567890', '123456', 'abcdefghijklmnopqrstuvwxyz012345']) assert.ok(!r.includes(leak), leak)
  // Only the random-looking string with no known shape is left for the scan to catch.
  assert.deepEqual(scan(r).map((f) => f.rule), ['entropy'])
  const normal = '커밋 3f2a9c1d 를 main 에 머지했어요. 파일 bridge/src/continuity/writer.ts, 테스트 63/63. uuid 1b4e28ba-2fa1-11d2-883f-0016d3cca427'
  assert.deepEqual(scan(normal), [])
  assert.equal(redact(normal), normal)
  assert.ok(deniedPath('.env') && deniedPath('a/.env.local') && deniedPath('bridge.env') && deniedPath('bridge.env.bak') && deniedPath('x/id_ed25519'))
  assert.ok(homeFileAllowed('MEMORY.md') && homeFileAllowed('memory/journal/2026-12-16.md') && !homeFileAllowed('secret.txt') && !homeFileAllowed('memory/.env'))
})

/** A bridge state dir + bot homes that look like a real install. */
function fakeInstall(root: string) {
  const state = join(root, 'state'), homes = join(root, 'homes')
  const home = join(homes, 'Scinco'), coder = join(homes, 'bots', 'coder')
  for (const d of [state, home, join(home, 'memory', 'journal'), coder]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), '# Scinco\n소유자를 돕는다.\n')
  writeFileSync(join(home, 'MEMORY.md'), '- 소유자는 한국어로 짧게.\n- 토큰: gh' + 'p_' + 'Z'.repeat(36) + '\n')
  writeFileSync(join(home, 'memory', 'journal', 'd1.md'), '오늘: 릴레이 배포.\n')
  writeFileSync(join(home, '.env'), 'SEC' + 'RET=' + '1234567890abcdef')
  writeFileSync(join(home, 'notes.bin'), 'not synced')
  writeFileSync(join(coder, 'CLAUDE.md'), '# coder rules\n')
  writeFileSync(join(state, 'bots.json'), JSON.stringify({ bots: [{ id: 'coder', name: 'Coder', purpose: '코드', home: coder, createdAt: 1 }], last: 'glass' }))
  writeFileSync(join(state, 'devices.json'), JSON.stringify([{ id: 'd1', name: '안경 앱 · iPhone', hash: 'deadbeef', first: 1, last: 2 }]))
  const turn = (id: string, prompt: string, reply: string, at: number, extra: object[] = []) => ({
    id, prompt, startedAt: at, events: [
      { type: 'tool', name: 'Bash', detail: 'cat ~/.config/scinco/bridge.env', seq: 1, turnId: id, at },
      ...extra,
      { type: 'done', status: 'completed', text: reply, seq: 9, turnId: id, at: at + 1000 },
    ],
  })
  const turns = [
    turn('t1', '릴레이 배포해 줘', '배포했어요. relay.scinco.dev 응답 200.', Date.UTC(2026, 11, 16, 3)),
    turn('t2', '이거 맞아? Bearer abcdefghijklmnopqrstuvwxyz0123', '네, 토큰은 가렸어요.', Date.UTC(2026, 11, 16, 4), [
      { type: 'approval_request', id: 'a1', summary: 'npm publish 할까요?', seq: 2, turnId: 't2', at: 1 },
      { type: 'approval_resolved', id: 'a1', choice: 'once', option: '예', by: 'user', seq: 3, turnId: 't2', at: Date.UTC(2026, 11, 16, 4, 1) },
    ]),
  ]
  writeFileSync(join(state, 'turns.json'), JSON.stringify(turns))
  writeFileSync(join(state, 'turns-coder.json'), JSON.stringify([turn('c1', '테스트 돌려', '63/63 통과', Date.UTC(2026, 11, 16, 5))]))
  return { state, home, coder, homes, turns }
}

function writerFor(state: string, home: string, remote: string, pcName: string) {
  const c = loadConfig(state)!
  const p = paths(state)
  return new ContinuityWriter({
    stateDir: state, config: { ...c, pcName }, debounce: undefined,
    store: new GitStore({ dir: p.repo, remote, helperDir: p.root, conflictTag: c.pcId }),
    bots: () => botsFromState(state, { id: 'glass', name: 'Scinco', purpose: '기본', home, turnsFile: join(state, 'turns.json') }),
    devices: () => deviceNames(state),
  } as never)
}

async function connectLocal(state: string, remote: string, passphrase: string) {
  const p = paths(state)
  const store = new GitStore({ dir: p.repo, remote, helperDir: p.root })
  await store.open()
  const keys = makeKeys(passphrase, 10)
  initRepoFiles(p.repo, keys.recipient, keys.identityFile)
  await store.commit('init')
  await store.push()
  saveConfig(state, { repo: 'local/test', remote, recipient: keys.recipient, pcId: 'pc1aaaaa', pcName: 'old-pc' })
  return keys
}

test('writer → bare repo → restore on a new PC', async () => {
  const root = tmp('wr')
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const a = fakeInstall(join(root, 'pc1'))
  const keys = await connectLocal(a.state, remote, 'correct horse battery')
  const w = writerFor(a.state, a.home, remote, 'old-pc')
  const r1 = await w.sync('test')
  assert.ok(r1.commit && r1.pushed, JSON.stringify(r1))
  assert.deepEqual(r1.quarantined, [])

  // The pushed tree: plain files only scinco.json / README.md / keys; everything else is age.
  const check = join(root, 'check')
  execFileSync('git', ['clone', '-q', remote, check])
  const files = execFileSync('git', ['-C', check, 'ls-files']).toString().trim().split('\n')
  for (const f of files) if (!['scinco.json', 'README.md', '.gitattributes', 'keys/identity.age'].includes(f) && !f.endsWith('/lease.json')) assert.match(f, /\.age$/, f)
  assert.ok(files.includes('bots/glass/home/MEMORY.md.age'))
  assert.ok(files.includes('bots/glass/home/memory/journal/d1.md.age'))
  assert.ok(!files.some((f) => /\.env|notes\.bin|devices\.json$/.test(f)), files.join(' '))
  const all = files.map((f) => readFileSync(join(check, f))).join('')
  for (const leak of ['소유자', 'relay.scinco.dev', 'gh' + 'p_', 'bridge.env', 'iPhone']) assert.ok(!all.includes(leak), `plain text in repo: ${leak}`)
  const id = unlock(check, 'correct horse battery')
  const read = (rel: string) => decrypt(readFileSync(join(check, rel)), [{ x25519: id }]).toString()
  const chunk = files.find((f) => f.startsWith('bots/glass/sessions/pc1aaaaa-main/transcript/'))!
  const md = read(chunk)
  assert.match(md, /릴레이 배포해 줘/)
  assert.match(md, /도구 1개/)
  assert.ok(!md.includes('cat ~/.config'), 'tool input must not be saved')
  assert.ok(!md.includes('abcdefghijklmnopqrstuvwxyz0123'), 'bearer token redacted')
  assert.ok(!read('bots/glass/home/MEMORY.md.age').includes('ZZZZZZZZ'), 'memory redacted')
  assert.match(read('pcs/pc1aaaaa/devices.json.age'), /안경 앱 · iPhone/)
  assert.ok(!read('pcs/pc1aaaaa/devices.json.age').includes('deadbeef'))
  assert.match(read(files.find((f) => f.startsWith('work/decisions/'))!), /npm publish 할까요\? → 예/)
  assert.equal(unlock(check, keys.identity), id, 'the recovery code opens it too')
  assert.throws(() => unlock(check, 'wrong passphrase'), /no identity matched/)

  // Nothing new: no commit. One more turn: appended to the same chunk, nothing else rewritten.
  assert.equal((await w.sync('again')).commit, null)
  const turns = JSON.parse(readFileSync(join(a.state, 'turns.json'), 'utf8'))
  turns.push({ id: 't3', prompt: '다음은?', startedAt: Date.UTC(2026, 11, 16, 6), events: [{ type: 'done', status: 'completed', text: '사이트 배포', at: Date.UTC(2026, 11, 16, 6, 1) }] })
  writeFileSync(join(a.state, 'turns.json'), JSON.stringify(turns))
  const r3 = await w.sync('turn')
  assert.ok(r3.commit)
  const changed = execFileSync('git', ['-C', paths(a.state).repo, 'show', '--name-only', '--format=', 'HEAD']).toString().trim().split('\n')
  assert.ok(changed.every((f) => /transcript|summary|meta|pcs\//.test(f)), changed.join(' '))

  // A secret the rules do not know: the file is held back, the rest goes through.
  writeFileSync(join(a.home, 'memory', 'journal', 'd2.md'), 'ap' + 'i: ' + RANDOM + '\n')
  const r4 = await w.sync('leak')
  assert.deepEqual(r4.quarantined, ['bots/glass/home/memory/journal/d2.md'])
  assert.ok(existsSync(join(paths(a.state).quarantine, 'bots__glass__home__memory__journal__d2.md')))

  // New PC: empty state, restore with the passphrase.
  const b = { state: join(root, 'pc2', 'state'), homes: join(root, 'pc2', 'homes') }
  mkdirSync(b.state, { recursive: true })
  const res = await restore({ stateDir: b.state, repo: 'local/test', remote, secret: 'correct horse battery', defaultHome: join(b.homes, 'Scinco'), botsDir: join(b.homes, 'bots'), pcName: 'new-pc' })
  assert.deepEqual(res.bots.map((x) => [x.id, x.turns]).sort(), [['coder', 1], ['glass', 3]])
  assert.deepEqual(res.devices, ['안경 앱 · iPhone'])
  assert.equal(readFileSync(join(b.homes, 'Scinco', 'SOUL.md'), 'utf8'), '# Scinco\n소유자를 돕는다.\n')
  assert.ok(existsSync(join(b.homes, 'Scinco', 'memory', 'journal', 'd1.md')))
  assert.ok(!existsSync(join(b.homes, 'Scinco', 'memory', 'journal', 'd2.md')), 'quarantined file never left the old PC')
  const cont = readFileSync(join(b.homes, 'Scinco', 'CONTINUE.md'), 'utf8')
  assert.match(cont, /이어가기: Scinco/)
  assert.match(cont, /다음은\?/)
  const bots = JSON.parse(readFileSync(join(b.state, 'bots.json'), 'utf8')).bots
  assert.equal(bots[0].id, 'coder')
  assert.equal(bots[0].home, join(b.homes, 'bots', 'coder'))
  const primes = takePrimes(b.state)
  assert.deepEqual(primes.map((x) => x.botId).sort(), ['coder', 'default'])
  assert.match(primes[0].message, /CONTINUE\.md/)
  assert.deepEqual(takePrimes(b.state), [], 'primes are sent once')
  const cfg = loadConfig(b.state)!
  assert.notEqual(cfg.pcId, 'pc1aaaaa')

  // Both PCs write at once: different chunk files, so both pushes land (rebase is clean).
  writeFileSync(join(b.state, 'turns.json'), JSON.stringify([{ id: 'n1', prompt: '새 PC 에서', startedAt: Date.UTC(2026, 11, 16, 7), events: [{ type: 'done', status: 'completed', text: '이어서 해요', at: 1 }] }]))
  const w2 = writerFor(b.state, join(b.homes, 'Scinco'), remote, 'new-pc')
  turns.push({ id: 't4', prompt: '옛 PC 마지막', startedAt: Date.UTC(2026, 11, 16, 7), events: [{ type: 'done', status: 'completed', text: '끝', at: 1 }] })
  writeFileSync(join(a.state, 'turns.json'), JSON.stringify(turns))
  const [x, y] = await Promise.all([w.sync('a'), w2.sync('b')])
  assert.ok(x.pushed && y.pushed, JSON.stringify([x, y]))
  execFileSync('git', ['-C', check, 'pull', '-q'])
  const sessions = readdirSync(join(check, 'bots', 'glass', 'sessions')).sort()
  assert.deepEqual(sessions, [`${cfg.pcId}-main`, 'pc1aaaaa-main'].sort())
})

test('homeFiles: allow-list only, memory/ recursive', () => {
  const a = fakeInstall(tmp('hf'))
  assert.deepEqual(homeFiles(a.home), ['MEMORY.md', 'SOUL.md', 'memory/journal/d1.md'])
})

test('two PCs change the same memory file: the remote wins, ours is kept next to it', async () => {
  const root = tmp('cf')
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const one = new GitStore({ dir: join(root, 'one', 'repo'), remote, conflictTag: 'aaaa' })
  await one.open()
  writeFileSync(join(one.dir, 'MEMORY.md.age'), 'base')
  await one.commit('base'); await one.push()
  const two = new GitStore({ dir: join(root, 'two', 'repo'), remote, conflictTag: 'bbbb' })
  await two.open()
  writeFileSync(join(one.dir, 'MEMORY.md.age'), 'from one'); await one.commit('one'); await one.push()
  writeFileSync(join(two.dir, 'MEMORY.md.age'), 'from two'); await two.commit('two'); await two.push()
  assert.deepEqual(two.conflicts, ['MEMORY.md.age'])
  assert.equal(readFileSync(join(two.dir, 'MEMORY.md.age'), 'utf8'), 'from one')
  assert.equal(readFileSync(join(two.dir, 'MEMORY.conflict-bbbb.md.age'), 'utf8'), 'from two')
  await one.pull()
  assert.equal(readFileSync(join(one.dir, 'MEMORY.conflict-bbbb.md.age'), 'utf8'), 'from two')
})

test('registry.adopt: a restored bot is prepared in the backend and gets its first message', async () => {
  const { BotRegistry } = await import('../src/bots.ts')
  const { TurnManager } = await import('../src/turns.ts')
  const { FakeAdapter } = await import('../src/adapters/fake.ts')
  const dir = tmp('adopt')
  writeFileSync(join(dir, 'bots.json'), JSON.stringify({ bots: [{ id: 'coder', name: 'Coder', purpose: '코드', createdAt: 1, home: join(dir, 'coder') }] }))
  const prepared: string[] = []
  const reg = new BotRegistry({
    backend: { name: 'fake', prepare: async (b) => { prepared.push(b.id); return b } },
    defaultBot: { id: 'glass', name: 'Glass', purpose: '기본' },
    file: join(dir, 'bots.json'),
    make: (bot) => new TurnManager({ adapter: new FakeAdapter({ stepMs: 1, workers: false, botName: bot.name }), botName: bot.name, allowlist: [] }),
  })
  const turn = await reg.adopt('coder', '이어가기: CONTINUE.md 를 읽어')
  assert.ok(turn)
  assert.deepEqual(prepared, ['coder'])
  assert.ok(await reg.adopt(reg.defaultId, '이어가기'))
  assert.deepEqual(prepared, ['coder'], 'the default bot is not prepared again')
  assert.equal(reg.all().length, 2)
})

test('P2: leases, worker sessions, snapshot with archive, agent bot restore', async () => {
  const { buildSnapshot, parseTranscript } = await import('../src/continuity/snapshot.ts')
  const root = tmp('p2')
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const a = fakeInstall(join(root, 'pc1'))
  // An agent bot (Claude Code) working in a project folder with a git remote.
  const proj = join(root, 'pc1', 'work', 'webapp')
  mkdirSync(join(proj, '.git'), { recursive: true })
  writeFileSync(join(proj, '.git', 'config'), '[remote "origin"]\n\turl = https://example.com/me/webapp.git\n')
  const bj = JSON.parse(readFileSync(join(a.state, 'bots.json'), 'utf8'))
  bj.bots.push({ id: 'cc', name: 'Claude', purpose: '웹앱', provider: 'claude-code', folder: proj, createdAt: 2 })
  writeFileSync(join(a.state, 'bots.json'), JSON.stringify(bj))
  writeFileSync(join(a.state, 'turns-cc.json'), JSON.stringify([{ id: 'x1', prompt: '로그인 고쳐', startedAt: Date.UTC(2026, 11, 16, 8), events: [{ type: 'done', status: 'completed', text: '고쳤어요', at: Date.UTC(2026, 11, 16, 8, 2) }] }]))
  await connectLocal(a.state, remote, 'correct horse battery')
  const c = loadConfig(a.state)!
  let workerText = '빌드 중'
  const w = new ContinuityWriter({
    stateDir: a.state, config: c, defaultAgent: 'hermes',
    store: new GitStore({ dir: paths(a.state).repo, remote, helperDir: paths(a.state).root, conflictTag: c.pcId }),
    bots: () => botsFromState(a.state, { id: 'glass', name: 'Scinco', purpose: '기본', home: a.home, turnsFile: join(a.state, 'turns.json') }),
    workers: async (id) => (id === 'glass' ? [{ id: 'worker-abcdef123456', name: '사이트 배포', state: 'working' as const, summary: '배포 중', text: workerText, updatedAt: Date.UTC(2026, 11, 16, 9) }] : []),
  })
  assert.ok((await w.sync('p2')).pushed)
  const repo = paths(a.state).repo
  const lease = JSON.parse(readFileSync(join(repo, 'bots', 'glass', 'lease.json'), 'utf8'))
  assert.equal(lease.pc, c.pcId)
  const wdir = join(repo, 'bots', 'glass', 'sessions', `${c.pcId}-w-worker-abcde`)
  assert.ok(existsSync(join(wdir, 'meta.json.age')), readdirSync(join(repo, 'bots', 'glass', 'sessions')).join(' '))
  workerText = '배포 끝: 200 OK'
  await w.sync('p2b')
  const id = unlock(repo, 'correct horse battery')
  const chunk = readdirSync(join(wdir, 'transcript'))[0]
  const wt = decrypt(readFileSync(join(wdir, 'transcript', chunk)), [{ x25519: id }]).toString()
  assert.match(wt, /빌드 중[\s\S]*배포 끝/)
  assert.match(decrypt(readFileSync(join(repo, 'bots', 'glass', 'bot.json.age')), [{ x25519: id }]).toString(), /"agent": "hermes"/)

  // The phone's snapshot on this PC: main conversation + the worker.
  const snap = await buildSnapshot({ stateDir: a.state, bots: botsFromState(a.state, { id: 'glass', name: 'Scinco', purpose: '기본', home: a.home, turnsFile: join(a.state, 'turns.json') }), workers: async () => [{ id: 'w1', name: '사이트 배포', state: 'done', summary: '끝', updatedAt: 5 }] })
  const g = snap.bots.find((b) => b.id === 'glass')!
  assert.ok(g.sessions.some((s) => s.worker) && g.sessions.some((s) => s.messages.some((m) => /릴레이 배포해 줘/.test(m.text))))
  assert.ok(!JSON.stringify(snap).includes('abcdefghijklmnopqrstuvwxyz0123'), 'snapshot is redacted too')

  // New PC: restore. The agent bot gets its folder (existing <projectsDir>/webapp) and an inline prime.
  const b = { state: join(root, 'pc2', 'state'), homes: join(root, 'pc2', 'homes'), projects: join(root, 'pc2', 'src') }
  mkdirSync(b.state, { recursive: true })
  mkdirSync(join(b.projects, 'webapp'), { recursive: true })
  const res = await restore({ stateDir: b.state, repo: 'local/test', remote, secret: 'correct horse battery', defaultHome: join(b.homes, 'Scinco'), botsDir: join(b.homes, 'bots'), pcName: 'new-pc', projectsDir: b.projects, clone: false })
  const cc = res.bots.find((x) => x.id === 'cc')!
  assert.equal(cc.folder, join(b.projects, 'webapp'))
  assert.equal(cc.home, undefined)
  const spec = JSON.parse(readFileSync(join(b.state, 'bots.json'), 'utf8')).bots.find((x: { id: string }) => x.id === 'cc')
  assert.equal(spec.provider, 'claude-code')
  assert.equal(spec.folder, join(b.projects, 'webapp'))
  const prime = takePrimes(b.state).find((x) => x.botId === 'cc')!
  assert.match(prime.message, /로그인 고쳐/, 'agent bots get the conversation inline')
  // The phone sees the old PC's sessions (archive) on the new PC.
  const snap2 = await buildSnapshot({ stateDir: b.state, bots: [{ id: 'glass', name: 'Scinco', purpose: '', isDefault: true }, { id: 'cc', name: 'Claude', purpose: '' }] })
  assert.ok(snap2.bots[0].sessions.some((s) => s.messages.some((m) => /다음은|릴레이/.test(m.text))), JSON.stringify(snap2.bots[0].sessions.map((s) => s.title)))
  assert.ok(snap2.bots[0].sessions.some((s) => s.worker && /배포 끝/.test(s.messages.map((m) => m.text).join(' '))))

  // Leases: the new PC takes the restored bots on its first sync; the old PC then sees them elsewhere.
  const c2 = loadConfig(b.state)!
  const w2 = new ContinuityWriter({
    stateDir: b.state, config: c2, store: new GitStore({ dir: paths(b.state).repo, remote, helperDir: paths(b.state).root, conflictTag: c2.pcId }),
    bots: () => botsFromState(b.state, { id: 'glass', name: 'Scinco', purpose: '기본', home: join(b.homes, 'Scinco'), turnsFile: join(b.state, 'turns.json') }),
  })
  assert.ok((await w2.sync('take')).pushed)
  writeFileSync(join(a.home, 'MEMORY.md'), '- 옛 PC 에서 고친 기억\n')
  const r = await w.sync('old')
  assert.equal(r.elsewhere?.glass, c2.pcId)
  execFileSync('git', ['-C', paths(b.state).repo, 'pull', '-q'])
  const mem = decrypt(readFileSync(join(paths(b.state).repo, 'bots', 'glass', 'home', 'MEMORY.md.age')), [{ x25519: id }]).toString()
  assert.ok(!mem.includes('옛 PC 에서 고친 기억'), 'the old PC no longer writes a bot another PC holds')
  // "이 PC 로 가져오기" on the old PC takes it back.
  w.takeLeases(['glass'])
  const r2 = await w.sync('back')
  assert.equal(r2.elsewhere?.glass, undefined)
  assert.equal(r2.elsewhere?.cc, c2.pcId, 'only the bot taken back moves')
  assert.equal(parseTranscript('### 사용자 · 2026-12-16 03:00\n\n안녕\n\n### Bot · 2026-12-16 03:01 · 도구 1개\n\n네\n\n', 'Bot').map((m) => m.role).join(','), 'user,bot')
})

test('archive: other PCs\' sessions into this PC\'s phone history', async () => {
  const { buildArchive } = await import('../src/continuity/restore.ts')
  const { buildSnapshot } = await import('../src/continuity/snapshot.ts')
  const root = tmp('ar')
  const remote = join(root, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const a = fakeInstall(join(root, 'pc1'))
  await connectLocal(a.state, remote, 'correct horse battery')
  await writerFor(a.state, a.home, remote, 'old-pc').sync('a')
  const b = join(root, 'pc2')
  mkdirSync(b, { recursive: true })
  const repo = join(b, 'repo')
  execFileSync('git', ['clone', '-q', remote, repo])
  mkdirSync(paths(b).root, { recursive: true })
  assert.equal(buildArchive(b, repo, unlock(repo, 'correct horse battery'), 'zzzz'), 2)
  const snap = await buildSnapshot({ stateDir: b, bots: [{ id: 'glass', name: 'Scinco', purpose: '', isDefault: true }] })
  assert.ok(snap.bots[0].sessions[0].messages.some((m) => /릴레이 배포해 줘/.test(m.text)))
  assert.equal(buildArchive(b, repo, unlock(repo, 'correct horse battery'), 'pc1aaaaa'), 0, 'this PC\'s own sessions are not archived')
})
