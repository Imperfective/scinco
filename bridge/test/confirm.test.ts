import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_OPTIONS, YES_NO, answerFor, formatAnswer, parseConfirm, parseFreeQuestion, parseQuestion } from '../src/confirm.ts'

test('confirm convention: question, options, command, preface', () => {
  const c = parseConfirm('작업했습니다.\n\n**확인 필요: main 에 머지할까요?**\n1. 머지\n2) 보류\n명령: `git merge feat`\n')
  assert.deepEqual(c, { question: 'main 에 머지할까요?', options: ['머지', '보류'], command: 'git merge feat', preface: '작업했습니다.', source: 'convention' })
  assert.deepEqual(parseConfirm('확인 필요: 진행할까요?')?.options, DEFAULT_OPTIONS, 'no options listed: 예/아니오')
  assert.equal(parseConfirm('확인이 필요하면 말해 주세요.'), null, 'only the exact prefix counts')
  assert.equal(parseConfirm('그냥 답입니다.'), null)
  const last = parseConfirm('확인 필요: 첫번째?\n- a\n- b\n\n확인 필요: 두번째?\n- c\n- d')
  assert.equal(last?.question, '두번째?', 'the last block wins')
  assert.equal(formatAnswer('머지'), '확인 응답: 머지')
})

test('convention: a real Glass reply with "(추천)" — recommended first, mark stripped', () => {
  const text = `제 추천은 전부 진행하는 것입니다. 테스트를 모두 통과했고, 충돌은 import 한 줄뿐이었습니다.
진행하면 main에 합치고, 버전을 0.4.1로 올려 .ehpk를 만들고, 브리지를 재시작합니다.

확인 필요: 추천대로 main 반영과 배포 준비를 할까요?
- 진행 (추천)
- main 합치기만
- 취소/보류
명령: git merge feature/paging-notices`
  const c = parseQuestion(text)!
  assert.equal(c.source, 'convention')
  assert.deepEqual(c.options, ['진행', 'main 합치기만', '취소/보류'])
  assert.equal(c.recommended, 0)
  assert.equal(c.command, 'git merge feature/paging-notices')
  assert.match(c.preface, /^제 추천은/)
  // A recommended option in the middle moves to the top; the last ("no") one stays last.
  const mid = parseConfirm('확인 필요: 어떤 알림을 만들까요?\n- 휴대폰 푸시 알림\n- 안경 진동·배너 강화 (추천)\n- 2분마다 진행 알림\n- 취소/보류')!
  assert.deepEqual(mid.options, ['안경 진동·배너 강화', '휴대폰 푸시 알림', '2분마다 진행 알림', '취소/보류'])
  assert.equal(mid.recommended, 0)
  const lastRec = parseConfirm('확인 필요: 지울까요?\n- 삭제\n- 보류 (추천)')!
  assert.deepEqual([lastRec.options, lastRec.recommended], [['삭제', '보류'], 1])
  assert.equal(answerFor(c, '진행'), '확인 응답: 진행')
})

test('free form: numbered list after the question (1. / 1) / 1번 / ①)', () => {
  const samples = [
    '테스트는 모두 통과했습니다.\n\n어떻게 진행할까요?\n1. main에 바로 머지\n2. PR만 만들기\n3. 보류',
    '테스트는 모두 통과했습니다.\n\n어떻게 진행할까요?\n1) main에 바로 머지\n2) PR만 만들기\n3) 보류',
    '테스트는 모두 통과했습니다.\n\n어떻게 진행할까요?\n1번 main에 바로 머지\n2번 PR만 만들기\n3번 보류',
    '테스트는 모두 통과했습니다.\n\n어떻게 진행할까요?\n① main에 바로 머지\n② PR만 만들기\n③ 보류',
    '테스트는 모두 통과했습니다.\n\n**어떻게 진행할까요?**\n\n1. **main에 바로 머지**\n2. **PR만 만들기**\n3. **보류**\n',
  ]
  for (const s of samples) {
    const q = parseQuestion(s)
    assert.ok(q, s)
    assert.equal(q.source, 'list')
    assert.equal(q.question, '어떻게 진행할까요?')
    assert.deepEqual(q.options, ['main에 바로 머지', 'PR만 만들기', '보류'], s)
    assert.equal(q.preface, '테스트는 모두 통과했습니다.')
    assert.equal(answerFor(q, 'PR만 만들기'), 'PR만 만들기', 'free-form answers go back as plain text')
  }
})

