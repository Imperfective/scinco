// A paired PC's limits on the hub (pc-limits.ts): what the PC's job sent is untrusted; anything wrong shows nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_REPORT_BYTES, MAX_SKEW_MS, PcLimits, parseReport as parse, usageOf } from '../src/pc-limits.ts'
import { tightest } from '../src/usage.ts'

const at = 1_800_000_000_000
const week = { kind: 'weekly', left: 41, minutes: 10080, resetsAt: at + 86_400_000 }
const five = { kind: 'session', left: 12, minutes: 300, resetsAt: at + 3600_000 }
const good = { v: 1, sent: at, limits: { claude: { at, windows: [week] }, codex: { at: at - 60_000, windows: [five, { ...week, left: 70 }] } } }
const text = (x: unknown) => JSON.stringify(x)
// Arrived on the hub as it was sent, unless a test says otherwise.
const parseReport = (t: string, received = at) => parse(t, received)

test('a report: per provider its windows, every one applying; an agent picks its own provider', () => {
  const r = parseReport(text(good))!
  assert.deepEqual([...r.keys()], ['claude', 'codex'])
  assert.deepEqual(usageOf(r, 'claude-code'), { at, windows: [{ ...week, applies: true }] })
  assert.equal(tightest(usageOf(r, 'codex'), at)!.left, 12)
  for (const agent of ['opencode', undefined, '']) assert.equal(usageOf(r, agent), undefined, String(agent))
  assert.equal(usageOf(undefined, 'claude'), undefined)
  // A provider without windows says nothing.
  assert.equal(usageOf(parseReport(text({ v: 1, sent: at, limits: { claude: { at, windows: [] } } })), 'claude'), undefined)
  // Fields the hub does not use are never passed on.
  const extra = parseReport(text({ v: 1, sent: at, limits: { claude: { at, windows: [{ ...week, note: 'x@example.com' }], account: 'x@example.com' } } }))!
  assert.doesNotMatch(JSON.stringify(usageOf(extra, 'claude')), /example/)
})

