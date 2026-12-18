// The settings page names where this is as PC › 봇 › 세션, and the switch sheet keeps the same order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { placePath, placeText } from '../src/place.ts'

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
  assert.ok(sheet.indexOf("el('h3', '', tr('PC'))") < sheet.indexOf("tr('{0} 의 봇', pc.name)"), 'PCs before the bots of the one in use')
  // The top bar's subtitle: the PC (when there are several) before the bot's model.
  assert.match(phone, /let sub = \[several \? pc : '', /)
})
