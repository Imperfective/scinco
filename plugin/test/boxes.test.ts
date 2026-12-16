// 0.8.10 (owner): every button is its own bordered box in the same place in every state, no page uses
// more text containers than the G2 draws (8), and ●● is always one level back, ending in the exit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { KEYS, MAX_BOXES, backOf, buttons, gridScreen, render, type ScreenId, type Session, type Ui } from '../src/screens.ts'
import { extraScreens, itemScreens } from '../src/fixtures.ts'
import { promoScreens } from '../src/promo-fixtures.ts'

const many = (n: number, state: Session['state']): Session[] => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `작업 ${i + 1}`, state, summary: '재시도는 몇 번으로 할까요? '.repeat(3), text: '어느 쪽?\n1. 가\n2. 나\n3. 다\n4. 라\n5. 마\n6. 바', dispatchId: `ctx_${i}`, canStop: true, settings: 'chat' as const }))

/** Every fixture, with each focus, armed, toast, banner, and empty / long work lists. */
function* states(): Generator<[string, Ui]> {
  for (const [name, u] of Object.entries({ ...extraScreens, ...promoScreens() })) {
    const main = u.sessions.filter((s) => s.main)
    const lists: Array<[string, Session[]]> = !/^(items|v08|bot3|v4)/.test(name) ? [['', u.sessions]] : [['', u.sessions], [' none', main], [' 9 asks', [...main, ...many(9, 'answer')]], [' 9 working', [...main, ...many(9, 'working')]]]
    for (const [l, sessions] of lists) {
      const v = { ...u, sessions }
      const n = Math.max(1, buttons(v).length)
      // Every focus; armed, toast and banner (they never change the count) on the first and last one.
      for (let focus = 0; focus < n; focus++) {
        yield [`${name}${l} focus ${focus}`, { ...v, focus }]
        if (focus && focus < n - 1) continue
        yield [`${name}${l} focus ${focus} armed`, { ...v, focus, armed: true }]
        yield [`${name}${l} focus ${focus} toast`, { ...v, focus, toast: '보냈어요' }]
        yield [`${name}${l} focus ${focus} banner`, { ...v, focus, banner: { id: 'x', name: 'x', bot: 'x', botName: 'Research' } }]
      }
    }
  }
  const s = many(1, 'answer')[0]
  const sess = { ...itemScreens['items-3-session-options'], session: s, sessions: [s] }
  for (let focus = 0; focus < buttons(sess).length; focus++) yield [`session with 6 options, focus ${focus}`, { ...sess, focus }]
}

test('no page uses more text containers than the glasses draw, and each button has its own box', () => {
  assert.equal(MAX_BOXES, 8)
  let seen = 0
  for (const [name, u] of states()) {
    const boxes = render(u).boxes
    seen++
    assert.ok(boxes.length <= MAX_BOXES, `${name}: ${boxes.length} containers`)
    assert.equal(boxes.filter((b) => b.capture).length, 1, `${name}: one capture`)
    const keys = boxes.filter((b) => /^(key|btn)\d$/.test(b.name))
    for (const k of keys) assert.ok(k.border && !k.text.includes('\n'), `${name}: ${k.name} holds one button`)
    const list = buttons(u).filter((b) => !b.left)
    if (gridScreen(u)) {
      assert.equal(keys.length, Math.min(KEYS, list.length), `${name}: one box per button`)
      keys.forEach((k, i) => assert.deepEqual([k.x, k.y, k.w, k.h], [384, 4 + i * 42, 188, 38], `${name}: slot ${i} never moves`))
      if (!buttons(u)[u.focus]?.left && list.length) assert.equal(keys.filter((k) => k.text.startsWith('▶')).length, 1, `${name}: ▶ is in view`)
    }
  }
  assert.ok(seen > 1000)
})

