// A paired PC's limits on the hub (pc-limits.ts): what the PC's job sent is untrusted; anything wrong shows nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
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
