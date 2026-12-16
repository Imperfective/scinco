// What is left of the AI account, in the header in place of the version: the tightest window of the
// model in use, which window it is, "!" when little is left; unknown when old, nothing without data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buttons, LEFT_TEXT_W, render, USAGE_OLD_MS, usageLines, usageNow, type AgentSettings, type Ui, type UsageWindow } from '../src/screens.ts'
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

test('claude: the weekly percent left, marked when low; Fable\'s own limit only for Fable', () => {
  assert.match(head(s['usage-1-low']), /^■ Glass  완료 +Opus 5\.5 · ! 주간 6% 남음$/)
  assert.match(head(s['usage-2-ok']), /Opus 5\.5 · 주간 62% 남음$/)
  assert.match(render(s['usage-4-fable']).mirror, /Fable 5\.2.*! Fable 주간 0% 남음/)
  inLang('en', () => assert.match(head(s['usage-1-low']), / Opus 5\.5 (· )?! week 6% left$/))
})

test('codex: the tighter of 5 hours and the week, with a long model name', () => {
  assert.match(render(s['usage-3-codex']).mirror, /GPT-5\.6-Luna · 주간 43% 남음/)
  const five = st([w({ kind: 'session', minutes: 300, left: 20 }), w({ left: 43 })])
  assert.equal(usageNow(five, 1500)!.tight!.kind, 'session')
  assert.match(usageLines(five, 1500)[0], /^5시간 20% 남음 · /)
  inLang('en', () => assert.match(usageLines(five, 1500)[0], /^5h 20% left · resets /))
})

test('no data: the model alone; old data or windows reset since: unknown, never a number', () => {
  assert.match(head(s['usage-6-none']), /완료 +Opus 5\.5$/)
  assert.doesNotMatch(render(s['usage-6-none']).mirror, /%|한도/)
  assert.equal(usageNow(st([w({ applies: false })]), 1500), null, 'only another model\'s limit')
  assert.match(head(s['usage-5-old']), /Opus 5\.5 · 한도 \?$/)
  assert.doesNotMatch(render(s['usage-5-old']).mirror, /%/)
  inLang('en', () => assert.match(head(s['usage-5-old']), /limit \?$/))
  const old = st([w({ resetsAt: null })])
  assert.ok(usageNow(old, 1000 + USAGE_OLD_MS)!.tight)
  assert.equal(usageNow(old, 1001 + USAGE_OLD_MS)!.tight, undefined)
  assert.equal(usageNow(st([w({})]), 2000)!.tight, undefined, 'reset since it was read')
  assert.deepEqual(usageLines(old, 1001 + USAGE_OLD_MS), ['남은 한도: 알 수 없음 (오래된 정보)'])
})

test('the percent always shows, whatever the names, the footer, or a toast; the state stays too', () => {
  for (const lang of ['ko', 'en'] as const) inLang(lang, () => {
    for (const [k, u] of Object.entries(s)) {
      if (k === 'usage-6-none' || u.screen === 'botset') continue
      const name = 'A very long name that fills the line 아주 긴 이름'
      const set = (x?: AgentSettings) => x && { ...x, modelLabel: 'Some-Provider-Model-With-A-Long-Name-5.6' }
      const long = { ...u, bot: { ...u.bot, name }, session: u.session && { ...u.session, name }, settings: set(u.settings), sessionSettings: u.sessionSettings && { ...set(u.sessionSettings)!, id: u.sessionSettings.id } }
      const banner = { id: 'x', name: 'x', botName: 'x' }
      for (const v of [u, long, { ...u, toast: '연결할 수 없어요' }, { ...long, banner }, { ...long, focus: buttons(u).length - 1 }]) {
        const all = `${head(v)}\n${foot(v)}`
        assert.match(all, k === 'usage-5-old' ? /한도 \?|limit \?/ : /\d% (남음|left)/, `${lang} ${k}: ${all}`)
        assert.ok(px(head(v)) <= LEFT_TEXT_W, `${lang} ${k}: ${head(v)}`)
      }
      if (u.screen === 'convo') assert.match(head({ ...long, toast: 'x' }), lang === 'ko' ? /작업 중/ : /orking/)
    }
  })
})

test('a session shows its own model\'s usage, not the bot\'s; nothing until its model is loaded', () => {
  const u = s['usage-8-session']
  assert.match(render(u).mirror, /! 주간 6% 남음/)
  assert.doesNotMatch(render({ ...u, settings: s['usage-2-ok'].settings, sessionSettings: undefined }).mirror, /%/)
})

test('설정: every window with its reset time, all lines fit, the buttons as before', () => {
  for (const lang of ['ko', 'en'] as const) inLang(lang, () => {
    for (const k of ['usage-9-set', 'usage-9b-set-session']) {
      const u = s[k]
      const lines = body(u)
      assert.equal(lines.filter((l) => /%/.test(l)).length, 3, `${lang} ${k}`)
      assert.match(lines[0], lang === 'ko' ? /^5시간 88% 남음 · \d+\/\d+ \d\d:\d\d 리셋$/ : /^5h 88% left · resets \d+\/\d+ \d\d:\d\d$/)
      assert.match(lines[2], /Fable/)
      const plain = { ...u, settings: { ...u.settings!, usage: undefined }, sessionSettings: u.sessionSettings && { ...u.sessionSettings, usage: undefined } }
      assert.equal(lines.at(-1), body(plain).at(-1), `${lang} ${k}: nothing is cut off: ${lines.join(' / ')}`)
      assert.deepEqual(buttons(u), buttons(plain))
    }
  })
})
