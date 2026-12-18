// What is left of the AI account: the tightest window of the model in use, which window it is, "!" when little is
// is left (25% or less, USAGE_LOW). 1.0.6 (owner): the bot and session screens always show it, on the header's right
// end, without the model name; 설정 has the model and every window.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buttons, LEFT_TEXT_W, render, USAGE_LOW, USAGE_OLD_MS, usageLines, usageNow, type AgentSettings, type Ui, type UsageWindow } from '../src/screens.ts'
import { usageScreens as s } from '../src/fixtures.ts'
import { setLang } from '../src/i18n.ts'
import { px } from '../src/view.ts'

const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const body = (u: Ui) => render(u).boxes[0].text.split('\n').slice(2)
const foot = (u: Ui) => render(u).boxes[1].text
const inLang = (lang: 'ko' | 'en', f: () => void) => {
  setLang(lang)
  try { f() } finally { setLang('ko') }
}
const w = (more: Partial<UsageWindow>): UsageWindow => ({ kind: 'weekly', left: 50, minutes: 10080, resetsAt: 2000, applies: true, ...more })
const st = (windows: UsageWindow[], at = 1000): AgentSettings => ({ model: 'm', effort: null, models: [], efforts: [], usage: { at, windows } })

test('claude: the weekly percent left, always, marked when low; Fable\'s own limit only for Fable', () => {
  assert.match(head(s['usage-1-low']), /^■ Glass  완료 +! 주간 6% 남음$/)
  assert.match(head(s['usage-2-ok']), /^■ Glass  완료 +주간 62% 남음$/, '62% left: shown too, without "!"')
  assert.equal(USAGE_LOW, 25)
  assert.match(render({ ...s['usage-2-ok'], screen: 'botset' }).mirror, /주간 62% 남음/, '설정 has it')
  assert.match(render(s['usage-4-fable']).mirror, /! Fable 주간 0% 남음/)
  assert.doesNotMatch(render(s['usage-1-low']).mirror, /Opus/, 'the model is in 설정')
  inLang('en', () => assert.match(head(s['usage-1-low']), / ! week 6% left$/))
})

test('codex: the tighter of 5 hours and the week, with a long model name', () => {
  assert.match(render({ ...s['usage-3-codex'], screen: 'botset' }).mirror, /GPT-5\.6-Luna[^]*주간 43% 남음/)
  const five = st([w({ kind: 'session', minutes: 300, left: 20 }), w({ left: 43 })])
  assert.equal(usageNow(five, 1500)!.tight!.kind, 'session')
  assert.match(usageLines(five, 1500)[0], /^! 5시간 20% 남음 · /, '25% or less: marked')
  inLang('en', () => assert.match(usageLines(five, 1500)[0], /^! 5h 20% left · resets /))
})

test('no data: nothing; old data or windows reset since: "한도 ?", never a number; 설정 says unknown', () => {
  assert.equal(head(s['usage-6-none']), '■ Glass  완료')
  assert.doesNotMatch(render(s['usage-6-none']).mirror, /%|한도/)
  assert.equal(usageNow(st([w({ applies: false })]), 1500), null, 'only another model\'s limit')
  assert.match(head(s['usage-5-old']), /^■ Glass  완료 +한도 \?$/)
  assert.doesNotMatch(render(s['usage-5-old']).mirror, /%/)
  assert.match(render({ ...s['usage-5-old'], screen: 'botset' }).mirror, /알 수 없음/)
  const old = st([w({ resetsAt: null })])
  assert.ok(usageNow(old, 1000 + USAGE_OLD_MS)!.tight)
  assert.equal(usageNow(old, 1001 + USAGE_OLD_MS)!.tight, undefined)
  assert.equal(usageNow(st([w({})]), 2000)!.tight, undefined, 'reset since it was read')
  assert.deepEqual(usageLines(old, 1001 + USAGE_OLD_MS), ['남은 한도: 알 수 없음 (오래된 정보)'])
})

test('the percent always shows on the header\'s right end, whatever the names, the footer, or a toast; the state stays too', () => {
  let low = 0
  for (const lang of ['ko', 'en'] as const) inLang(lang, () => {
    for (const [k, u] of Object.entries(s)) {
      if (k === 'usage-6-none' || u.screen === 'botset') continue
      const name = 'A very long name that fills the line 아주 긴 이름'
      const set = (x?: AgentSettings) => x && { ...x, modelLabel: 'Some-Provider-Model-With-A-Long-Name-5.6' }
      const long = { ...u, bot: { ...u.bot, name }, session: u.session && { ...u.session, name }, settings: set(u.settings), sessionSettings: u.sessionSettings && { ...set(u.sessionSettings)!, id: u.sessionSettings.id } }
      const banner = { id: 'x', name: 'x', botName: 'x' }
      const mine = u.screen === 'session' ? u.sessionSettings : u.settings
      const tight = usageNow(mine)?.tight
      const shows = !!tight
      for (const v of [u, long, { ...u, toast: '연결할 수 없어요' }, { ...long, banner }, { ...long, focus: buttons(u).length - 1 }]) {
        const all = `${head(v)}\n${foot(v)}`
        if (shows) assert.match(head(v), tight.left <= USAGE_LOW ? / ! [^!]*\d% (남음|left)$/ : / [^!]*\d% (남음|left)$/, `${lang} ${k}: ${all}`)
        else assert.doesNotMatch(all, /%/, `${lang} ${k}: ${all}`)
        assert.doesNotMatch(foot(v), /%/, 'never in the footer: one place')
        assert.ok(px(head(v)) <= LEFT_TEXT_W, `${lang} ${k}: ${head(v)}`)
        assert.doesNotMatch(all, /Some-Provider/, 'the model is in 설정')
      }
      if (shows) low++
      if (u.screen === 'convo') assert.match(head({ ...long, toast: 'x' }), lang === 'ko' ? /작업 중/ : /orking/)
    }
  })
  assert.ok(low >= 4, `${low}`)
})

