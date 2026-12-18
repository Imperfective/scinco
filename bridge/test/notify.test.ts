// The notification queue of one bridge (notify.ts): what becomes an event, for whom, and when it leaves.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Notifier, OFFERS, TTL, WIDGET_LINE, WIDGET_ROWS, cleanLine, type NotifySource, type TurnNews } from '../src/notify.ts'
import { TurnManager } from '../src/turns.ts'
import { changedAt, IN_USE_MS, inUse, lowest, ownLimit, providersInUse, tightest, USAGE_OLD_MS, type Tightest } from '../src/usage.ts'
import type { Adapter, Emit, SessionInfo } from '../src/types.ts'

const ID = 'abcd-efgh-jkmn'
const MIN = 60_000

function world(o: { file?: string; limit?: () => Promise<Tightest | undefined>; limits?: () => Promise<Array<Tightest & { pc: string }>>; lookMs?: number } = {}) {
  const w = {
    now: 1_800_000_000_000,
    devices: new Set(['d_1', 'd_2']),
    rows: [] as SessionInfo[],
    news: [] as TurnNews[],
    far: [] as SessionInfo[],
    fail: false,
    n: undefined as unknown as Notifier,
    make: () => new Notifier({
      now: () => w.now, bridgeId: ID, pcName: () => 'Desk', device: (d) => w.devices.has(d), ...(o.file ? { file: o.file } : {}), ...(o.limit ? { limit: o.limit } : {}), ...(o.limits ? { limits: o.limits } : {}), ...(o.lookMs ? { lookMs: o.lookMs } : {}),
      sources: async (): Promise<NotifySource[]> => [
        { ref: 'glass', name: 'Scinco', news: () => w.news, sessions: async () => (w.fail ? Promise.reject(new Error('orca is away')) : w.rows) },
        { ref: 'pc-11111111', name: 'Laptop', pc: 'Laptop', sessions: async () => w.far },
      ],
    }),
    row: (id: string, state: SessionInfo['state'], summary = 'x', extra: Partial<SessionInfo> = {}): SessionInfo => ({ id, name: `Task ${id}`, state, summary, updatedAt: w.now, ...extra }),
    /** A phone with its code, tied to its glasses. */
    phone: async (device: string, recipient: string, want: Record<string, unknown> = {}) => {
      const { code } = await w.n.bind(device, { lang: 'en', ...want })
      assert.ok(await w.n.widget(code, recipient))
      return code
    },
    /** The next poll, one minute later. */
    poll: async (recipient: string, ids: string[] = []) => {
      w.now += MIN
      const r = await w.n.poll(recipient, ids)
      return r && r.offer
    },
  }
  w.n = w.make()
  return w
}

test('queue: what is there when the phone binds is no news; a finished session comes once and stays until acknowledged', async () => {
  const w = world()
  w.rows = [w.row('a', 'done'), w.row('b', 'working')]
  await w.phone('d_1', 'r1')
  assert.equal(await w.poll('r1'), null)
  w.rows = [w.row('a', 'done', 'x', { updatedAt: w.now - 10 * MIN }), { ...w.row('b', 'done', '**All 12** tests pass'), updatedAt: w.now + MIN }]
  const first = await w.poll('r1')
  assert.equal(first!.title, 'Done · Task b')
  assert.equal(first!.description, 'All 12 tests pass')
  assert.equal((await w.poll('r1'))!.id, first!.id, 'the same id until it is acknowledged')
  assert.equal(await w.poll('r1', [first!.id]), null)
  assert.equal(await w.poll('r1', [first!.id]), null, 'a repeated acknowledgement changes nothing')
})

test('queue: a question comes first and leaves when it is answered; a failed session is called failed', async () => {
  const w = world()
  w.rows = [w.row('a', 'working'), w.row('b', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'done', 'could not push', { failed: true }), w.row('b', 'answer', 'Merge it?')]
  const q = await w.poll('r1')
  assert.equal(q!.title, 'Needs your answer · Task b')
  w.rows = [w.rows[0], w.row('b', 'working')]
  const f = await w.poll('r1')
  assert.equal(f!.title, 'Failed · Task a', 'answered: the question is gone without an acknowledgement')
  assert.equal(await w.poll('r1', [f!.id]), null)
})

