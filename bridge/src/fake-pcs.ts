// Demo PCs for the fake backend (FAKE_PCS=1): a home PC that is on, a MacBook that only exposes a
// bot, and a laptop that is off. No Orca behind them.

import { FakeAdapter } from './adapters/fake.ts'
import { itemsOn } from './items.ts'
import type { PcSource } from './pcs.ts'
import type { Adapter, SessionInfo } from './types.ts'

/** Made-up `orca bot item list` rows of 집사: one with options, one in plain words, one with two questions. */
function fakeItems(t: number): any[] {
  const item = (number: number, title: string, age: number, question: unknown, more = {}) => ({
    uid: `itm_demo${number}`, number, title, status: 'needs_you', version: 1, snoozedUntil: null, lastActivityAt: t - age, question, ...more,
  })
  return [
    item(12, '거실 조명 자동화', 300_000, {
      eventId: 'e31', gist: '해가 진 뒤 조명을 자동으로 켤까요?',
      text: '조명 3개를 연결했고 손으로 켜고 끄는 건 잘 돼요.\n\n해가 진 뒤 조명을 자동으로 켤까요?\n   - 켜기 (recommended): 해 지고 10분 뒤에 켜요\n   - 그대로 두기: 지금처럼 손으로 켜요\n   - 자동화 삭제: 만든 규칙을 모두 지워요',
      decisions: [{ question: '해가 진 뒤 조명을 자동으로 켤까요?', replies: [
        { label: '켜기', detail: '해 지고 10분 뒤에 켜요', recommended: true }, { label: '그대로 두기', detail: '지금처럼 손으로 켜요', recommended: false }, { label: '자동화 삭제', detail: '만든 규칙을 모두 지워요', recommended: false },
      ] }],
    }, { doneMeans: '저녁마다 조명이 알아서 켜진다' }),
    item(15, '가족 앨범 이름', 900_000, {
      eventId: 'e44', gist: '앨범 이름을 무엇으로 할지 알려 주세요.',
      text: '사진 240장을 골라 앨범으로 묶었어요.\n표지는 바닷가 사진으로 골랐어요.\n\n앨범 이름을 무엇으로 할지 알려 주세요.',
    }),
    item(18, '주간 식단표', 1_800_000, {
      eventId: 'e52', gist: '두 가지만 정해 주세요',
      text: '이번 주 식단표 초안이 있어요.\n\n1. 며칠 치를 만들까요?\n   - 5일\n   - 7일\n2. 장보기 목록도 같이 만들까요?\n   - 네\n   - 아니요',
      decisions: [
        { question: '며칠 치를 만들까요?', replies: [{ label: '5일', recommended: false }, { label: '7일', recommended: true }] },
        { question: '장보기 목록도 같이 만들까요?', replies: [{ label: '네', recommended: false }, { label: '아니요', recommended: false }] },
      ],
    }),
  ]
}

export function fakePcs(): PcSource {
  const t = Date.now()
  let open = fakeItems(t)
  const items = itemsOn(async (args) => ({ code: 0, stderr: '', stdout: JSON.stringify({ ok: true, result: { items: args.includes('homebot') ? open : [] } }) }), { ttlMs: 0 })
  const rows: SessionInfo[] = [
    { id: 'fp-1', name: '게임 서버 모드', state: 'answer', summary: '월드를 초기화할까요?', text: '모드를 다 설치했어요.\n\n확인 필요: 월드 파일을 삭제하고 새로 만들까요?\n- 그대로 두기 (추천)\n- 삭제하고 새로 만들기', dispatchId: 'ctx_home1', canStop: true, canDirect: true, updatedAt: t - 40_000 },
    { id: 'fp-2', name: '사진 정리 스크립트', state: 'working', summary: '[2/4] 중복 사진 찾는 중', text: '[2/4] 중복 사진 찾는 중', canDirect: true, updatedAt: t - 90_000 },
    { id: 'fp-3', name: '백업 점검', state: 'done', summary: '백업 3개 모두 정상', text: '백업 3개 모두 정상이에요.', canDirect: true, updatedAt: t - 3 * 3600_000 },
  ]
  const sessions = {
    sessions: async () => rows.map((s) => ({ ...s })),
    async stopSession(id: string) {
      const s = rows.find((x) => x.id === id || x.dispatchId === id)!
      Object.assign(s, { state: 'done', canStop: false, summary: '꺼짐 (소유자가 멈춤)', updatedAt: Date.now() })
      return { action: 'stopped' as const }
    },
    async direct(id: string, text: string) {
      const s = rows.find((x) => x.id === id || x.dispatchId === id)!
      Object.assign(s, { state: 'working', summary: `지시 받음: ${text}`.slice(0, 60), updatedAt: Date.now() })
      return { via: 'chat' as const }
    },
  }
  const talk = (b: { name: string }): Adapter => {
    const a = new FakeAdapter({ stepMs: Number(process.env.FAKE_STEP_MS ?? 600), workers: false, botName: b.name })
    // Like a real bot: told the owner's answer, it goes on and changes its own item.
    const heard = (text: string): string | undefined => {
      const [, n, title, said] = /^(?:항목 답변|Item answer) \(#(\d+) [「"](.*)[」"]\): ([^]*?)\n\n/.exec(text) ?? []
      if (n) open = open.filter((i) => i.number !== Number(n))
      return n && `${title}: "${said.replace(/\n/g, ', ')}" 로 이어서 할게요. 항목도 작업 중으로 바꿨어요.`
    }
    const start = a.start.bind(a)
    a.start = (id, text, emit) => {
      const reply = heard(text)
      if (!reply) return start(id, text, emit)
      emit({ type: 'tool', name: 'orca', detail: 'bot item set', phase: 'start' })
      return { finished: new Promise((r) => setTimeout(() => (emit({ type: 'done', status: 'completed', text: reply }), r()), 900)) }
    }
    a.steer = async (_id, text) => void heard(text)
    return a
  }
  return async () => [
    { name: '집 PC', kind: 'env', online: true, via: 'home', sessions, talk, items, bots: [
      { id: 'homebot', name: '집사', purpose: '집 PC 관리와 개인 프로젝트', last: '백업 점검을 마쳤어요. 이상 없어요.', updatedAt: t - 3600_000 },
      { id: 'writer', name: 'Writer', purpose: '블로그 글 초안', last: '초안 2개를 올려 뒀어요', updatedAt: t - 7200_000 },
    ] },
    { name: '길동의 MacBook Pro', kind: 'client', online: true, via: 'mac', talk, note: '봇에게 말하기만 돼요. 세션까지 보려면 그 PC 에서 add-pc.sh 로 등록하세요', bots: [{ id: 'even2', name: 'Even2', purpose: 'Mac 작업 코디네이터' }] },
    { name: '옛 노트북', kind: 'env', online: false, lastSeen: t - 2 * 86_400_000, bots: [{ id: 'old', name: '정리봇', last: '다운로드 폴더 정리 끝' }] },
  ]
}