test('a session shows its own model\'s usage, not the bot\'s; nothing until its model is loaded', () => {
  const u = s['usage-8-session']
  assert.match(render(u).mirror, /! 주간 6% 남음/)
  assert.doesNotMatch(render({ ...u, settings: s['usage-2-ok'].settings, sessionSettings: undefined }).mirror, /%/)
})

test('설정: the model, every window with its reset time, all lines fit, the buttons as before', () => {
  for (const lang of ['ko', 'en'] as const) inLang(lang, () => {
    for (const k of ['usage-9-set', 'usage-9b-set-session']) {
      const u = s[k]
      const lines = body(u)
      const pct = lines.filter((l) => /%/.test(l))
      assert.equal(pct.length, 3, `${lang} ${k}`)
      assert.match(pct[0], lang === 'ko' ? /^5시간 88% 남음 · \d+\/\d+ \d\d:\d\d 리셋$/ : /^5h 88% left · resets \d+\/\d+ \d\d:\d\d$/)
      assert.match(pct[2], /Fable/)
      assert.match(lines[0], lang === 'ko' ? /^모델  / : /^Model  /)
      for (const l of lines) assert.ok(px(l) <= LEFT_TEXT_W, l)
      const plain = { ...u, settings: { ...u.settings!, usage: undefined }, sessionSettings: u.sessionSettings && { ...u.sessionSettings, usage: undefined } }
      assert.deepEqual(buttons(u), buttons(plain))
    }
  })
})

test('1.0.7, a bot or session on a paired PC: that PC\'s own limit as the hub has it; old: "한도 ?"; none: nothing', async () => {
  const { pairedScreens: p } = await import('../src/fixtures.ts')
  const { limitKey, onOtherPc, remoteUsage } = await import('../src/screens.ts')
  assert.match(head(p['paired-1-limit']), /^■ Glass  완료 +! 5시간 12% 남음$/)
  assert.match(head(p['paired-2-old']), /^■ Glass  완료 +한도 \?$/)
  assert.doesNotMatch(render(p['paired-2-old']).mirror, /%/)
  assert.equal(head(p['paired-3-none']), '■ Glass  완료')
  assert.equal(head({ ...p['paired-1-limit'], remoteLimits: undefined }), '■ Glass  완료', 'not loaded yet, or a bridge from before (404)')
  assert.match(head(p['paired-4-session']), /주간 41% 남음$/, 'a session: its own entry')
  assert.equal(head({ ...p['paired-4-session'], remoteLimits: p['paired-1-limit'].remoteLimits }), head({ ...p['paired-4-session'], remoteLimits: undefined }), 'never the bot\'s entry under a session')
  const set = body(p['paired-5-set'])
  assert.ok(set.some((l) => /집 PC 에서 해요/.test(l)))
  assert.deepEqual(set.filter((l) => /%/.test(l)).map((l) => l.replace(/ · .*/, '')), ['! 5시간 12% 남음', '주간 38% 남음'])
  assert.ok(onOtherPc({ bot: { id: 'pc-1a2b3c4d', name: '집 PC' } }), 'a PC\'s sessions')
  assert.ok(!onOtherPc({ bot: { id: 'glass', name: 'Glass' } }))
  // This PC's bots never read another PC's entry, whatever is in the map.
  const local = { ...p['paired-3-none'], bot: { id: 'pc-1a2b3c4d.glass', name: 'Glass' }, remoteLimits: p['paired-1-limit'].remoteLimits }
  assert.equal(remoteUsage(local), undefined, 'not marked as on another PC: this PC\'s, its settings say')
  const here = { ...p['paired-1-limit'], bot: { id: 'glass', name: 'Glass' }, remoteLimits: { glass: p['paired-1-limit'].remoteLimits!['pc-1a2b3c4d.glass'] } }
  assert.equal(remoteUsage(here), undefined)
  assert.equal(limitKey('b', 's'), 'b#s')
  inLang('en', () => assert.match(head(p['paired-1-limit']), / ! 5h 12% left$/))
  for (const u of Object.values(p)) assert.ok(px(head(u)) <= LEFT_TEXT_W, head(u))
})

test('1.0.7: GET /limit carries the bot (and session); a bridge from before answers 404 and the app shows nothing', async () => {
  const { BridgeClient } = await import('../src/bridge-client.ts')
  const seen: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    seen.push(String(url))
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  }) as typeof fetch
  try {
    const c = new BridgeClient({ url: 'https://hub.example', token: 't' } as never)
    c.bot = 'pc-1a2b3c4d.glass'
    await assert.rejects(c.limit('w 1'))
    assert.match(seen[0], /^https:\/\/hub\.example\/limit\?session=w%201&glass_client=[^&]+&bot=pc-1a2b3c4d\.glass$/)
  } finally {
    globalThis.fetch = real
  }
})
