// Scripted backend for tests and the simulator demo. One turn = stream some text, run two tools
// (one allowlisted, one that needs the owner), wait for the approval, then — like a Scinco
// bot following the "확인 필요:" convention — ask a free-option confirm question, then finish.

import { HttpError, type Adapter, type AgentSettings, type ApprovalChoice, type Emit, type SessionInfo, type TurnFacts, type TurnHandle } from '../types.ts'
import { modelLabel } from '../models.ts'

export interface FakeOptions {
  /** Delay between scripted steps (ms). Tests use 0-5; the demo uses ~400 so streaming is visible. */
  stepMs?: number
  /** Command the script asks approval for. Allowlisted commands are answered by the bridge policy. */
  askCommand?: string
  facts?: TurnFacts
  /** Show the two demo workers next to the Glass conversation (default true). */
  workers?: boolean
  /** The bot this conversation is (0.7.0): its name in replies. */
  botName?: string
}

interface FakeTurn {
  approvals: Map<string, (answer: { choice: ApprovalChoice; option?: string }) => void>
  stopped: boolean
  wake?: () => void
}

const DEFAULT_FACTS: TurnFacts = {
  changedFiles: ['src/auth/login.ts', 'test/login.test.ts'],
  tests: { passed: 42, failed: 0 },
  diff: [
    '+  if (!user) return res.status(401)',
    '-  if (user == null) throw new Error()',
    '+  const token = sign(user.id, { ttl: 900 })',
    '+test("rejects unknown user", ...)',
  ],
}

/** Demo reply for prompts containing "긴 답": long Korean prose, English, and a code block. */
export const LONG_REPLY = `원인을 찾았습니다. 안경 화면은 576px 폭인데, 플러그인이 글자 수(64칸)로 줄을 나눴습니다. 실제 펌웨어 글꼴은 영문 소문자가 약 11px, 한글이 18px 이라서 한 줄이 화면보다 길어지고, 펌웨어가 다시 줄을 바꾸면서 아래쪽 줄이 잘렸습니다.

The fix measures every line with @evenrealities/pretext (the firmware font metrics) and wraps at the real pixel width, so nothing is clipped.

\`\`\`ts
export function wrap(text: string, maxPx = TEXT_W): string[] {
  for (const para of text.split('\\n')) {
    if (getTextWidth(line + word) <= maxPx) line += word
  }
}
\`\`\`

긴 답장은 여러 페이지로 나뉘고, 위/아래로 넘기면 다음 페이지가 보입니다. 오른쪽 위에 2/5 처럼 페이지 번호가 표시됩니다. 확인 질문의 선택지는 항상 화면 아래에 고정됩니다.`

export class FakeAdapter implements Adapter {
  readonly name = 'fake'
  private turns = new Map<string, FakeTurn>()
  private opts: Required<FakeOptions>

  constructor(opts: FakeOptions = {}) {
    this.opts = {
      stepMs: opts.stepMs ?? 400,
      askCommand: opts.askCommand ?? 'git push origin feat/login',
      facts: opts.facts ?? DEFAULT_FACTS,
      workers: opts.workers ?? true,
      botName: opts.botName ?? 'Glass',
    }
  }

  start(turnId: string, text: string, emit: Emit): TurnHandle {
    const turn: FakeTurn = { approvals: new Map(), stopped: false }
    this.turns.set(turnId, turn)
    const finished = this.script(turnId, text, emit, turn).finally(() => this.turns.delete(turnId))
    return { finished }
  }