test('queue: a session that runs again takes its old news back', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'done')]
  assert.ok(await w.poll('r1'))
  w.rows = [w.row('a', 'working')]
  assert.equal(await w.poll('r1'), null)
})

test('queue: a list that cannot be read keeps its questions, and a session that ended meanwhile is still found', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'answer', 'Go on?')]
  const q = await w.poll('r1')
  w.fail = true
  assert.equal((await w.poll('r1'))!.id, q!.id)
  const ended = w.now
  w.now += 3 * MIN
  await w.poll('r1')
  w.fail = false
  w.rows = [w.row('a', 'working'), w.row('new', 'done', 'quick one', { updatedAt: ended })]
  assert.equal((await w.poll('r1'))!.title, 'Done · Task new')
})

test('queue: old events expire', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'done')]
  assert.ok(await w.poll('r1'))
  w.now += TTL.done
  assert.equal(await w.poll('r1'), null)
  // Finished long ago, noticed only now: too old to show.
  w.rows = [w.row('a', 'working')]
  await w.poll('r1')
  w.rows = [w.row('a', 'done', 'y', { updatedAt: w.now - TTL.done })]
  assert.equal(await w.poll('r1'), null)
})

test('queue: a burst becomes one notification, its acknowledgement covers all; the queue is bounded', async () => {
  const w = world()
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = ['a', 'b', 'c', 'd'].map((x) => w.row(x, 'done'))
  const d = await w.poll('r1')
  assert.equal(d!.title, '4 updates')
  for (const x of ['a', 'b', 'c', 'd']) assert.match(d!.description, new RegExp(`Task ${x}`))
  assert.equal((await w.poll('r1'))!.id, d!.id)
  assert.equal(await w.poll('r1', [d!.id]), null)
  w.rows = Array.from({ length: 200 }, (_, i) => w.row(`q${i}`, 'answer', `q ${i}?`))
  assert.match((await w.poll('r1'))!.title, /^Needs your answer/)
  assert.ok((w.n as any).s.events.length <= 60)
})

test('queue: an event whose acknowledgement was lost does not block the others', async () => {
  const w = world()
  w.rows = [w.row('a', 'working'), w.row('b', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'answer', 'old?'), w.row('b', 'working')]
  const old = await w.poll('r1')
  for (let i = 1; i < OFFERS; i++) assert.equal((await w.poll('r1'))!.id, old!.id)
  w.rows = [w.rows[0], w.row('b', 'done', 'b is ready')]
  const next = await w.poll('r1')
  assert.equal(next!.description, 'b is ready')
  assert.equal((await w.poll('r1', [next!.id]))!.id, old!.id, 'it is still offered afterwards')
})

test('seen: what the owner saw in the app, or stopped there, does not pop up', async () => {
  const w = world()
  w.rows = [w.row('a', 'working'), w.row('b', 'working'), w.row('c', 'working')]
  await w.phone('d_1', 'r1')
  await w.phone('d_2', 'r2')
  w.now += MIN
  w.rows = [w.row('a', 'answer', 'ok?'), w.row('b', 'working'), w.row('c', 'working')]
  w.news = [{ key: 't:1', kind: 'report', at: w.now, text: 'All good' }]
  await w.n.seen('d_1', [{ bot: 'glass', session: 'a' }, { bot: 'glass', session: '*', kind: 'report' }])
  assert.equal(await w.poll('r1'), null, 'told before the bridge had even looked')
  assert.match((await w.poll('r2'))!.title, /Task a/, 'another phone still gets it')
  w.n.closed('b')
  w.rows = [w.rows[0], w.row('b', 'done', 'stopped'), w.row('c', 'working')]
  assert.equal(await w.poll('r1'), null, 'stopping it was the owner')
  // Garbage from a client is ignored.
  await w.n.seen('d_1', [null, 3, { session: 5 }])
  await w.n.seen('d_1', 'x')
})

test('seen: right after a poll, before the next look', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  await w.phone('d_1', 'r1')
  assert.equal(await w.poll('r1'), null)
  w.rows = [w.row('a', 'answer', 'quick?')]
  w.news = [{ key: 'q:1', kind: 'answer', at: w.now, text: 'and this?' }]
  await w.n.seen('d_1', [{ bot: 'glass', session: 'a' }, { bot: 'glass', session: 'main' }])
  assert.equal(await w.poll('r1'), null)
})