test('anything wrong in a report shows nothing for that PC', () => {
  const bad: unknown[] = [
    'not json', '', 'null', '[]', text({ v: 2, limits: {} }), text({ limits: {} }), text({ v: 1, sent: at, limits: [] }),
    text({ v: 1, sent: at, limits: { Claude: { at, windows: [week] } } }), text({ v: 1, sent: at, limits: { 'a b': { at, windows: [week] } } }),
    text({ v: 1, sent: at, limits: { claude: { at: 'now', windows: [week] } } }), text({ v: 1, limits: { claude: { at, windows: [week] } } }),
    text({ v: 1, sent: 'now', limits: {} }), text({ v: 1, sent: at, limits: { claude: { at: 12, windows: [week] } } }),
    text({ v: 1, sent: at, limits: { claude: { at, windows: 'all' } } }),
    ...[{ left: 101 }, { left: -1 }, { left: 3.5 }, { left: '41' }, { minutes: -5 }, { kind: 'model', model: 'Fable' }, { kind: 'daily' }, { resetsAt: 'Fri' }, { resetsAt: 5 }]
      .map((w) => text({ v: 1, sent: at, limits: { claude: { at, windows: [{ ...week, ...w }] } } })),
    text({ v: 1, sent: at, limits: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${i}`, { at, windows: [week] }])) }),
    text({ v: 1, sent: at, limits: { claude: { at, windows: Array(7).fill(week) } } }),
    text({ ...good, pad: 'x'.repeat(MAX_REPORT_BYTES) }),
  ]
  for (const b of bad) assert.equal(parseReport(b as string), undefined, String(b).slice(0, 80))
  assert.ok(parseReport(text({ v: 1, sent: at, limits: {} })), 'an account with no limits is a report with none')
})

test('the folder: one file per PC, read again only when it changed; a missing, oversized or misnamed one is nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const l = new PcLimits(dir, 0)
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'that PC sent nothing yet')
    const now = (x: typeof good) => ({ ...x, sent: Date.now(), limits: { claude: { ...x.limits.claude, at: Date.now() } } })
    // As the hub's forced command writes it: a new file, renamed into place.
    const file = join(dir, 'pc-1a2b3c4d.json')
    let n = 0
    const arrive = (body: string, time?: Date) => {
      const tmp = join(dir, `pc-1a2b3c4d.${++n}`)
      writeFileSync(tmp, body)
      if (time) utimesSync(tmp, time, time)
      renameSync(tmp, file)
    }
    // Both arrive within the same second, on a file system whose times step in whole seconds.
    const second = new Date(Math.floor(Date.now() / 1000) * 1000)
    const body = text(now(good))
    arrive(body, second)
    const first = l.read('pc-1a2b3c4d')!
    assert.equal(first.get('claude')!.windows[0].left, 41)
    assert.equal(l.read('pc-1a2b3c4d'), first, 'unchanged: not read again')
    // The next report, the same size, with the very same file time: still the new one.
    const before = statSync(file).mtimeMs
    const next = body.replace(/"sent":(\d+)/, (_, d) => `"sent":${Number(d) + 1}`).replace('"left":41', '"left":40')
    assert.equal(Buffer.byteLength(next), statSync(file).size, 'the same size')
    arrive(next, second)
    assert.equal(statSync(file).mtimeMs, before, 'the same file time')
    assert.equal(l.read('pc-1a2b3c4d')!.get('claude')!.windows[0].left, 40, 'a new report')
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), text(good) + ' '.repeat(MAX_REPORT_BYTES))
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'cut off at the hub: too long')
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), '{"v":1,"limits":{"claude"')
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'half a file')
    for (const id of ['../pc-1a2b3c4d', 'pc-1A2B3C4D', 'pc-1a2b3c4', 'notes']) assert.equal(l.read(id), undefined, id)
    // Within the check time a read is not repeated.
    const slow = new PcLimits(dir, 60_000)
    writeFileSync(join(dir, 'pc-00000000.json'), text(now(good)))
    assert.ok(slow.read('pc-00000000', 1000))
    rmSync(join(dir, 'pc-00000000.json'))
    assert.ok(slow.read('pc-00000000', 2000), 'cached')
    assert.equal(slow.read('pc-00000000', 70_000), undefined, 'gone after the check time')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the PC\'s clock does not decide: the reading\'s age as the PC sent it, counted on from its arrival on the hub', () => {
  const H = 3600_000
  const M = 60_000
  // Read a minute before it was sent; the PC's clock 3 hours ahead of the hub's, or 3 hours behind. Its reset times
  // are the provider's (true time, as the hub's clock): the 5-hour window resets in an hour, the weekly one in 3 days.
  const weekly = { kind: 'weekly', left: 60, minutes: 10080, resetsAt: at + 72 * H }
  const report = (off: number) => text({ v: 1, sent: at + off, limits: { codex: { at: at + off - M, windows: [{ ...five, resetsAt: at + H }, weekly] } } })
  for (const off of [3 * H, -3 * H, 0]) {
    const u = usageOf(parse(report(off), at), 'codex')!
    assert.equal(u.at, at - M, `${off}: a minute old when it arrived, on the hub's clock`)
    assert.deepEqual(u.windows.map((w) => w.resetsAt), [at + H, at + 72 * H], `${off}: reset times are instants, left as they are`)
    assert.equal(tightest(u, at + 29 * M)?.left, 12, `${off}: a wrong clock still gets its limit shown, the 5-hour one, not the looser weekly`)
    assert.equal(tightest(u, at + 29 * M)?.kind, 'session')
    assert.equal(tightest(u, at + 31 * M), undefined, `${off}: its job stopped: "한도 ?" after 30 minutes of the hub's time`)
  }
  // Dated far ahead (or behind): not shown at all, ever.
  for (const sent of [Date.UTC(2099, 0, 1), at + MAX_SKEW_MS + M, at - MAX_SKEW_MS - M]) {
    assert.equal(parse(text({ v: 1, sent, limits: { codex: { at: sent, windows: [five] } } }), at), undefined, new Date(sent).toISOString())
  }
  // Read "after" it was sent (a step of its clock): no younger than its arrival.
  assert.equal(usageOf(parse(text({ v: 1, sent: at, limits: { codex: { at: at + 10 * M, windows: [five] } } }), at), 'codex')!.at, at)
  // A reading dated ahead of the hub's own clock is never trusted (the Widget and the headers).
  assert.equal(tightest({ at: at + 10 * M, windows: [{ ...five, applies: true } as any] }, at), undefined)
  assert.ok(tightest({ at: at + 1000, windows: [{ ...five, applies: true } as any] }, at), 'seconds apart is fine')
})

test('the folder: the file\'s time on the hub is the arrival, whatever the report says', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const l = new PcLimits(dir, 0)
    const now = Date.now()
    const file = join(dir, 'pc-1a2b3c4d.json')
    // A PC 3 hours fast; its job stopped 31 minutes ago (the hub's clock).
    writeFileSync(file, text({ v: 1, sent: now + 3 * 3600_000 - 31 * 60_000, limits: { codex: { at: now + 3 * 3600_000 - 32 * 60_000, windows: [{ ...five, resetsAt: now + 6 * 3600_000 }] } } }))
    utimesSync(file, new Date(now - 31 * 60_000), new Date(now - 31 * 60_000))
    const u = usageOf(l.read('pc-1a2b3c4d', now), 'codex')!
    assert.ok(Math.abs(u.at - (now - 32 * 60_000)) < 2000, String(u.at - now))
    assert.equal(tightest(u, now), undefined, '"한도 ?" on the glasses, no line on the Widget')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the owner\'s switch: off drops the report and keeps none, survives a restart, on takes the next one (1.0.8)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const now = Date.now()
    const id = 'pc-1a2b3c4d'
    const report = join(dir, `${id}.json`)
    const fresh = () => text({ v: 1, sent: Date.now(), limits: { codex: { at: Date.now(), windows: [{ ...five, resetsAt: Date.now() + 3600_000 }] } } })
    const l = new PcLimits(dir, 60_000)
    assert.deepEqual(l.switches(), [], 'no PC sent anything: no switch')
    writeFileSync(report, fresh())
    writeFileSync(join(dir, 'pc-deadbeef.json.tmp'), 'x')
    writeFileSync(join(dir, 'notes.off'), 'x')
    assert.deepEqual(l.switches(), [{ id, on: true }], 'only reports of a PC id count')
    assert.ok(l.read(id), 'shown, and kept for a minute')

    assert.deepEqual(l.set(id, false, now), { id, on: false, since: now })
    assert.ok(!existsSync(report), 'the report goes at once')
    assert.equal(l.read(id), undefined, 'not shown, although a read was kept')
    assert.match(readFileSync(join(dir, `${id}.off`), 'utf8'), /^\{"v":1,"at":\d+\}\n$/)
    // A job that heard it (add-pc 1.0.8) only asks: the hub's forced command touches the file.
    const later = new Date(now + 5 * 60_000)
    utimesSync(join(dir, `${id}.off`), later, later)
    assert.deepEqual(l.switchOf(id), { id, on: false, since: now, pc: 'stopped', at: later.getTime() })

    // The bridge restarts (or is updated): still off. A 1.0.7 job cannot hear it and still sends: dropped, and said.
    const again = new PcLimits(dir, 0)
    writeFileSync(report, fresh())
    const sent = new Date(now + 6 * 60_000)
    utimesSync(report, sent, sent)
    assert.equal(again.read(id), undefined)
    assert.ok(!existsSync(report), 'what arrives while off is not kept')
    assert.deepEqual(again.switchOf(id, now + 7 * 60_000), { id, on: false, since: now, pc: 'sends', at: sent.getTime() })
    // The sweep (every half minute) clears one that nobody asked about.
    writeFileSync(report, fresh())
    again.sweep()
    assert.ok(!existsSync(report))
    assert.deepEqual(again.switches(now + 7 * 60_000), [{ id, on: false, since: now, pc: 'sends', at: sent.getTime() }])
    // A report written just as it was turned off (the job's round had begun): dropped without a word.
    const quiet = new PcLimits(dir, 0)
    quiet.set(id, false, now)
    writeFileSync(report, fresh())
    utimesSync(report, new Date(now + 2000), new Date(now + 2000))
    assert.deepEqual(quiet.switchOf(id), { id, on: false, since: now })

    // On again: the next report shows (one round of the job, at most 5 minutes).
    assert.deepEqual(quiet.set(id, true), { id, on: true })
    assert.ok(!existsSync(join(dir, `${id}.off`)))
    assert.deepEqual(quiet.switches(), [{ id, on: true }], 'no report yet: the switch stays (review 29, F2)')
    writeFileSync(report, fresh())
    assert.equal(tightest(usageOf(quiet.read(id), 'codex'), Date.now())?.left, 12)

    // Taken off the list: the switch goes, so a PC added again starts with its limits on.
    quiet.set(id, false)
    quiet.forget(id)
    assert.deepEqual(quiet.switches(), [])
    assert.throws(() => quiet.set('../x', false))
    quiet.forget('../x')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 29, F1: a PC on the 1.0.7 job that is then given the new one is "stopped" once it asks; "still sends" ends by itself', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const id = 'pc-1a2b3c4d'
    const off = join(dir, `${id}.off`), report = join(dir, `${id}.json`)
    const now = Date.now()
    const l = new PcLimits(dir, 0)
    const at = (file: string, t: number) => utimesSync(file, new Date(t), new Date(t))
    const fresh = () => text({ v: 1, sent: Date.now(), limits: { codex: { at: Date.now(), windows: [five] } } })
    l.set(id, false, now - 20 * 60_000)
    at(off, now - 20 * 60_000)
    // Its 1.0.7 job sends 5 minutes later: dropped, and said.
    writeFileSync(report, fresh())
    at(report, now - 15 * 60_000)
    assert.equal(l.switchOf(id, now - 14 * 60_000).pc, 'sends')
    // The owner pastes the line again: the new job asks and hears "off" (the forced command touches the file).
    at(off, now - 10 * 60_000)
    assert.deepEqual(l.switchOf(id, now), { id, on: false, since: now - 20 * 60_000, pc: 'stopped', at: now - 10 * 60_000 })

    // A 1.0.7 PC that is then turned off for good: "still sends" for three of its rounds (15 minutes), then no word.
    const q = new PcLimits(dir, 0)
    q.set(id, false, now - 60 * 60_000)
    at(off, now - 60 * 60_000)
    writeFileSync(report, fresh())
    at(report, now - 14 * 60_000)
    assert.equal(q.switchOf(id, now).pc, 'sends', 'one round missed is not enough')
    assert.deepEqual(q.switchOf(id, now + 2 * 60_000), { id, on: false, since: now - 60 * 60_000 }, '16 minutes without a report')
    // ... and once it sends again, it is said again.
    writeFileSync(report, fresh())
    at(report, now + 3 * 60_000)
    assert.equal(q.switchOf(id, now + 4 * 60_000).pc, 'sends')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 29, F2: a PC whose switch was turned on keeps it, before its next report and after a restart; on, off, on again', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const id = 'pc-1a2b3c4d'
    const l = new PcLimits(dir, 0)
    writeFileSync(join(dir, `${id}.json`), text({ v: 1, sent: Date.now(), limits: { codex: { at: Date.now(), windows: [five] } } }))
    assert.equal(l.set(id, false).on, false)
    assert.deepEqual(l.set(id, true), { id, on: true })
    assert.deepEqual(l.switches(), [{ id, on: true }], 'still there, although no report came yet')
    assert.deepEqual(new PcLimits(dir, 0).switches(), [{ id, on: true }], 'and after a restart')
    assert.equal(l.set(id, false).on, false)
    assert.deepEqual(l.set(id, true), { id, on: true })
    // Taken off the list: no switch, and no file of it left.
    l.forget(id)
    assert.deepEqual(l.switches(), [])
    assert.deepEqual(readdirSync(dir), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 29, F6 and F7: a .off that is not a plain small file counts as off, never blocks, and "on" says why it cannot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const id = 'pc-1a2b3c4d'
    const l = new PcLimits(dir, 0)
    mkdirSync(join(dir, `${id}.off`))
    assert.equal(l.switchOf(id).on, false, 'the forced command calls it off too')
    assert.deepEqual(l.switches().map((s) => [s.id, s.on]), [[id, false]])
    assert.equal(l.read(id), undefined)
    assert.throws(() => l.set(id, true), (e: any) => e.status === 409 && /켤 수 없어요/.test(e.message))
    assert.equal(l.set(id, false).on, false, 'off stays off')
    rmSync(join(dir, `${id}.off`), { recursive: true })
    // Too big to be the bridge's own: off since its time, its text not read.
    writeFileSync(join(dir, `${id}.off`), 'x'.repeat(100_000))
    assert.equal(l.switchOf(id).on, false)
    if (process.platform !== 'win32') {
      rmSync(join(dir, `${id}.off`))
      const made = spawnSync('mkfifo', [join(dir, `${id}.off`)])
      if (made.status === 0) {
        // Read with readFileSync, a FIFO nobody writes to would never return.
        assert.equal(l.switchOf(id).on, false)
        assert.equal(l.read(id), undefined)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 29, Linux: times from files leave the bridge in whole milliseconds', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const id = 'pc-1a2b3c4d'
    const off = join(dir, `${id}.off`), report = join(dir, `${id}.json`)
    const now = Date.now()
    // Times with fractions, as ext4 keeps them (and as a Date set through utimes may come back, ...283.999).
    const at = (file: string, ms: number) => utimesSync(file, ms / 1000, ms / 1000)
    const l = new PcLimits(dir, 0)
    writeFileSync(report, text({ v: 1, sent: now, limits: { codex: { at: now - 60_000, windows: [five] } } }))
    at(report, now - 0.4)
    const u = usageOf(l.read(id, now), 'codex')!
    assert.ok(Number.isInteger(u.at), String(u.at))
    l.set(id, false, now - 10 * 60_000)
    at(off, now - 5 * 60_000 + 0.6)
    const s = l.switchOf(id, now)
    assert.equal(s.pc, 'stopped')
    assert.ok(Number.isInteger(s.at) && Number.isInteger(s.since), JSON.stringify(s))
    writeFileSync(report, text({ v: 1, sent: now, limits: {} }))
    at(report, now - 60_000 + 0.7)
    const t = l.switchOf(id, now)
    assert.equal(t.pc, 'sends')
    assert.ok(Number.isInteger(t.at), JSON.stringify(t))
    // The bridge's own file, its time kept to the second only (a filesystem with whole seconds): still read right.
    const w = new PcLimits(dir, 0)
    w.set(id, false, now - 10 * 60_000 + 700)
    at(off, Math.floor((now - 10 * 60_000) / 1000) * 1000)
    assert.deepEqual(w.switchOf(id, now), { id, on: false, since: now - 10 * 60_000 + 700 }, 'its own write is not taken for the PC asking')
    at(off, Math.floor((now - 5 * 60_000) / 1000) * 1000)
    assert.equal(w.switchOf(id, now).pc, 'stopped')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 31, N1: turning on a PC that has no switch (never sent, never switched) makes none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const l = new PcLimits(dir, 0)
    assert.deepEqual(l.set('pc-99999999', true), { id: 'pc-99999999', on: true })
    assert.equal(l.has('pc-99999999'), false)
    assert.deepEqual(l.switches(), [])
    assert.deepEqual(readdirSync(dir), [], 'no .on written')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review 31, N2: after a restart, a PC switched off before it is not called quiet until it could have been heard', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const id = 'pc-1a2b3c4d'
    const off = join(dir, `${id}.off`)
    const before = Date.now() - 20 * 60_000
    new PcLimits(dir, 0).set(id, false, before)
    utimesSync(off, new Date(before), new Date(before))
    // The bridge restarts now. Its 1.0.7 job sends every 5 minutes; the next report is up to 5 minutes away.
    const t = Date.now()
    const l = new PcLimits(dir, 0)
    assert.deepEqual(l.switchOf(id, t + 60_000), { id, on: false }, 'no "since" yet: the phone says it stops at its next check')
    assert.deepEqual(l.switchOf(id, t + 5 * 60_000), { id, on: false })
    writeFileSync(join(dir, `${id}.json`), text({ v: 1, sent: Date.now(), limits: { codex: { at: Date.now(), windows: [five] } } }))
    const sent = new Date(t + 4 * 60_000)
    utimesSync(join(dir, `${id}.json`), sent, sent)
    assert.equal(l.switchOf(id, t + 5 * 60_000).pc, 'sends', 'heard within the round')
    // One round and a minute after the start with nothing heard: quiet is what the hub knows.
    const q = new PcLimits(dir, 0)
    rmSync(join(dir, `${id}.json`), { force: true })
    assert.deepEqual(q.switchOf(id, Date.now() + 6 * 60_000 + 1000), { id, on: false, since: before })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