test('free form: lettered, bulleted, list-then-question, long items cut at the dash', () => {
  const ab = parseQuestion('두 가지 방법이 있습니다.\nA) 캐시를 지우고 다시 빌드\nB) 의존성을 고정\n어느 쪽으로 할까요?')!
  assert.deepEqual([ab.question, ab.options, ab.preface], ['어느 쪽으로 할까요?', ['캐시를 지우고 다시 빌드', '의존성을 고정'], '두 가지 방법이 있습니다.'])
  const plan = parseQuestion('어떤 안으로 갈까요?\nA안: 지금 배포\nB안: 내일 아침 배포')!
  assert.deepEqual(plan.options, ['지금 배포', '내일 아침 배포'])
  const bullets = parseQuestion('알림 방식을 골라 주세요.\n- 휴대폰 푸시\n- 안경 배너\n- 둘 다')!
  assert.deepEqual(bullets.options, ['휴대폰 푸시', '안경 배너', '둘 다'])
  const long = parseQuestion('어떻게 할까요?\n1. 지금 머지 (추천) — 테스트 58개가 모두 통과했고 충돌도 import 한 줄뿐이라 바로 반영해도 됩니다\n2. PR만 만들기 — 리뷰를 받고 나중에 반영합니다. 급하지 않으면 이쪽이 안전합니다')!
  assert.deepEqual([long.options, long.recommended], [['지금 머지', 'PR만 만들기'], 0])
})

test('free form: yes/no questions get 네 / 아니요', () => {
  const y = parseQuestion('NOTES.md 정리를 끝냈습니다. 커밋은 아직 안 했습니다.\n바로 커밋할까요?')!
  assert.deepEqual([y.source, y.question, y.options], ['yesno', '바로 커밋할까요?', YES_NO])
  assert.equal(y.preface, 'NOTES.md 정리를 끝냈습니다. 커밋은 아직 안 했습니다.')
  assert.deepEqual(parseQuestion('빌드가 끝났습니다. 진행할까요?')?.options, YES_NO, 'question as the last sentence of a line')
  assert.deepEqual(parseQuestion('브리지를 재시작해도 괜찮을까요?')?.options, YES_NO)
  assert.deepEqual(parseQuestion('지금 배포하시겠어요?')?.options, YES_NO)
})

test('not a question: reports, open questions, lists without a question', () => {
  assert.equal(parseQuestion('작업을 끝냈습니다.\n- bridge 23 통과\n- plugin 58 통과'), null, 'a report list')
  assert.equal(parseQuestion('어떤 이름으로 할까요?'), null, 'open question: answer by voice')
  assert.equal(parseQuestion('무엇을 도와드릴까요?'), null)
  assert.equal(parseQuestion('왜 실패했는지 보시겠어요? 로그는 NOTES.md 에 있습니다.'), null, 'question not at the end')
  assert.equal(parseQuestion('어떻게 할까요?\n1. 하나만'), null, 'one option is not a choice')
  assert.equal(parseQuestion('어떻게 할까요?\n' + Array.from({ length: 7 }, (_, i) => `${i + 1}. 선택 ${i + 1}`).join('\n')), null, 'more than 6')
  assert.equal(parseQuestion('버전을 1.5배로 늘렸습니다.\n2. 단계는 끝났습니다.'), null)
  assert.equal(parseFreeQuestion(''), null)
})