test('turns: a conversation ends, fails, asks and reports, each once; a command is never shown', async () => {
  const w = world()
  await w.phone('d_1', 'r1', { kinds: ['answer', 'failed', 'done', 'report'] })
  w.now += MIN
  const curl = `curl -H "Authorization: Bearer ${'abcdefghijklmnop' + 1234}" https://x` // a made-up token
  w.news = [{ key: 'q:1', kind: 'answer', at: w.now, text: curl, command: curl }]
  const q = await w.poll('r1')
  assert.deepEqual([q!.title, q!.description], ['Needs your answer · Scinco', 'Asks to run a command (curl)'])
  w.news = [{ key: 't:1', kind: 'done', at: w.now, text: 'Done it' }]
  const d = await w.poll('r1', [q!.id])
  assert.equal(d!.title, 'Done · Scinco')
  assert.equal(await w.poll('r1', [d!.id]), null)
  assert.equal(await w.poll('r1'), null, 'the same turn is not news again')
})

test('a report together with the session it is about is one notification', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'done', '3 files')]
  w.news = [{ key: 't:9', kind: 'report', at: w.now, text: 'Task a is done, please look' }]
  const r = await w.poll('r1')
  assert.equal(r!.title, '2 updates')
  assert.match(r!.description, /Task a: 3 files/)
  assert.equal(await w.poll('r1', [r!.id]), null)
})

test('kinds: off means off; turned on again it starts from now', async () => {
  const w = world()
  w.rows = [w.row('a', 'working')]
  const code = await w.phone('d_1', 'r1', { kinds: ['answer'] })
  w.now += MIN
  w.rows = [w.row('a', 'done')]
  assert.equal(await w.poll('r1'), null)
  assert.deepEqual((await w.n.bind('d_1', { code, lang: 'en', kinds: ['answer', 'done'] })).kinds, ['answer', 'done'])
  assert.equal(await w.poll('r1'), null)
  w.rows = [w.row('a', 'done'), w.row('b', 'done')]
  assert.match((await w.poll('r1'))!.title, /Task b/)
})

test('codes: wrong, used by other glasses, replaced, and revoked', async () => {
  const w = world()
  const code = await w.phone('d_1', 'r1')
  w.now += MIN
  w.rows = [w.row('a', 'answer', 'secret question?')]
  assert.equal(await w.n.widget(`${ID}.${'A'.repeat(43)}`, 'rX'), null)
  assert.equal(await w.n.widget(code.replace(ID, 'zzzz-zzzz-zzzz'), 'rX'), null)
  for (const bad of ['', 'x', null, 5, `${ID}.`, `${ID}.short`]) assert.equal(await w.n.widget(bad, 'rX'), null)
  assert.equal(await w.n.poll('rX', []), null, 'an unknown recipient')
  assert.equal(await w.n.poll('', []), null)
  assert.equal(await w.n.poll(undefined, []), null)
  // A copied code with other glasses: refused, and the first ones go on.
  assert.equal(await w.n.widget(code, 'rX'), null)
  assert.equal(await w.n.poll('rX', []), null)
  assert.ok(await w.poll('r1'))
  // New glasses: the phone page gets a new code, the old one is over, and nothing is given twice.
  const given = (await w.poll('r1'))!
  await w.poll('r1', [given.id])
  const again = await w.n.bind('d_1', { code, lang: 'en' })
  assert.notEqual(again.code, code)
  assert.equal(await w.n.widget(code, 'r1'), null)
  assert.ok(await w.n.widget(again.code, 'r1b'))
  assert.equal(await w.poll('r1b'), null)
  assert.equal(await w.n.poll('r1', []), null)
  assert.equal((await w.n.bind('d_1', { code: again.code, lang: 'en' })).code, again.code, 'a good code stays')
  // Another device cannot keep using this one's code.
  assert.notEqual((await w.n.bind('d_2', { code: again.code, lang: 'en' })).code, again.code)
  // Cut off.
  w.devices.delete('d_1')
  assert.equal(await w.n.widget(again.code, 'r1b'), null)
  assert.equal(await w.n.poll('r1b', []), null)
})

