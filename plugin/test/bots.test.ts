// 0.7.0: the bot list (root), "+ 새 봇" by voice (name, then purpose, then confirm), another bot's
// Level 1 with its own name and model, "봇 끄기" on the second tap, banners that name the bot.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerText, botItems, buttons, choiceText, render, gridScreen, type Ui } from '../src/screens.ts'
import { botScreens, orchScreens } from '../src/fixtures.ts'

const s = botScreens
const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
const cards = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('bot')).map((b) => b.text)
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const box = (u: Ui, name: string) => (render(u).boxes.find((b) => b.name === name)?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (name === 'left' && gridScreen(u) ? '' : m))
const texts = (u: Ui) => render(u).boxes.map((b) => b.text).join('\n')

test('bot list: every bot with its mark, its state when not idle, and its last words; + 새 봇 last', () => {
  const u = s['bots-1-list']
  assert.deepEqual(botItems(u).map((b) => b.name), ['Glass', 'Research', '서버 점검', '새 봇', '연결된 기기'])
  // 1.0.6: the header counts only what waits on the owner; ● waits, ○ works, ■ idle (as in the Widget).
  assert.match(head(u), /^Orca Glass  봇 3 +● 답변 필요 1$/)
  const [glass, research] = cards(u)
  assert.match(glass, /^▶ ○ Glass +작업 중\n결제 모듈 세션이/, 'focused, working, its last words')
  assert.match(research, /^● Research +답변 필요\n찾은 논문 5편/)
  assert.match(foot(u), /^●● 나가기 +▼ 2개 더$/)
  const third = cards(s['bots-3-new'])
  assert.ok(third.some((c) => /^▶ \+ 새 봇\n이름과 할 일을 말하면/.test(c)))
  assert.match(foot(s['bots-3-new']), /● 새 봇 말하기/)
  assert.equal(cards(s['bots-2-list-research']).length, 3, 'three cards a screen, two lines each')
  assert.ok(cards(u).every((c) => c.split('\n').length === 2))
  assert.deepEqual(botItems({ ...u, canCreate: false }).map((b) => b.name), ['Glass', 'Research', '서버 점검', '연결된 기기'], 'no + 새 봇 when the backend cannot make bots')
})

test('+ 새 봇: name heard -> purpose -> confirm shows both -> 봇 만들기', () => {
  assert.match(head(s['bots-4-name-heard']), /^새 봇  이름 확인/)
  assert.deepEqual(labels(s['bots-4-name-heard']), ['다음: 할 일 말하기', '다시 말하기', '취소'])
  assert.match(head(s['bots-5-purpose-speak']), /^새 봇 문서 정리  할 일 듣는 중/)
  assert.match(box(s['bots-5-purpose-speak'], 'left'), /이 봇이 할 일을/)
  const c = s['bots-6-confirm']
  assert.match(head(c), /^새 봇  만들기 전 확인/)
  assert.deepEqual(labels(c), ['봇 만들기', '다시 말하기', '취소'])
  assert.match(box(c, 'box'), /^이름: 문서 정리\n할 일: README 와 docs/)
})

test('another bot\'s Level 1: its name, its sessions, its model in 설정; 봇 끄기 asks first', () => {
  const r = s['bots-8-research']
  assert.match(head(r), /^● Research  답변 필요/)
  assert.deepEqual(labels(r).slice(0, 4), ['최신순', '인용 많은 순', '그만', '기타 · 말로 답하기'])
  const list = s['bots-9-research-sessions']
  assert.match(head(list), /^Research  세션/)
  assert.match(foot(list), /●● 봇 화면/)
  const off = s['bots-11-botoff']
  assert.match(head(off), /^● Research  확인 필요/)
  assert.deepEqual(buttons(off).map(choiceText), ['1 취소 (추천)', '2 봇 끄기'])
  assert.match(texts(off).replace(/\n/g, ' '), /같은 이름으로 만들면 돌아와요/)
  const res = { ...off, screen: 'result' as const, focus: 0 }
  assert.equal(head(res), '■ Research  완료', 'the model is in 설정 (1.0.6)')
  assert.match(box({ ...res, screen: 'botset', focus: 0 }, 'left'), /모델  Sonnet 5\.5/)
  // 0.8.7 (owner): numbered 1-6; 설정 holds 모델·노력, 봇 끄기 and (a made bot) 봇 삭제.
  assert.deepEqual(labels(res), ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  assert.deepEqual(buttons({ ...res, screen: 'botset', focus: 0 }).map((b) => b.label), ['모델·노력', '봇 끄기', '봇 삭제', '돌아가기'])
  assert.match(render(s['bots-12-model']).boxes.slice(0, 2).map((b) => b.text).join('\n'), /Sonnet 5\.5 · high/)
  assert.deepEqual(labels(s['bots-12-model']).slice(0, 4), ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5 (지금)', 'Haiku 5.5'])
  assert.equal(head(s['bots-7-made']), '■ 문서 정리  완료')
  const ask = buttons({ ...orchScreens['lv3-session'], bot: { id: 'research', name: 'Research' } })
  assert.deepEqual(ask.slice(1, 3).map((b) => b.label), ['직접 지시', 'Research에게 묻기'])
  assert.equal(ask[2].short, '봇에게 묻기', 'a long bot name is never cut in its box')
})

test('banners name the bot: another bot asks (봇 목록에서), a session of this bot asks (확인 필요에서)', () => {
  const b = s['bots-10-banner']
  assert.match(box(b, 'banner'), /^● Research  답변 필요 +봇 목록에서$/)
  assert.match(bannerText({ id: 'r', name: 'Research', bot: 'research', botName: 'Research', kind: 'notice' }), /^■ Research  새 알림 +봇 목록에서$/)
  assert.match(bannerText({ id: 'w1', name: '결제 모듈', botName: 'Glass' }), /^● Glass › 결제 모듈  답변 필요 +확인 필요에서$/)
  assert.equal(render({ ...b, screen: 'bots' }).boxes.find((x) => x.name === 'banner'), undefined, 'not on the bot list itself')
})