  private async script(turnId: string, text: string, emit: Emit, turn: FakeTurn): Promise<void> {
    const started = this.noteNewSession(text)
    const about = /^세션 (지시|문의) \((.+), (\S+)\):/.exec(text)
    if (started !== null || about) {
      // Glass starting a worker / passing an instruction on: a short reply, like the real one.
      await new Promise((r) => setTimeout(r, this.opts.stepMs))
      emit({ type: 'tool', name: 'orca', detail: started !== null ? 'orchestration worker-start' : about![1] === '문의' ? 'orchestration worker-read' : 'orchestration send', phase: 'end' })
      await new Promise((r) => setTimeout(r, this.opts.stepMs))
      const w = about && (this.workers ?? []).find((x) => x.dispatchId === about[3])
      const reply = started !== null
        ? `새 세션 "${started}" 을 시작했습니다 (${this.workers?.[0]?.dispatchId}). 끝나면 알려드릴게요.`
        : about![1] === '문의'
          ? `${about![2]} 세션(${about![3]})은 ${w?.state === 'done' ? '끝났습니다' : '아직 작업 중입니다'}. 마지막 보고: ${(w?.summary ?? '없음')}. 더 볼 것이 있으면 세션 보기에서 확인하세요.`
          : '그 세션에 전달했습니다. 결과가 오면 알려드릴게요.'
      return void emit({ type: 'done', status: turn.stopped ? 'cancelled' : 'completed', text: reply })
    }
    if (/^새 봇 .+ 시작:/.test(text)) {
      // A new bot's first message: it introduces itself.
      await new Promise((r) => setTimeout(r, this.opts.stepMs))
      const purpose = text.replace(/^새 봇 .+ 시작:\s*/, '')
      return void emit({ type: 'done', status: 'completed', text: `${this.opts.botName} 입니다. 할 일: ${purpose}. 길게 눌러 말을 걸면 바로 시작할게요.` })
    }
    if (text.includes('긴 답')) return this.longScript(turnId, emit, turn)
    if (text.includes('결제')) return this.paymentScript(turnId, emit, turn)
    if (text.includes('실패')) return this.failScript(emit, turn)
    const sleep = (ms = this.opts.stepMs) =>
      new Promise<void>((r) => {
        const t = setTimeout(r, ms)
        turn.wake = () => (clearTimeout(t), r())
      })
    const cancelled = () => {
      emit({ type: 'done', status: 'cancelled', text: '중단됨: 사용자가 멈췄습니다.' })
      return true
    }
    const steps: Array<() => void> = [
      () => emit({ type: 'delta', text: `"${text}" 작업 시작. ` }),
      () => emit({ type: 'tool', name: 'read_file', detail: 'src/auth/login.ts', phase: 'start' }),
      () => emit({ type: 'delta', text: 'login.ts 에서 null 체크 버그를 찾았습니다. ' }),
      () => emit({ type: 'tool', name: 'patch', detail: 'src/auth/login.ts', phase: 'end' }),
      () => emit({ type: 'approval_request', id: `${turnId}-a1`, summary: 'git status --short', choices: ['once', 'deny'], command: 'git status --short' }),
      () => emit({ type: 'tool', name: 'terminal', detail: 'npm test: 42 passed, 0 failed', phase: 'end' }),
      () => emit({ type: 'delta', text: '테스트 통과. ' }),
    ]
    for (const step of steps) {
      await sleep()
      if (turn.stopped) return void cancelled()
      step()
    }
    // A command the policy will not auto-approve: wait for the owner.
    const id = `${turnId}-a2`
    const answer = new Promise<{ choice: ApprovalChoice; option?: string }>((resolve) => turn.approvals.set(id, resolve))
    emit({
      type: 'approval_request', id, summary: `실행할까요? ${this.opts.askCommand}`,
      choices: ['once', 'session', 'always', 'deny'], command: this.opts.askCommand,
    })
    const waitAnswer = (p: Promise<{ choice: ApprovalChoice; option?: string }>) =>
      Promise.race([p, new Promise<null>((r) => (turn.wake = () => r(null)))])
    const pushed = await waitAnswer(answer)
    if (pushed === null || turn.stopped) return void cancelled()
    await sleep()
    if (pushed.choice === 'deny') {
      emit({ type: 'delta', text: 'push 는 건너뛰었습니다.' })
    } else {
      emit({ type: 'tool', name: 'terminal', detail: this.opts.askCommand, phase: 'end' })
      emit({ type: 'delta', text: 'feat/login 브랜치를 push 했습니다.' })
    }
    // The bot's own question, as parsed from a "확인 필요:" block (see confirm.ts).
    await sleep()
    const qid = `${turnId}-c1`
    const asked = new Promise<{ choice: ApprovalChoice; option?: string }>((resolve) => turn.approvals.set(qid, resolve))
    emit({
      type: 'approval_request', id: qid, summary: 'PR 을 만들까요?',
      choices: ['once', 'deny'], options: ['PR 만들기', '초안 PR', '나중에'],
    })
    const pr = await waitAnswer(asked)
    if (pr === null || turn.stopped) return void cancelled()
    await sleep()
    const prLine = pr.option === '나중에' || pr.choice === 'deny' ? 'PR 은 나중에 만들기로 했습니다.' : `${pr.option ?? 'PR 만들기'}: #42 를 열었습니다.`
    emit({ type: 'delta', text: prLine })
    await sleep()
    emit({
      type: 'done', status: 'completed', facts: this.opts.facts,
      text: (pushed.choice === 'deny'
        ? '로그인 null 체크를 고치고 테스트를 통과했습니다. push 는 거부되어 하지 않았습니다. '
        : '로그인 null 체크를 고치고 테스트 통과 후 push 했습니다. ') + prLine,
    })
  }