test('other PCs: named in the title, and left to their own bridge when the phone has it too', async () => {
  const w = world()
  w.far = [w.row('f', 'working')]
  await w.phone('d_1', 'r1')
  await w.phone('d_2', 'r2', { peers: ['  LAPTOP '] })
  w.now += MIN
  w.far = [w.row('f', 'answer', 'Deploy?')]
  assert.equal((await w.poll('r1'))!.title, 'Needs your answer · Task f (Laptop)')
  assert.equal(await w.poll('r2'), null)
})

test('a restart keeps the bindings, the queue and what was given; the file holds no code and no recipient', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'notify-')), 'notify.json')
  const w = world({ file })
  w.rows = [w.row('a', 'working'), w.row('b', 'working')]
  const code = await w.phone('d_1', 'recipient-one')
  w.now += MIN
  w.rows = [w.row('a', 'answer', 'one?'), w.row('b', 'answer', 'two?')]
  const one = await w.poll('recipient-one')
  const two = await w.poll('recipient-one', [one!.id])
  w.n = w.make()
  assert.equal((await w.poll('recipient-one'))!.id, two!.id)
  assert.equal(await w.poll('recipient-one', [two!.id]), null)
  const text = readFileSync(file, 'utf8')
  assert.ok(!text.includes(code.split('.')[1]) && !text.includes('recipient-one'))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  w.devices.clear()
  w.n.prune()
  assert.ok(!readFileSync(file, 'utf8').includes('one?'), 'the last phone is gone: so is the queue')
})

test('languages: each phone in its own', async () => {
  const w = world()
  await w.phone('d_1', 'r1', { lang: 'ko' })
  w.now += MIN
  w.rows = [w.row('a', 'answer', '합칠까요?')]
  assert.equal((await w.poll('r1'))!.title, '확인 필요 · Task a')
})

test('widget: a row keeps up to WIDGET_LINE characters of its text, for the relay to wrap', async () => {
  const w = world()
  const code = await w.phone('d_1', 'r1', { lang: 'ko' })
  const long = '결론 부분을 요약형으로 바꿀까요? '.repeat(20)
  w.rows = [w.row('a', 'answer', long), w.row('b', 'working', '짧은 줄')]
  w.now += MIN
  const view = (await w.n.widget(code, 'r1'))!
  assert.deepEqual(view.rows.map((r) => r.title), ['Task a', 'Task b'])
  assert.equal([...view.rows[0].line].length, WIDGET_LINE)
  assert.ok(view.rows[0].line.endsWith('…') && long.startsWith(view.rows[0].line.slice(0, -1).trimEnd()))
  assert.equal(view.rows[1].line, '짧은 줄')
})

test('widget: the board gets up to WIDGET_ROWS rows, the PC clock, whose they are, and since when they work (when known)', async () => {
  const w = world()
  w.rows = [w.row('a', 'working'), w.row('c', 'done')]
  const code = await w.phone('d_1', 'r1')
  // A minute later: b is new, c works again. The look before was a minute ago, so both started about now.
  w.now += MIN
  const started = w.now
  w.rows = [w.row('a', 'working'), w.row('b', 'working'), w.row('c', 'working')]
  w.far = [w.row('f', 'done')]
  let view = (await w.n.widget(code, 'r1'))!
  assert.equal(view.now, w.now)
  const by = (id: string) => view.rows.find((r) => r.title === `Task ${id}`)!
  assert.equal(by('a').since, undefined, 'already working at the first look: its start is not known')
  assert.equal(by('b').since, started)
  assert.equal(by('c').since, started)
  assert.equal(by('b').bot, 'Scinco')
  assert.equal(by('f').pc, 'Laptop')
  assert.equal(by('f').bot, undefined, "another PC's own list: no bot name")
  // The start stays while it works, and goes when it is done.
  w.now += 10 * MIN
  w.rows = [w.row('a', 'working'), w.row('b', 'working'), w.row('c', 'done')]
  view = (await w.n.widget(code, 'r1'))!
  assert.equal(by('b').since, started)
  assert.equal(by('c').since, undefined)
  // After a long time without a look, a work that is new to the bridge may have started long ago.
  w.now += 60 * MIN
  w.rows = [...w.rows, w.row('d', 'working')]
  view = (await w.n.widget(code, 'r1'))!
  assert.equal(by('d').since, undefined)
  // Many works: the first WIDGET_ROWS rows, questions first; the counts have them all.
  w.now += MIN
  w.rows = Array.from({ length: WIDGET_ROWS + 3 }, (_, i) => w.row(`m${i}`, i === 7 ? 'answer' : 'working', 'x', { updatedAt: w.now - i * 1000 }))
  w.far = []
  view = (await w.n.widget(code, 'r1'))!
  assert.equal(view.rows.length, WIDGET_ROWS)
  assert.equal(view.rows[0].title, 'Task m7')
  assert.deepEqual(view.counts, { answer: 1, working: WIDGET_ROWS + 2, done: 0 })
})

