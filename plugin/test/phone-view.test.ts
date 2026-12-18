// The phone's chat view: who speaks (runs of one side), the reply's Markdown, and that a reply only ever becomes text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SAME_TIME, blocksOf, clockOf, dayLabel, groupsOf, itemsOf, sideOf, whenOf, type ChatTurn, type Item } from '../src/chat.ts'

const me = (key: string): Item => ({ key, k: 'me', text: key })
const bot = (key: string): Item => ({ key, k: 'bot', text: key })

test('one side\'s run leads once: my message, then the bot\'s text, tools and question as one reply', () => {
  const items: Item[] = [
    me('a'), bot('b'), { key: 'w', k: 'work', text: 'Bash npm test' }, { key: 's', k: 'steps', list: ['Read x'] },
    { key: 'q', k: 'ask', ask: { id: 'q', summary: '?', choices: ['once', 'deny'] }, open: true },
    me('c'), me('d'), { key: 'n', k: 'note', text: 'Scinco 알림' }, bot('e'), { key: 'e2', k: 'error', text: 'boom' },
  ]
  const g = groupsOf(items)
  assert.deepEqual(g.map((x) => `${x.item.key}:${x.side}${x.lead ? '*' : ''}`), [
    'a:me*', 'b:bot*', 'w:bot', 's:bot', 'q:bot', 'c:me*', 'd:me', 'n:page*', 'e:bot*', 'e2:bot',
  ])
  assert.equal(sideOf({ key: 'l', k: 'loading' }), 'page')
  assert.equal(sideOf({ key: 'r', k: 'retry', prompt: 'x' }), 'page')
  assert.deepEqual(groupsOf([]), [])
})

test('headers: a sender shows its avatar and name where it starts, after a date line, and again after a while', () => {
  const day1 = new Date(2026, 11, 2, 14, 0).getTime()
  const day2 = new Date(2026, 11, 3, 9, 0).getTime()
  const at = (key: string, k: 'me' | 'bot', t?: number): Item => ({ key, k, text: key, ...(t === undefined ? {} : { at: t }) })
  const items: Item[] = [
    at('a', 'me', day1), at('b', 'bot'), { key: 'w', k: 'work', text: 'x' },
    at('c', 'me', day1 + 60_000), at('d', 'me', day1 + 2 * 60_000), at('e', 'me', day1 + 2 * 60_000 + SAME_TIME + 1),
    { key: 'n', k: 'note', text: '알림' }, at('f', 'bot', day2), at('g', 'bot', day2 + 1000),
    at('p', 'me'),
  ]
  const g = groupsOf(items)
  assert.deepEqual(g.map((x) => `${x.item.key}${x.head ? '^' : ''}${x.day ? '#' : ''}`), [
    'a^#', 'b^', 'w', 'c^', 'd', 'e^', 'n', 'f^#', 'g', 'p^',
  ])
  assert.equal(g[0].day, day1)
  assert.equal(g[7].day, day2)
  // Notes and other lines of the page never carry a header.
  assert.equal(groupsOf([{ key: 'l', k: 'loading' }])[0].head, false)
})

test('times and date lines read like a messenger\'s', () => {
  const t = new Date(2026, 11, 2, 14, 54).getTime()
  assert.match(clockOf(t), /2:54/)
  assert.match(dayLabel(t, new Date(2026, 11, 18).getTime()), /12월 2일|December 2/)
  assert.match(dayLabel(t, new Date(2027, 0, 5).getTime()), /2026/)
})

test('a list shows the clock today and the date before', () => {
  const now = new Date(2026, 11, 18, 15, 0).getTime()
  assert.match(whenOf(new Date(2026, 11, 18, 9, 5).getTime(), now), /9:05/)
  assert.match(whenOf(new Date(2026, 11, 17, 9, 5).getTime(), now), /12월 17일|Dec 17/)
  assert.match(whenOf(new Date(2025, 6, 1).getTime(), now), /2025/)
})

test('what the bot did folds into one line under its answer, not above it', () => {
  const t: ChatTurn = { id: 't', prompt: '고쳐 줘', at: 1, status: 'completed', text: '고쳤어요.', files: ['a/b.ts'], tests: { passed: 3, failed: 0 },
    parts: [{ k: 'tool', text: 'Read a/b.ts' }, { k: 'tool', text: 'Edit a/b.ts' }], loaded: true }
  const items = itemsOf([t], [], { active: false })
  assert.deepEqual(items.map((x) => x.k), ['me', 'bot', 'steps'])
  const bot = items[1] as Extract<Item, { k: 'bot' }>
  assert.deepEqual([bot.files, bot.tests], [['a/b.ts'], { passed: 3, failed: 0 }])
})