  /** The owner's mockup story: a question, progress steps, then a dangerous push approval. */
  private async paymentScript(turnId: string, emit: Emit, turn: FakeTurn): Promise<void> {
    const sleep = (ms = this.opts.stepMs) => new Promise<void>((r) => {
      const t = setTimeout(r, ms)
      turn.wake = () => (clearTimeout(t), r())
    })
    const ask = async (id: string, summary: string, options: string[]) => {
      const p = new Promise<{ choice: ApprovalChoice; option?: string }>((resolve) => turn.approvals.set(id, resolve))
      emit({ type: 'approval_request', id, summary, choices: ['once', 'deny'], options })
      return Promise.race([p, new Promise<null>((r) => (turn.wake = () => r(null)))])
    }
    const cancelled = () => emit({ type: 'done', status: 'cancelled', text: '중단됨' })
    await sleep()
    emit({ type: 'tool', name: 'read_file', detail: 'src/payment.rs', phase: 'start' })
    await sleep()
    emit({ type: 'delta', text: '결제 실패 시 재시도 로직을 넣었습니다. 네트워크 오류만 재시도하고, 카드 거절은 바로 실패로 처리합니다.\n' })
    const retry = await ask(`${turnId}-q1`, '재시도는 몇 번으로 할까요?', ['3번', '5번', '재시도 없음'])
    if (!retry || turn.stopped) return cancelled()
    const steps = ['재시도 정책 추가', '오류 분류', '테스트 작성 중', '테스트 실행', '테스트 통과']
    emit({ type: 'delta', text: 'payment.rs를 고치고 있어요.\n' })
    for (let i = 0; i < steps.length; i++) {
      await sleep(i === 2 ? this.opts.stepMs * 6 : this.opts.stepMs)
      if (turn.stopped) return cancelled()
      emit({ type: 'tool', name: 'edit', detail: 'src/payment.rs', phase: 'end' })
      emit({ type: 'delta', text: `[${i + 1}/${steps.length}] ${steps[i]}\n` })
    }
    await sleep()
    emit({ type: 'delta', text: '테스트 12개가 통과했어요.\n' })
    const push = await ask(`${turnId}-q2`, 'main 브랜치에 push할까요? 파일 2개, 64줄이 바뀝니다.', ['push', '나중에'])
    if (!push || turn.stopped) return cancelled()
    await sleep()
    const pushed = push.option === 'push'
    emit({
      type: 'done', status: 'completed', facts: { changedFiles: ['src/payment.rs', 'tests/payment.rs'], tests: { passed: 12, failed: 0 } },
      text: `결제 실패 재시도를 넣었습니다 (재시도: ${retry.option}). 네트워크 오류만 재시도하고 카드 거절은 바로 실패로 처리합니다. 테스트 12개 통과. ${pushed ? 'main 에 push 했습니다.' : 'push 는 나중에 하기로 했습니다.'}`,
    })
  }

  /** A task that breaks halfway: two progress steps, then a failed `done`. */
  private async failScript(emit: Emit, turn: FakeTurn): Promise<void> {
    const sleep = (ms = this.opts.stepMs) => new Promise<void>((r) => {
      const t = setTimeout(r, ms)
      turn.wake = () => (clearTimeout(t), r())
    })
    const steps = ['빌드 설정 확인', '의존성 설치', '빌드']
    for (let i = 0; i < 2; i++) {
      await sleep()
      if (turn.stopped) return void emit({ type: 'done', status: 'cancelled', text: '중단됨' })
      emit({ type: 'tool', name: 'terminal', detail: i ? 'npm ci' : 'cat vite.config.ts', phase: 'end' })
      emit({ type: 'delta', text: `[${i + 1}/${steps.length}] ${steps[i]}\n` })
    }
    await sleep()
    emit({ type: 'error', message: 'npm ci: ERESOLVE could not resolve dependency tree' })
    emit({
      type: 'done', status: 'failed', facts: { changedFiles: ['package.json'] },
      text: '의존성 설치에서 막혔어요. vite 8 과 플러그인 버전이 맞지 않아요 (ERESOLVE). package.json 은 고치기 전 상태 그대로예요.',
    })
  }