test('cleanLine: one plain line without markdown or secrets', () => {
  assert.equal(cleanLine('# Result\n\n- **Fixed** the `login` bug, see [the PR](https://x.test/1)\n- tests pass'), 'Result Fixed the login bug, see the PR tests pass')
  assert.equal(cleanLine('Look:\n```sh\nrm -rf /\n```\ndone'), 'Look: done')
  assert.equal(cleanLine('snake_case_name stays'), 'snake_case_name stays')
  const ghp = 'ghp_' + 'a1B2'.repeat(9)
  for (const [bad, secret] of [
    [`use ${ghp} now`, ghp], ['password: hunter2 ok', 'hunter2'], ['DB_PASSWORD=abc123', 'abc123'], ['비밀번호는 qwer1234 입니다', 'qwer1234'],
    ['Authorization: Bearer abcdefghijklmnop1234', 'abcdefghijklmnop1234'], ['id Zx81kQp0LmN7vB3cR5tY9wEa here', 'Zx81kQp0LmN7vB3cR5tY9wEa'],
    ['postgres://u:pa55word@db/x', 'pa55word'],
  ]) assert.ok(!cleanLine(bad).includes(secret), cleanLine(bad))
  assert.equal([...cleanLine('가'.repeat(500), 160)].length, 160)
  assert.equal(cleanLine(''), '')
})

test('TurnManager.news: question, answer, stop, failure, report', async () => {
  let emit!: Emit
  let publish!: (t: string) => void
  let finish!: () => void
  const adapter: Adapter = {
    name: 't', approve: async () => {}, stop: async () => {}, watch: (p) => void (publish = p),
    start: (_i, _t, e) => (emit = e, { finished: new Promise<void>((r) => (finish = r)) }),
  }
  const m = new TurnManager({ adapter, allowlist: [], botName: 'B' })
  const before = Date.now()
  m.startTurn('go')
  assert.deepEqual(m.news(), [])
  // The bot's own row on the Widget's board: working since its turn started.
  const main = m.mainSession()
  assert.equal(main.state, 'working')
  assert.ok(main.since! >= before && main.since! <= Date.now())
  emit({ type: 'approval_request', id: 'a1', summary: 'Run it?', choices: ['once', 'deny'], command: 'git push' })
  assert.deepEqual(m.news().map((n) => [n.key, n.kind, n.command]), [['q:a1', 'answer', 'git push']])
  await m.approve('a1', 'once')
  assert.deepEqual(m.news(), [])
  emit({ type: 'done', status: 'completed', text: 'ok' })
  finish()
  m.startTurn('two')
  emit({ type: 'done', status: 'failed', text: 'boom' })
  m.startTurn('three')
  emit({ type: 'done', status: 'cancelled' })
  publish('a worker finished')
  publish('Decision needed: merge?\n- Yes\n- No')
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(m.news().map((n) => n.kind), ['done', 'failed', 'report', 'answer'])
  await m.stop() // the question is put away: not a report
  assert.deepEqual(m.news().map((n) => n.kind), ['done', 'failed', 'report'])
})

