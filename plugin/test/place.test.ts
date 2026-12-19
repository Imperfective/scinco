// The settings page names where this is as PC › 봇 › 세션, and the switch sheet keeps the same order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { limitsLines, placePath, placeText, switchGroups } from '../src/place.ts'
import { setLang } from '../src/i18n.ts'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const html = read('../index.html')
const phone = read('../src/phone.ts')

const base = { pc: '작업용 데스크톱', severalPcs: true, bot: 'Scinco', singleBot: false, group: false }
const short = (path: ReturnType<typeof placePath>) => path.map((p) => [p.level, p.value, p.quiet, p.to ?? null])

test('PC, then its bot, then the open session, each opening its own list', () => {
  const path = placePath({ ...base, session: '결제 모듈' })
  assert.deepEqual(path.map((p) => p.label), ['PC', '봇', '세션'])
  assert.deepEqual(short(path), [
    ['pc', '작업용 데스크톱', false, 'pcs'],
    ['bot', 'Scinco', false, 'bots'],
    ['session', '결제 모듈', false, 'sessions'],
  ])
  assert.equal(placeText(path), '지금 위치: PC 작업용 데스크톱 › 봇 Scinco › 세션 결제 모듈')
})

test('no open session: the session level says so, quietly, and still opens the list', () => {
  assert.deepEqual(short(placePath(base)).at(-1), ['session', '열린 세션 없음', true, 'sessions'])
})

test('one PC: the PC level stays, quiet (the top bar and the sheet do not name it either)', () => {
  const path = placePath({ ...base, severalPcs: false })
  assert.deepEqual(short(path)[0], ['pc', '작업용 데스크톱', true, 'pcs'])
  assert.equal(path.length, 3)
  assert.deepEqual(short(placePath({ ...base, severalPcs: false, pc: '' }))[0], ['pc', '이 PC', true, 'pcs'], 'no name known yet')
})

test('a bridge with one bot has no bot list; a group has no session list of its own', () => {
  assert.deepEqual(short(placePath({ ...base, singleBot: true }))[1], ['bot', 'Scinco', false, null])
  assert.deepEqual(short(placePath({ ...base, group: true })).map((p) => p[0]), ['pc', 'bot'], 'a group without an open session ends at the bot')
  assert.deepEqual(short(placePath({ ...base, group: true, session: '디자인' }))[2], ['session', '디자인', false, null])
})

test('the settings page: the path first, the bot or session settings next, then this phone', () => {
  assert.match(phone, /const path = placePath\(\{ pc: pcName, severalPcs: severalPcs\(ui\), bot: botName\(ui\), singleBot: host\.singleBot\(\), group, session: s\?\.name \}\)/)
  assert.match(phone, /el\('h3', 'group', s \? tr\('이 세션의 설정'\) : tr\('이 봇의 설정'\)\)/)
  const at = (s: string) => html.indexOf(s)
  const order = ['id="setinfo"', 'id="chatset"', 'id="phonehead"', 'id="themebox"', 'id="wakebox"', 'id="notifybox"', 'id="dangerbox"'].map(at)
  assert.ok(order.every((x) => x > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order on the page')
  assert.match(html, /<h3 id="phonehead" class="group">이 폰의 설정<\/h3>/)
  // Long names stay on one line each.
  assert.match(html, /\.prow \.pv \{[^}]*text-overflow: ellipsis; white-space: nowrap;/)
})

test('the switch sheet and the top bar name the levels in the same order', () => {
  assert.doesNotMatch(phone, /봇·PC/)
  assert.match(phone, /tr\('PC·봇 바꾸기'\)/)
  const sheet = phone.slice(phone.indexOf('function paintSheet'), phone.indexOf('/** Not connected'))
  // PC › 봇: each PC heads its own bots, one step in (switchGroups below).
  assert.match(sheet, /for \(const g of switchGroups\(pcs, ui\.pc, ui\.bots\)\)/)
  assert.ok(sheet.indexOf("opt('pc', mini('pcs', p.state, g.current)") < sheet.indexOf("kids.append(botOpt(b, p))"), 'the PC before its bots')
  // The top bar's subtitle: the PC (when there are several) before the bot's model.
  assert.match(phone, /let sub = \[several \? pc : '', /)
})

test('이 PC 의 설정: a switch for a paired PC\'s limits, between the bot\'s settings and this phone\'s (1.0.8)', () => {
  const at = (x: string) => html.indexOf(x)
  assert.ok(at('id="chatset"') < at('id="pcset"') && at('id="pcset"') < at('id="phonehead"'), 'bot or session, then its PC, then this phone')
  const paint = phone.slice(phone.indexOf('function paintPcSet'), phone.indexOf('/**', phone.indexOf('function paintPcSet')))
  // The same switch as 헤이 신코 and 안경 알림: a checkbox drawn as a switch, the whole row its label.
  assert.match(paint, /el\('label', 'switchrow'\)/)
  assert.match(paint, /el\('input', 'switch'\)/)
  assert.match(paint, /setAttribute\('role', 'switch'\)/)
  assert.match(paint, /el\('h3', 'group', tr\('이 PC 의 설정'\)\)/)
  // Only for a PC another bridge reaches (not a bridge's own PC, whose accounts it reads itself), and only when its hub
  // has a switch for it (an older hub: none, said nowhere).
  assert.match(phone, /const limitsPc = \(p\?: MergedPc\): p is MergedPc => !!p && !ownPc\(p\) && p\.up/)
  assert.match(phone, /await host\.pcLimits\(pc\)\.catch\(\(\) => null\)/)
})

test('what the switch says: on, off, the PC stopped, the PC still sends; short whole sentences in both languages', () => {
  const now = new Date(2026, 11, 19, 15, 0).getTime()
  try {
    assert.deepEqual(limitsLines({ id: 'pc-1', on: true }, now), ['켜짐. 5분마다 받아서 안경과 위젯에 보여요.'])
    const off = '꺼짐. 안경과 위젯에 안 보이고, 허브는 받아도 지워요.'
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false }, now), [off, '이 PC 는 다음에 물을 때(5분 안) 보내기를 멈춰요. 예전 add-pc 면 계속 보내요.'])
    const stopped = limitsLines({ id: 'pc-1', on: false, pc: 'stopped', at: now - 3 * 60_000 }, now)
    assert.equal(stopped[0], off)
    assert.match(stopped[1], /^이 PC 도 보내기를 멈췄어요 \(.*2:57.* 확인\)\.$/)
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, pc: 'sends', at: now }, now), [off, '이 PC 는 예전 add-pc 라서 아직 보내요. 멈추려면 이 PC 에서 add-pc 를 다시 실행하세요.'])
    setLang('en')
    assert.deepEqual(limitsLines({ id: 'pc-1', on: true }, now), ['On. Received every 5 minutes, shown on the glasses and the Widget.'])
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, pc: 'sends' }, now), ['Off. Not shown on the glasses or the Widget; the hub deletes what arrives.', 'This PC still sends (an older add-pc). To stop it, run add-pc again on this PC.'])
  } finally {
    setLang('ko')
  }
  // Each sentence its own line, wrapped, never cut.
  assert.match(html, /\.rows \.switchrow \+ \.state span \{ display: block; \}/)
  assert.doesNotMatch(html.slice(html.indexOf('.rows .switchrow {'), html.indexOf('.rows .switchrow + .state span')), /ellipsis|nowrap/)
})