  /** A long mixed Korean / English / code reply, streamed in chunks, then a confirm question. */
  private async longScript(turnId: string, emit: Emit, turn: FakeTurn): Promise<void> {
    const sleep = (ms = this.opts.stepMs) => new Promise<void>((r) => {
      const t = setTimeout(r, ms)
      turn.wake = () => (clearTimeout(t), r())
    })
    const chunks = LONG_REPLY.match(/[\s\S]{1,120}/g) ?? []
    for (const c of chunks) {
      await sleep(this.opts.stepMs / 2)
      if (turn.stopped) return void emit({ type: 'done', status: 'cancelled', text: '중단됨' })
      emit({ type: 'delta', text: c })
    }
    const qid = `${turnId}-c1`
    const asked = new Promise<{ choice: ApprovalChoice; option?: string }>((resolve) => turn.approvals.set(qid, resolve))
    emit({ type: 'approval_request', id: qid, summary: '이 변경을 main 에 커밋할까요?', choices: ['once', 'deny'], options: ['커밋', '테스트 먼저', '취소'] })
    const pr = await Promise.race([asked, new Promise<null>((r) => (turn.wake = () => r(null)))])
    await sleep()
    const tail = pr === null ? '' : `\n\n${pr.option ?? '커밋'}: 선택하셨습니다.`
    emit({ type: 'done', status: 'completed', facts: { changedFiles: ['src/view.ts', 'src/glasses.ts'], tests: { passed: 12, failed: 0 } }, text: LONG_REPLY + tail })
  }

  /**
   * Demo workers next to the Glass conversation, like the ones Glass starts with worker-start: one
   * running, one finished just now, two finished long ago ("지난 세션"). A turn that says
   * "새 세션으로 시작: <일>" adds a running worker; stopSession turns one off.
   */
  private workers: SessionInfo[] | null = null
  private demoWorkers(): SessionInfo[] {
    if (this.workers) return this.workers
    const t = Date.now()
    return (this.workers = [
      { id: 'fake-w1', dispatchId: 'ctx_fake1', canStop: true, agent: 'claude', settings: 'chat', name: '입력 검증', state: 'working', summary: '입력 검증 테스트 실행 중', text: '입력 검증 테스트를 돌리고 있어요.\n[2/4] 경계값 테스트 작성 중', updatedAt: t - 60_000 },
      { id: 'fake-w2', dispatchId: 'ctx_fake2', canStop: true, agent: 'claude', settings: 'terminal', name: 'README 정리', state: 'done', summary: 'README 3개 파일 수정', text: 'README 3개 파일을 고쳤어요. 설치, 사용법, 문제 해결 절을 다시 썼습니다.', updatedAt: t - 600_000 },
      { id: 'fake-w3', dispatchId: 'ctx_fake3', canStop: false, agent: 'codex', name: '로그 정리', state: 'done', summary: '오래된 로그 12개 지움', text: '오래된 로그 12개를 지웠어요.', updatedAt: t - 8 * 3600_000 },
      { id: 'fake-w4', dispatchId: 'ctx_fake4', canStop: false, name: '의존성 점검', state: 'done', summary: '업데이트 3개 제안', text: 'vite, typescript, pretext 업데이트를 제안했어요.', updatedAt: t - 26 * 3600_000 },
    ])
  }

  async sessions(): Promise<SessionInfo[]> {
    if (!this.opts.workers) return this.workers ?? []
    return this.demoWorkers().map((s) => ({ ...s }))
  }

  /** "새 세션으로 시작: <일>": Glass starts a worker (the demo adds its card). */
  private noteNewSession(text: string): string | null {
    const m = /^새 세션으로 시작:\s*(.+)$/s.exec(text.trim())
    if (!m) return null
    const what = m[1].trim()
    const name = what.replace(/\s+/g, ' ').slice(0, 16)
    const list = this.opts.workers ? this.demoWorkers() : (this.workers ??= [])
    const n = list.length + 1
    list.unshift({ id: `fake-w${n}`, dispatchId: `ctx_fake${n}`, canStop: true, name, state: 'working', summary: '시작했어요', text: `${what}\n\n시작했어요.`, updatedAt: Date.now() })
    return name
  }

