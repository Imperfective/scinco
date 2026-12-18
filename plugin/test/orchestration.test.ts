// Three levels (0.6.0): Level 1 = Glass (the bot) with "세션 N", Level 2 = the sessions it started
// ("+ 새 세션", live, past, "지난 세션 모두 닫기"), Level 3 = one session (직접 지시 / Glass에게 묻기 /
// 세션 끄기·닫기 with a second tap, 전체 보기). Model / effort picker from Level 1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buttons, homeItems, relatedSession, render, sessionsLabel, gridScreen, type Ui } from '../src/screens.ts'
import { orchScreens } from '../src/fixtures.ts'

const s = orchScreens
const head = (u: Ui) => render(u).boxes[0].text.split('\n')[0]
const foot = (u: Ui) => render(u).boxes[1].text
const cards = (u: Ui) => render(u).boxes.filter((b) => b.name.startsWith('card')).map((b) => b.text)
// 0.8.2: the right column only (the numbered work items are drawn on the left).
const labels = (u: Ui) => buttons(u).filter((b) => !b.left).map((b) => b.label)
const left = (u: Ui) => (render(u).boxes.find((b) => b.name === 'left')?.text ?? '').replace(/^.*\n\n(?=[^])/, (m) => (gridScreen(u) ? '' : m))

