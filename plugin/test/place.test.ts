// The settings page names where this is as PC › 봇 › 세션, and the switch sheet keeps the same order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { keptSwitch, limitsLines, placePath, placeText, switchGroups } from '../src/place.ts'
import { setLang, t as tr } from '../src/i18n.ts'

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
  assert.match(phone, /await host\.pcLimits\(pc\)\.catch\(\(\) => undefined\)/)
})

test('what the switch says: on, off, the PC stopped, the PC still sends, no word; short whole sentences in both languages', () => {
  const now = new Date(2026, 11, 19, 15, 0).getTime()
  try {
    assert.deepEqual(limitsLines({ id: 'pc-1', on: true }, now), ['켜짐. 5분마다 받아서 안경과 위젯에 보여요.'])
    const off = '꺼짐. 안경과 위젯에 안 보이고, 이 PC 가 보내도 저장하지 않아요.'
    const soon = [off, '이 PC 는 다음 확인 때(5분 안) 보내기를 멈춰요.', '예전 방식으로 연결된 PC 는 계속 보내지만 저장하지 않아요.']
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false }, now), soon)
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, since: now - 9 * 60_000 }, now), soon)
    const stopped = limitsLines({ id: 'pc-1', on: false, since: now - 20 * 60_000, pc: 'stopped', at: now - 3 * 60_000 }, now)
    assert.equal(stopped[0], off)
    assert.match(stopped[1], /^이 PC 도 보내기를 멈췄어요 \(.*2:57.* 확인\)\.$/)
    // Review 29, F5: what the owner can do, in words the app uses ("add-pc" and "허브" are not among them).
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, pc: 'sends', at: now }, now), [off, '이 PC 는 예전 방식으로 연결돼 있어 아직 보내요.', '멈추려면 처음 연결할 때 이 PC 에 붙여 넣은 명령을 한 번 더 실행하세요.'])
    // Off for two rounds and more, and nothing from it: it is not about to stop, it is not there.
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, since: now - 10 * 60_000 }, now), [off, '이 PC 에서 한동안 소식이 없어요.', '꺼져 있거나 잠자는 중일 수 있어요.'])
    for (const sw of [{ on: true }, { on: false }, { on: false, pc: 'sends' }, { on: false, pc: 'stopped', at: now }, { on: false, since: 0 }] as const) {
      for (const line of limitsLines({ id: 'pc-1', ...sw }, now)) assert.doesNotMatch(line, /add-pc|허브|hub/i, line)
    }
    setLang('en')
    assert.deepEqual(limitsLines({ id: 'pc-1', on: true }, now), ['On. Received every 5 minutes, shown on the glasses and the Widget.'])
    const en = 'Off. Not shown on the glasses or the Widget; what this PC sends is not kept.'
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, pc: 'sends' }, now), [en, 'This PC is connected the old way and still sends.', 'To stop it, run the command you pasted on this PC when you first connected it, once more.'])
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false }, now), [en, 'This PC stops sending at its next check (within 5 minutes).', 'A PC connected the old way keeps sending, but nothing is kept.'])
    assert.deepEqual(limitsLines({ id: 'pc-1', on: false, since: 0 }, now), [en, 'Nothing from this PC for a while.', 'It may be off or asleep.'])
    // The hub's answers that can still reach the phone.
    for (const ko of ['이 PC 는 아직 한도를 보낸 적이 없어요', '켤 수 없어요. 이 서버에서 그 PC 의 끄기 표시가 파일이 아니에요']) assert.doesNotMatch(tr(ko), /[\uac00-\ud7a3]/, ko)
  } finally {
    setLang('ko')
  }
  // Both exactly as the bridge says them.
  const bridge = read('../../bridge/src/server.ts') + read('../../bridge/src/pc-limits.ts')
  assert.ok(bridge.includes("'이 PC 는 아직 한도를 보낸 적이 없어요'") && bridge.includes("'켤 수 없어요. 이 서버에서 그 PC 의 끄기 표시가 파일이 아니에요'"))
  assert.match(phone, /phoneNote\(tr\('바꾸기 실패: \{0\}', tr\(errText\(err\)\)\)\)/)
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

test('review 29, F2 and F3: the switch stays over a bad answer; while the hub answers it shows where the owner put it; a failure reads the hub again', () => {
  const on = { id: 'pc-1', on: true }, off = { id: 'pc-1', on: false }
  assert.deepEqual(keptSwitch(on, undefined), on, 'a failed read: the switch stays')
  assert.equal(keptSwitch(on, null), null, 'review 31, N1: the hub answered without this PC: it has no switch now')
  assert.deepEqual(keptSwitch(on, off), off)
  assert.equal(keptSwitch(undefined, undefined), null, 'never had one (an older hub): none')
  assert.match(phone, /const sw = await host\.pcLimits\(pc\)\.catch\(\(\) => undefined\)/)
  assert.match(phone, /ui\.pcLimits = \{ \.\.\.ui\.pcLimits, \[pc\.key\]: keptSwitch\(ui\.pcLimits\?\.\[pc\.key\], sw\) \}/)
  assert.match(phone, /limitsBusy = \{ key: pc\.key, on \}/)
  assert.match(phone, /input\.checked = busy \? busy\.on : sw\.on/)
  const set = phone.slice(phone.indexOf('async function setPcLimits'), phone.indexOf('function paintPcSet'))
  assert.match(set, /catch \(err\) \{[^]*?await readPcLimits\(pc\)\r?\n  \}\r?\n  limitsBusy = undefined/)
})

test('review 29, S1: a bot gone on another PC stays on that PC\'s bot list, said in both languages', () => {
  const main = read('../src/main.ts')
  const sw = main.slice(main.indexOf('async function switchBot'), main.indexOf('let modelAt'))
  assert.match(sw, /if \(elsewhere && !card && opts\.picked\) return toast\(tr\('\{0\} 에 그 봇이 이제 없어요'/)
  assert.ok(sw.indexOf('if (elsewhere && !card && opts.picked)') < sw.indexOf('ui.bot = {'), 'before the bot is set')
  // Review 31, N3: only a bot the owner picked in the switcher; following a bot's answer (deliver) opens it as in 1.0.7.
  assert.match(main, /openBot: \(id, pc\) => switchBot\(id, \{ picked: true \}, pc \?\? ui\.pc\)/)
  assert.match(main, /return switchBot\(r\.open!, \{ follow: \{ turnId: r\.turnId, prompt: text \} \}, at\)/)
  try {
    setLang('en')
    assert.equal(tr('{0} 에 그 봇이 이제 없어요', 'NAS'), 'That bot is no longer on NAS')
  } finally {
    setLang('ko')
  }
})

test('English counts its steps: 1 step, 2 steps; Korean as it was', async () => {
  const { doneSteps, workingSteps } = await import('../src/chat.ts')
  try {
    assert.deepEqual([doneSteps(1), doneSteps(2), workingSteps(1), workingSteps(3)], ['한 일 1단계', '한 일 2단계', '작업 중 · 1단계', '작업 중 · 3단계'])
    setLang('en')
    assert.deepEqual([doneSteps(1), doneSteps(2), workingSteps(1), workingSteps(3)], ['1 step', '2 steps', 'Working · 1 step', 'Working · 3 steps'])
  } finally {
    setLang('ko')
  }
  assert.match(phone, /el\('span', '', doneSteps\(it\.list\.length\)\)/)
  assert.doesNotMatch(read('../src/chat.ts'), /tr\('작업 중 · \{0\}단계', steps\.length\)/)
})
