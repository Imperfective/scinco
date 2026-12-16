// Demo PCs for the fake backend (FAKE_PCS=1): a home PC that is on, a MacBook that only exposes a
// bot, and a laptop that is off. No Orca behind them.

import { FakeAdapter } from './adapters/fake.ts'
import type { PcSource } from './pcs.ts'
import type { SessionInfo } from './types.ts'

export function fakePcs(): PcSource {
  const t = Date.now()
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
  const talk = (b: { name: string }) => new FakeAdapter({ stepMs: Number(process.env.FAKE_STEP_MS ?? 600), workers: false, botName: b.name })
  return async () => [
    { name: '집 PC', kind: 'env', online: true, via: 'home', sessions, talk, bots: [
      { id: 'homebot', name: '집사', purpose: '집 PC 관리와 개인 프로젝트', last: '백업 점검을 마쳤어요. 이상 없어요.', updatedAt: t - 3600_000 },
      { id: 'writer', name: 'Writer', purpose: '블로그 글 초안', last: '초안 2개를 올려 뒀어요', updatedAt: t - 7200_000 },
    ] },
    { name: '길동의 MacBook Pro', kind: 'client', online: true, via: 'mac', talk, note: '봇에게 말하기만 돼요. 세션까지 보려면 그 PC 에서 add-pc.sh 로 등록하세요', bots: [{ id: 'even2', name: 'Even2', purpose: 'Mac 작업 코디네이터' }] },
    { name: '옛 노트북', kind: 'env', online: false, lastSeen: t - 2 * 86_400_000, bots: [{ id: 'old', name: '정리봇', last: '다운로드 폴더 정리 끝' }] },
  ]
}