test('PC·봇 바꾸기: the bots under their PC, groups of sessions last, the open PC\'s bots as listed now; one PC: no heading', () => {
  const bot = (id: string, group = false) => ({ id, ...(group ? { group } : {}) })
  const here = { key: 'main:here', bots: [bot('glass'), bot('elsewhere', true), bot('deploy')] }
  const home = { key: 'main:pc-1', bots: [bot('pc-1', true), bot('pc-1.butler')] }
  const off = { key: 'main:pc-2', bots: [] as Array<ReturnType<typeof bot>> }
  const now = [bot('glass'), bot('elsewhere', true), bot('deploy'), bot('new')]
  const ids = (g: ReturnType<typeof switchGroups<ReturnType<typeof bot>, typeof here>>) => g.map((x) => [x.pc?.key ?? null, x.current, x.bots.map((b) => b.id)])
  assert.deepEqual(ids(switchGroups([here, home, off], 'main:here', now)), [
    ['main:here', true, ['glass', 'deploy', 'new', 'elsewhere']],
    ['main:pc-1', false, ['pc-1.butler', 'pc-1']],
    ['main:pc-2', false, []],
  ], '"다른 곳에서 시작된 세션" last under the bridge\'s own PC, "<PC> 세션" under that PC; a PC with no bots keeps its heading')
  assert.deepEqual(ids(switchGroups([here, home], 'main:pc-1', [bot('pc-1.butler')])).map((g) => g[1]), [false, true], 'the open one is marked')
  assert.deepEqual(ids(switchGroups([here], 'main:here', now)), [[null, true, ['glass', 'deploy', 'new', 'elsewhere']]], 'one PC: not named')
  assert.deepEqual(ids(switchGroups([], undefined, now)), [[null, true, ['glass', 'deploy', 'new', 'elsewhere']]])
  assert.deepEqual(ids(switchGroups([here, home], 'main:gone', [bot('x')]))[0], [null, true, ['x']], 'an open PC no longer listed: its bots first')
  // Whole names: the sheet wraps them, never cuts them; the bots one step in, as the settings page's 지금 위치.
  assert.match(html, /#sheet \.opt \.ot b, #sheet \.opt \.ot small \{ overflow: visible; text-overflow: clip; white-space: normal; \}/)
  assert.match(html, /#sheet \.kids \{ margin-left: 26px; \}/)
  assert.match(html, /\.place li:nth-child\(2\) \{ margin-left: 26px; \}/)
})