test('widget: what is left of the account goes with the board when known and trusted; nothing otherwise (1.0.6)', async () => {
  const at = 1_800_000_000_000
  const week = { kind: 'weekly' as const, left: 38, minutes: 10080, resetsAt: at + 3 * 86_400_000, applies: true }
  const five = { kind: 'session' as const, left: 12, minutes: 300, resetsAt: at + 3600_000, applies: true }
  const fable = { kind: 'model' as const, model: 'Fable', left: 0, minutes: 10080, resetsAt: at + 86_400_000, applies: false }
  // The tightest window of the model in use; another model's own limit does not count.
  assert.deepEqual(tightest({ at, windows: [week, five, fable] }, at), { kind: 'session', minutes: 300, left: 12, at, resetsAt: at + 3600_000 })
  assert.equal(tightest({ at, windows: [week] }, at + USAGE_OLD_MS + 1), undefined, 'read too long ago: no number')
  assert.equal(tightest({ at, windows: [five] }, at + 3600_000), undefined, 'reset since it was read')
  assert.equal(tightest({ at, windows: [fable] }, at), undefined)
  assert.equal(tightest(undefined), undefined)
  assert.equal(lowest([undefined, tightest({ at, windows: [week] }, at), tightest({ at, windows: [five] }, at)])!.left, 12, 'several accounts: the one closest to running out')
  assert.equal(lowest([undefined]), undefined)

  const limit = { kind: 'weekly' as const, minutes: 10080, left: 38, at }
  const w = world({ limit: async () => limit })
  w.rows = [w.row('a', 'working')]
  const code = await w.phone('d_1', 'r1')
  assert.deepEqual((await w.n.widget(code, 'r1'))!.limit, limit)
  // Not known (or a bridge without a reader): the field is absent, the board as before.
  const none = world({ limit: async () => undefined })
  const c2 = await none.phone('d_1', 'r1')
  assert.ok(!('limit' in (await none.n.widget(c2, 'r1'))!))
  const failing = world({ limit: async () => Promise.reject(new Error('orca is away')) })
  const c3 = await failing.phone('d_1', 'r1')
  const v = (await failing.n.widget(c3, 'r1'))!
  assert.ok(!('limit' in v) && Array.isArray(v.rows), 'a failed read costs the board nothing')
})

test('widget: the PCs this one reaches send theirs beside its own, named; one the phone reaches itself is left to its bridge (1.0.7)', async () => {
  const at = 1_800_000_000_000
  const home = { kind: 'weekly' as const, minutes: 10080, left: 41, at, pc: 'Home  PC\n' }
  const lab = { kind: 'session' as const, minutes: 300, left: 12, at, pc: 'Lab' }
  const w = world({ limits: async () => [home, lab] })
  const code = await w.phone('d_1', 'r1')
  const v = (await w.n.widget(code, 'r1'))!
  assert.ok(!('limit' in v), 'this PC\'s own stays its own')
  assert.deepEqual(v.limits, [{ ...home, pc: 'Home PC' }, lab])
  // The phone also has Lab's own bridge: Lab is not told twice.
  const c2 = await w.phone('d_2', 'r2', { peers: ['lab'] })
  assert.deepEqual((await w.n.widget(c2, 'r2'))!.limits, [{ ...home, pc: 'Home PC' }])
  // None, or a hub that cannot tell: no field at all, the view as 1.0.6 sends it.
  for (const limits of [async () => [], async () => Promise.reject(new Error('away')), () => new Promise<never>(() => {})]) {
    const x = world({ limits: limits as any, lookMs: 50 })
    const c = await x.phone('d_1', 'r1')
    assert.ok(!('limits' in (await x.n.widget(c, 'r1'))!))
  }
})