test('level 1 (0.7.3 bot screen): Glass\'s latest reply, 직접 말하기 / 작업 현황 정리 / 전체 보기 / 봇 끄기, then the rest', () => {
  const u = s['lv1-bot']
  assert.match(head(u), /^■ Glass  완료/)
  assert.match(left(u), /결제 모듈 세션/)
  assert.equal(sessionsLabel(u), '세션 2 ●', 'two live, one needs an answer')
  assert.deepEqual(labels(u), ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  assert.equal(relatedSession(u)?.id, 'w1', 'the reply names ctx_7f3a91c2d0e4')
  assert.match(foot(u), /●● 봇 목록/, '0.7.0: the bot list is one double tap up')
  const ask = s['lv1-ask']
  // 1.0.6: the sessions button says what the bot screen's says.
  assert.deepEqual(labels(ask), ['3번', '5번', '없음', '기타 · 말로 답하기', '글보기', '전체 세션 보기', '세션 보기'])
  assert.deepEqual(labels(s['lv1-working']), ['글보기', '확인 필요 (1)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정', '작업 멈추기'])
  const empty = s['lv1-empty']
  assert.deepEqual(labels(empty), ['글보기', '확인 필요 (0)', '직접 말하기', '작업 현황 정리', '전체 세션 보기', '설정'])
  assert.match(left(empty), /아직 대화가 없어요/)
})

test('level 2: + 새 세션, live first, then past, then 지난 세션 모두 닫기 (second tap)', () => {
  const u = s['lv2-sessions']
  assert.deepEqual(homeItems(u).map((r) => r.name), ['새 세션', '결제 모듈', '입력 검증', 'README 정리', '로그 정리', '의존성 점검', '지난 세션 모두 닫기'])
  assert.match(head(u), /^Glass  세션 +● 답변 필요 1$/)
  const c = cards(u)
  assert.match(c[0], /^\+ 새 세션/)
  assert.match(c[1], /^▶ ● 결제 모듈 +답변 필요/)
  assert.match(foot(u), /●● 봇 화면/)
  assert.match(cards(s['lv2-past'])[1], /^▶ ■ 로그 정리 +지난 세션/)
  const armed = s['lv2-closeall']
  assert.match(cards(armed).at(-1)!, /^▶ 한 번 더 누름 · 3개 닫기/)
  assert.match(foot(armed), /한 번 더: 3개 닫기/)
  assert.match(cards({ ...armed, armed: false }).at(-1)!, /^▶ 지난 세션 모두 닫기 \(3\)\n README 정리, 로그 정리, 의존성 점검|^▶ 지난 세션 모두 닫기 \(3\)\nREADME 정리/)
  assert.ok(!homeItems({ ...u, sessions: u.sessions.filter((x) => x.state !== 'done' || x.main) }).some((r) => r.kind === 'closeall'))
})

test('level 3: 직접 지시 / Glass에게 묻기 / 세션 끄기 / 전체 보기; finished = 세션 닫기; second tap', () => {
  const u = s['lv3-session']
  assert.match(head(u), /^○ 입력 검증 +작업 중$/)
  // 0.8.7: the last is 설정 (세션 끄기·닫기 inside, its second tap there).
  assert.deepEqual(labels(u), ['글보기', '직접 지시', 'Glass에게 묻기', '설정'])
  assert.ok(!left(u).includes('ctx_'), '1.0.6: no internal id')
  const set = (x: Ui) => labels({ ...x, screen: 'botset' })
  assert.deepEqual(set(u), ['세션 끄기', '돌아가기'])
  // 1.0.6: how far first, then its words.
  assert.match(left(u), /^━+─+  2\/4\n경계값 테스트 작성 중\n\nsignup 폼의 입력 검증/)
  assert.match(foot(u), /●● 세션 목록/)
  const armed = s['lv3-stop-confirm2']
  assert.equal(set({ ...armed })[0], '한 번 더 누름')
  assert.match(foot(armed), /한 번 더: 세션 끄기/)
  const past = s['lv3-past']
  assert.deepEqual(labels(past), ['글보기', '직접 지시', 'Glass에게 묻기', '설정'])
  assert.deepEqual(set(past), ['세션 닫기', '돌아가기'])
  assert.match(head(past), /지난 세션$/)
  const gone = { ...past, session: { ...past.session!, canStop: false } }
  assert.equal(set(gone)[0], '세션 닫기', 'a finished session can always be closed (taken off the list)')
  const notMine = { ...u, session: { ...u.session!, dispatchId: undefined } }
  assert.ok(!labels(notMine).includes('직접 지시'), 'direct only to workers Glass started')
})

test('voice: direct instruction and a question to Glass get their own confirm', () => {
  assert.match(head(s['lv3-direct-heard']), /^입력 검증  보내기 전 확인/)
  assert.match(left(s['lv3-direct-heard']), /바로 보낼까요\? Glass 를\s거치지/)
  assert.deepEqual(labels(s['lv3-direct-heard']), ['세션에 보내기', '다시 말하기', '취소'])
  assert.deepEqual(labels(s['lv3-ask-heard']), ['Glass에게 묻기', '다시 말하기', '취소'])
  assert.match(head(s['lv2-new-speak']), /^새 세션  듣는 중/)
  assert.deepEqual(labels(s['lv2-new-heard']), ['새 세션 시작', '다시 말하기', '취소'])
})

test('model picker: models with the current one ticked, then its effort levels', () => {
  const m = s['lv1-model']
  assert.deepEqual(labels(m), ['Fable 5.2', 'Opus 5.5 (지금)', 'Sonnet 5.5', 'Haiku 5.5', '노력 medium'], '0.7.0: names with versions')
  // 1.0.6: what it is now leads the left side; the header names the place.
  assert.equal(head(m), 'Glass  모델·노력')
  assert.match(left(m), /^지금: Opus 5\.5 · medium/)
  const e = s['lv1-effort']
  assert.deepEqual(labels(e), ['low', 'medium (지금)', 'high', 'xhigh', 'max', '모델 고르기'])
  const haiku = { ...m, settings: { ...m.settings!, model: 'haiku', modelLabel: 'Haiku 5.5', effort: null, efforts: [] } }
  assert.deepEqual(labels(haiku), ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5 (지금)'], 'no effort row for a model without levels')
  assert.match(left(haiku), /^지금: Haiku 5\.5\n/)
  assert.match(left(haiku), /노력 단계가 없어요/)
})

test('0.8.5 session model: "모델·노력" on a session that can change, the bot\'s picker for that session, 설정 shows its model', () => {
  const sm = s['lv3-session-model']
  assert.deepEqual(labels(sm), ['글보기', '직접 지시', 'Glass에게 묻기', '설정'])
  assert.deepEqual(labels({ ...sm, screen: 'botset' }), ['모델·노력', '세션 닫기', '돌아가기'], '0.8.7: 설정 holds the session 모델·노력, then the dangerous one')
  assert.match(head(sm), /지난 세션$/)
  assert.match(left({ ...sm, screen: 'botset' }), /^모델  Sonnet 5\.5 · high/)
  assert.ok(!labels({ ...s['lv3-past'], screen: 'botset' }).includes('모델·노력'), 'hidden where it cannot change (a Codex terminal, a closed one)')
  assert.ok(!head(s['lv3-past']).includes('·'), 'no model shown before it is known')
  const m = s['lv3-model']
  assert.deepEqual(labels(m), ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5 (지금)', 'Haiku 5.5', '노력 high'], 'same list as the bot\'s, current one marked')
  assert.match(head(m), /^README 정리  모델·노력/)
  assert.match(left(m), /이 세션만, 다음 답부터/)
  assert.deepEqual(labels(s['lv3-effort']), ['low', 'medium', 'high (지금)', 'xhigh', 'max', '모델 고르기'])
  assert.match(left(s['lv3-model-busy']), /지금은 바꿀 수 없어요/)
  // The bot's own picker is untouched by a session's (settingsFor unset).
  assert.deepEqual(labels({ ...m, settingsFor: undefined }), ['Fable 5.2', 'Opus 5.5 (지금)', 'Sonnet 5.5', 'Haiku 5.5', '노력 medium'])
  // Loading: only 닫기 until that session's settings arrive.
  assert.deepEqual(labels({ ...m, sessionSettings: undefined }), ['닫기'])
})
