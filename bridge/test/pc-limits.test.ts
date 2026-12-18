// A paired PC's limits on the hub (pc-limits.ts): what the PC's job sent is untrusted; anything wrong shows nothing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_REPORT_BYTES, PcLimits, parseReport, usageOf } from '../src/pc-limits.ts'
import { tightest } from '../src/usage.ts'

const at = 1_800_000_000_000
const week = { kind: 'weekly', left: 41, minutes: 10080, resetsAt: at + 86_400_000 }
const five = { kind: 'session', left: 12, minutes: 300, resetsAt: at + 3600_000 }
const good = { v: 1, limits: { claude: { at, windows: [week] }, codex: { at: at - 60_000, windows: [five, { ...week, left: 70 }] } } }
const text = (x: unknown) => JSON.stringify(x)

test('a report: per provider its windows, every one applying; an agent picks its own provider', () => {
  const r = parseReport(text(good))!
  assert.deepEqual([...r.keys()], ['claude', 'codex'])
  assert.deepEqual(usageOf(r, 'claude-code'), { at, windows: [{ ...week, applies: true }] })
  assert.equal(tightest(usageOf(r, 'codex'), at)!.left, 12)
  for (const agent of ['opencode', undefined, '']) assert.equal(usageOf(r, agent), undefined, String(agent))
  assert.equal(usageOf(undefined, 'claude'), undefined)
  // A provider without windows says nothing.
  assert.equal(usageOf(parseReport(text({ v: 1, limits: { claude: { at, windows: [] } } })), 'claude'), undefined)
  // Fields the hub does not use are never passed on.
  const extra = parseReport(text({ v: 1, limits: { claude: { at, windows: [{ ...week, note: 'x@example.com' }], account: 'x@example.com' } } }))!
  assert.doesNotMatch(JSON.stringify(usageOf(extra, 'claude')), /example/)
})

test('anything wrong in a report shows nothing for that PC', () => {
  const bad: unknown[] = [
    'not json', '', 'null', '[]', text({ v: 2, limits: {} }), text({ limits: {} }), text({ v: 1, limits: [] }),
    text({ v: 1, limits: { Claude: { at, windows: [week] } } }), text({ v: 1, limits: { 'a b': { at, windows: [week] } } }),
    text({ v: 1, limits: { claude: { at: 'now', windows: [week] } } }), text({ v: 1, limits: { claude: { at: 12, windows: [week] } } }),
    text({ v: 1, limits: { claude: { at, windows: 'all' } } }),
    ...[{ left: 101 }, { left: -1 }, { left: 3.5 }, { left: '41' }, { minutes: -5 }, { kind: 'model', model: 'Fable' }, { kind: 'daily' }, { resetsAt: 'Fri' }, { resetsAt: 5 }]
      .map((w) => text({ v: 1, limits: { claude: { at, windows: [{ ...week, ...w }] } } })),
    text({ v: 1, limits: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`p${i}`, { at, windows: [week] }])) }),
    text({ v: 1, limits: { claude: { at, windows: Array(7).fill(week) } } }),
    text({ ...good, pad: 'x'.repeat(MAX_REPORT_BYTES) }),
  ]
  for (const b of bad) assert.equal(parseReport(b as string), undefined, String(b).slice(0, 80))
  assert.ok(parseReport(text({ v: 1, limits: {} })), 'an account with no limits is a report with none')
})

test('the folder: one file per PC, read again only when it changed; a missing, oversized or misnamed one is nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pc-limits-'))
  try {
    const l = new PcLimits(dir, 0)
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'that PC sent nothing yet')
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), text(good))
    assert.equal(l.read('pc-1a2b3c4d')!.get('claude')!.windows[0].left, 41)
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), text({ v: 1, limits: { claude: { at: at + 1, windows: [{ ...week, left: 40 }] } } }))
    assert.equal(l.read('pc-1a2b3c4d')!.get('claude')!.windows[0].left, 40, 'a new report')
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), text(good) + ' '.repeat(MAX_REPORT_BYTES))
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'cut off at the hub: too long')
    writeFileSync(join(dir, 'pc-1a2b3c4d.json'), '{"v":1,"limits":{"claude"')
    assert.equal(l.read('pc-1a2b3c4d'), undefined, 'half a file')
    for (const id of ['../pc-1a2b3c4d', 'pc-1A2B3C4D', 'pc-1a2b3c4', 'notes']) assert.equal(l.read(id), undefined, id)
    // Within the check time a read is not repeated.
    const slow = new PcLimits(dir, 60_000)
    writeFileSync(join(dir, 'pc-00000000.json'), text(good))
    assert.ok(slow.read('pc-00000000', 1000))
    rmSync(join(dir, 'pc-00000000.json'))
    assert.ok(slow.read('pc-00000000', 2000), 'cached')
    assert.equal(slow.read('pc-00000000', 70_000), undefined, 'gone after the check time')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