test('widget: only the accounts in use count, by any agent of Orca here or any bot, so an idle one does not stand in', async () => {
  const now = 1_800_000_000_000
  const H = 3600_000
  const at = now - 60_000
  const read = { claude: { at, windows: [{ kind: 'weekly', left: 88, minutes: 10080, resetsAt: now + 86_400_000, applies: true }, { kind: 'model', model: 'Fable', left: 4, minutes: 10080, resetsAt: now + 86_400_000, applies: false }] },
    codex: { at, windows: [{ kind: 'session', left: 9, minutes: 300, resetsAt: now + H, applies: true }] } } as const
  const asked: string[] = []
  const usage = {
    get: async (agent: string, models: Array<string | null | undefined>) => {
      asked.push(agent)
      const u = (read as any)[agent]
      return u && { at: u.at, windows: u.windows.map((w: any) => ({ ...w, applies: w.kind !== 'model' || models.some((m) => m && /fable/i.test(m)) })) }
    },
  }
  const limit = (agents: any[], bots: any[] = []) => ownLimit({ usage, agents: async () => agents, bots }, now)

  // In use: working or waiting (Orca's words or the bridge's), or changed within the last five hours.
  for (const state of ['working', 'waiting', 'blocked', 'answer']) assert.equal(inUse({ state, updatedAt: now - 9 * H }, now), true, state)
  assert.equal(inUse({ state: 'done', updatedAt: now - IN_USE_MS }, now), true)
  assert.equal(inUse({ state: 'done', updatedAt: now - IN_USE_MS - 1 }, now), false)
  assert.equal(inUse({ state: 'idle' }, now), false, 'never active')
  // The shape `orca agent list --json` really gives (keys as Orca 1.x prints them; values made up): updatedAt is a
  // number of milliseconds. Seconds or an ISO date, should a later Orca print one, read the same.
  const row = { orcaSessionId: 'sess-1', kind: 'agent', agent: 'claude', state: 'done', worktreeId: 'wt-1', workspace: 'ws',
    repo: 'repo', hostId: 'local', paneKey: 'pane-1', title: 'A made-up task', lastAssistantMessage: 'done', updatedAt: now - H }
  assert.equal(inUse(row, now), true, 'real shape, an hour ago')
  assert.equal(inUse({ ...row, updatedAt: now - 6 * H }, now), false, 'real shape, six hours ago')
  assert.equal(inUse({ ...row, updatedAt: Math.floor((now - H) / 1000) }, now), true, 'seconds')
  assert.equal(inUse({ ...row, updatedAt: new Date(now - H).toISOString() }, now), true, 'ISO date')
  assert.equal(inUse({ ...row, updatedAt: String(now - 6 * H) }, now), false, 'milliseconds as text')
  for (const v of [null, undefined, '', 'soon', NaN, -1, 0]) assert.equal(changedAt(v), undefined, String(v))
  assert.deepEqual([...providersInUse([{ agent: 'claude-code', state: 'working' }, { agent: 'codex', state: 'done', updatedAt: now - 6 * H }, { agent: 'acp:gemini', state: 'working', hostId: 'ssh:nas' }, { state: 'working' }], now)], ['claude'],
    'claude-code is claude; an agent on an SSH machine uses that machine\'s account; one without a tool says nothing')

  // A hub whose agents and bots all sit idle: no number rather than its unused 88%, and nothing is read.
  assert.equal(await limit([{ agent: 'claude', state: 'done', updatedAt: now - 8 * H }]), undefined)
  assert.deepEqual(asked, [])
  // An Orca bot of this PC works (not one of the bridge's): its account counts.
  assert.equal((await limit([{ agent: 'claude', state: 'working' }]))!.left, 88, 'the model\'s own window does not apply: no model known')
  // Two accounts in use: the lowest, codex here.
  assert.deepEqual(await limit([{ agent: 'claude', state: 'working' }, { agent: 'codex', state: 'done', updatedAt: now - H }]), { kind: 'session', minutes: 300, left: 9, at, resetsAt: now + H })
  // A bridge bot in use tells its model: Fable's own window then applies.
  const bot = (state: 'working' | 'done', model: string, updatedAt?: number) => ({ main: { state, ...(updatedAt ? { updatedAt } : {}) }, settings: async () => ({ agent: 'claude', model, modelLabel: null }) })
  assert.equal((await limit([], [bot('working', 'fable')]))!.left, 4)
  assert.equal((await limit([{ agent: 'claude', state: 'working' }], [bot('done', 'fable', now - 7 * H)]))!.left, 88, 'an idle bot\'s model does not count')
  // Orca cannot be asked, a bot's settings fail: the rest still counts.
  const failing = { main: { state: 'working' as const }, settings: async () => { throw new Error('orca is away') } }
  assert.equal((await ownLimit({ usage, agents: async () => { throw new Error('no orca') }, bots: [failing, bot('working', 'opus')] }, now))!.left, 88)
  assert.equal(await limit([]), undefined)
})