test('the bot screen keeps one layout in every state: 1-6 in six boxes, only ▶ and text change', () => {
  const frame = (u: Ui) => render(u).boxes.map((b) => `${b.x},${b.y},${b.w},${b.h},${!!b.border}`).join(' ')
  const at = (k: string) => itemScreens[k]
  const f = frame(at('v0810-1-bot'))
  for (const k of ['v0810-2-bot-asks0', 'v0810-3-bot-noitems', 'v0810-4-working', 'v0810-4b-working-last', 'v0810-5-session', 'v0810-5b-session-long', 'v0810-9-toast']) assert.equal(frame(at(k)), f, k)
  const keys = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('key')).map((b) => b.text.trim())
  assert.deepEqual(keys(at('v0810-1-bot')), ['▶ 1 글보기', '2 확인 필요 (1)', '3 직접 말하기', '4 작업 현황', '5 전체 세션 보기', '6 설정'])
  // Seven buttons while it works: "▼ 더" under the column, the window moves with ▶.
  const foot = (u: Ui) => render(u).boxes[1].text
  assert.match(foot(at('v0810-4-working')), /▼ 더$/)
  assert.deepEqual(keys(at('v0810-4b-working-last')).slice(-2), ['6 설정', '▶ 7 작업 멈추기'])
  assert.match(foot(at('v0810-4b-working-last')), /▲ 더$/)
})

test('●● from every screen: one level back each time, then the exit; never a menu', () => {
  const voiceBacks: Array<ScreenId | undefined> = [undefined, 'bots', 'list', 'session', 'full', 'botset', 'status', 'asks', 'convo']
  const base = itemScreens['v0810-1-bot']
  const all: Record<string, Ui> = {
    ...extraScreens,
    'history read': { ...base, screen: 'history', history: { level: 'read', bot: 'a', session: 'b' } },
    'history, PC off': { ...base, connected: false, screen: 'history', history: { level: 'bots' } },
    'editor list': { ...base, screen: 'editor', editor: { id: 'e', mode: 'files', items: [] } },
    'folder': { ...base, screen: 'where', where: { for: 'session', step: 'folder', agents: [], path: '/a/b', parent: '/a', dirs: [], recent: [], roots: [] } },
  }
  const pc = { key: 'a', name: '서버', state: 'on', asks: 0, bots: [] } as unknown as NonNullable<Ui['pcs']>[number]
  Object.assign(all, { pcs: { ...base, screen: 'pcs', session: undefined, pc: 'a', pcs: [pc, { ...pc, key: 'b' }] } })
  const walked = new Set<ScreenId>()
  for (const [name, start] of Object.entries(all)) for (const voiceBack of voiceBacks) for (const singleBot of [false, true]) {
    let u = { ...start }
    const path: string[] = []
    for (;;) {
      walked.add(u.screen)
      path.push(u.screen)
      assert.ok(path.length <= 8, `${name}: no way out: ${path.join(' > ')}`)
      const b = backOf(u, { singleBot, voiceBack })
      if (b.to === 'exit') break
      u = { ...u, screen: b.to, ...(b as { patch?: Partial<Ui> }).patch }
      if (['bots', 'list', 'result', 'convo'].includes(b.to)) u.session = undefined
    }
    if (start.connected) assert.ok(['bots', 'result', 'convo', 'pcs'].includes(path.at(-1)!), `${name}: exits from the top: ${path.join(' > ')}`)
  }
  for (const s of ['bots', 'list', 'convo', 'full', 'speak', 'heard', 'result', 'stop', 'session', 'model', 'botdel', 'devices', 'status', 'botoff', 'asks', 'botset', 'where', 'editor', 'history', 'pcs'] as ScreenId[]) assert.ok(walked.has(s), `${s} walked`)
  const bot = itemScreens['v0810-1-bot']
  assert.deepEqual(backOf({ ...bot, screen: 'full' }), { to: 'result' })
  assert.deepEqual(backOf(bot), { to: 'bots' })
  assert.deepEqual(backOf({ ...bot, screen: 'bots' }), { to: 'exit' })
  // PC → 봇 → 세션: with several PCs the PC list is the top.
  assert.deepEqual(backOf({ ...all.pcs, screen: 'bots' }), { to: 'pcs' })
  assert.deepEqual(backOf(all.pcs), { to: 'exit' })
  // The controller sends every double tap through backOf, and the exit is the system dialog (mode 1).
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
  assert.equal(main.match(/g === 'double'/g)?.length, 1)
  assert.match(main, /shutDownPageContainer\(1\)/)
  for (const u of Object.values(extraScreens)) assert.doesNotMatch(render(u).boxes[1].text, /●● (메뉴|계속)/)
})