  async stopSession(id: string): Promise<{ action: 'stopped' | 'released' }> {
    const s = (this.workers ?? []).find((x) => x.id === id || x.dispatchId === id)
    if (!s) throw new Error(`no session ${id}`)
    const action = s.state === 'done' ? 'released' : 'stopped'
    Object.assign(s, { state: 'done', canStop: false, summary: '꺼짐 (소유자가 멈춤)', updatedAt: Date.now() })
    return { action }
  }

  /** "직접 지시": the demo worker takes the words and works again. */
  async direct(id: string, text: string): Promise<{ via: 'chat' | 'terminal' | 'glass' }> {
    const s = (this.workers ?? []).find((x) => x.id === id || x.dispatchId === id)
    if (!s) throw new Error(`no session ${id}`)
    Object.assign(s, { state: 'working', canStop: true, summary: `지시 받음: ${text}`.slice(0, 60), text: `${s.text ?? ''}\n\n소유자 지시: ${text}\n작업을 이어서 하고 있어요.`.trim(), updatedAt: Date.now() })
    return { via: 'terminal' }
  }

  private settings = { model: 'opus', effort: 'medium' }
  async agentSettings(): Promise<AgentSettings> {
    const efforts = this.settings.model === 'haiku' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']
    // Like Orca's chat options: aliases, labelled with their version.
    return {
      ...this.settings,
      effort: efforts.length ? this.settings.effort : null,
      models: ['fable', 'opus', 'sonnet', 'haiku'].map((id) => ({ id, label: modelLabel(id) })),
      modelLabel: modelLabel(this.settings.model),
      efforts,
      how: '가짜 어댑터',
    }
  }
  async setAgentSettings(change: { model?: string; effort?: string }): Promise<AgentSettings> {
    if (change.model) this.settings.model = change.model
    if (change.effort) this.settings.effort = change.effort
    return this.agentSettings()
  }

  /** 0.8.5: each demo session's own model (chat: any time; terminal: only while idle). */
  private sessionModels = new Map<string, { model: string; effort: string }>()
  async sessionSettings(id: string): Promise<AgentSettings> {
    const s = (this.workers ?? []).find((x) => x.id === id || x.dispatchId === id)
    if (!s?.settings) throw new Error(`no settings for ${id}`)
    const cur = this.sessionModels.get(s.id) ?? { model: s.settings === 'chat' ? 'opus' : 'claude-sonnet-5-5', effort: 'medium' }
    const ids = s.settings === 'chat' ? ['fable', 'opus', 'sonnet', 'haiku'] : ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
    const efforts = /haiku/.test(cur.model) ? [] : ['low', 'medium', 'high', 'xhigh', 'max']
    return {
      model: cur.model,
      effort: efforts.length ? cur.effort : null,
      models: ids.map((x) => ({ id: x, label: modelLabel(x) })),
      modelLabel: modelLabel(cur.model),
      efforts,
      how: s.settings === 'chat' ? 'Orca 채팅 설정 (가짜)' : 'Claude Code 터미널에 /model (가짜)',
      ...(s.settings === 'terminal' && s.state !== 'done' ? { busy: '일하는 중이거나 답을 기다리는 중이라 지금은 바꿀 수 없어요. 멈춘 뒤에 바꿔요' } : {}),
    }
  }
  async setSessionSettings(id: string, change: { model?: string; effort?: string }): Promise<AgentSettings> {
    const st = await this.sessionSettings(id)
    if (st.busy) throw new HttpError(409, st.busy)
    const s = (this.workers ?? []).find((x) => x.id === id || x.dispatchId === id)!
    this.sessionModels.set(s.id, { model: change.model ?? st.model!, effort: change.effort ?? st.effort ?? 'medium' })
    return this.sessionSettings(id)
  }

  async steer(_turnId: string, _text: string): Promise<void> {}

  async approve(turnId: string, approvalId: string, choice: ApprovalChoice, option?: string): Promise<void> {
    // a1 is answered by the bridge policy (git status only reads); it needs no wake-up here.
    this.turns.get(turnId)?.approvals.get(approvalId)?.({ choice, option })
  }

  async stop(turnId: string): Promise<void> {
    const turn = this.turns.get(turnId)
    if (!turn) return
    turn.stopped = true
    turn.wake?.()
  }
}