test('Markdown: paragraphs, headings, lists and code blocks', () => {
  const b = blocksOf('# 결과\n첫 줄\n둘째 줄\n\n다음 문단\n- 하나\n- **둘**\n  이어지는 줄\n* 셋\n\n3. 셋째\n4) 넷째\n\n```ts\nconst x = 1\n\n  // indent\n```\n끝')
  assert.deepEqual(b.map((x) => (x.code ? `code:${x.lang}` : x.list ? `${x.list}@${x.start}:${x.items.length}` : x.head ? 'head' : 'p')), [
    'head', 'p', 'p', 'ul@1:3', 'ol@3:2', 'code:ts', 'p',
  ])
  const p = b[1] as { spans: Array<{ text: string }> }
  assert.equal(p.spans.map((s) => s.text).join(''), '첫 줄\n둘째 줄', 'single newlines stay in one paragraph')
  const ul = b[3] as { items: Array<Array<{ text: string; b?: boolean }>> }
  assert.deepEqual(ul.items[1], [{ text: '둘', b: true }, { text: '\n이어지는 줄' }], 'an indented line goes on with its item')
  const code = b[5] as { text: string }
  assert.equal(code.text, 'const x = 1\n\n  // indent', 'code keeps its blank lines and indentation')
})

test('Markdown: an unclosed fence still shows its code; a list ends at a plain line', () => {
  assert.deepEqual(blocksOf('```\nnpm test'), [{ code: true, lang: '', text: 'npm test' }])
  const b = blocksOf('- a\n- b\n그 다음')
  assert.deepEqual(b.map((x) => (x.code ? 'code' : x.list ?? 'p')), ['ul', 'p'])
  // "1." in the middle of a sentence is not a list.
  assert.deepEqual(blocksOf('버전 1.2 를 올렸어요').map((x) => (x.code ? 'code' : x.list ?? 'p')), ['p'])
})

test('Markdown: HTML in a reply stays text', () => {
  const b = blocksOf('<img src=x onerror=alert(1)> and `<script>`\n- <b>bold?</b>')
  const text = JSON.stringify(b)
  assert.match(text, /<img src=x onerror=alert\(1\)>/)
  assert.deepEqual((b[0] as { spans: unknown[] }).spans, [{ text: '<img src=x onerror=alert(1)> and ' }, { text: '<script>', code: true }])
})

// ── The renderer, on a stand-in DOM that refuses HTML ───────────────────────────────────────
class FakeText {
  nodeType = 3
  textContent: string
  constructor(t: string) {
    this.textContent = t
  }
}
class FakeEl {
  nodeType = 1
  children: Array<FakeEl | FakeText> = []
  attrs: Record<string, string> = {}
  className = ''
  translate = true
  onclick: unknown = null
  private own = ''
  tagName: string
  constructor(tag: string) {
    this.tagName = tag
  }
  set innerHTML(_: string) {
    throw new Error('innerHTML was used')
  }
  insertAdjacentHTML(): void {
    throw new Error('insertAdjacentHTML was used')
  }
  set textContent(v: string) {
    this.own = v
    this.children = []
  }
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join('')
  }
  append(...nodes: Array<FakeEl | FakeText | string>): void {
    for (const n of nodes) this.children.push(typeof n === 'string' ? new FakeText(n) : n)
  }
  setAttribute(k: string, v: string): void {
    this.attrs[k] = v
  }
  addEventListener(): void {}
}
const tags = (n: FakeEl | FakeText): string[] => (n instanceof FakeEl ? [n.tagName, ...n.children.flatMap(tags)] : [])

test('a reply is drawn from text nodes only: no innerHTML, no tags from the text', async () => {
  Object.assign(globalThis, {
    document: { createElement: (t: string) => new FakeEl(t), createTextNode: (t: string) => new FakeText(t), createRange: () => ({}) },
  })
  const { mdNode } = await import('../src/phone.ts')
  const evil = '<img src=x onerror=alert(1)>\n**<script>alert(1)</script>**\n- `<iframe>`\n\n```html\n<script>alert(2)</script>\n```'
  const node = mdNode(evil) as unknown as FakeEl
  const seen = tags(node)
  for (const bad of ['img', 'script', 'iframe']) assert.ok(!seen.includes(bad), `no <${bad}> element`)
  assert.deepEqual([...new Set(seen)].sort(), ['b', 'button', 'code', 'div', 'li', 'p', 'pre', 'span', 'ul'])
  assert.match(node.textContent, /<img src=x onerror=alert\(1\)>/)
  assert.match(node.textContent, /<script>alert\(2\)<\/script>/)
})

test('the phone page sets innerHTML in one place only: the glasses view, from its own escaped boxes', () => {
  const src = readFileSync(new URL('../src/phone.ts', import.meta.url), 'utf8')
  const uses = src.split('\n').filter((l) => /innerHTML|insertAdjacentHTML|outerHTML/.test(l))
  assert.deepEqual(uses.map((l) => l.trim()), ['svg.innerHTML = drawBoxes(boxes)'])
  assert.ok(!/innerHTML/.test(readFileSync(new URL('../src/chat.ts', import.meta.url), 'utf8')))
})
