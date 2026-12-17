// End to end over real HTTP with the fake adapter: turn -> events -> approval -> done -> summary.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FakeAdapter } from '../src/adapters/fake.ts'
import { TOKEN, startBridge } from './helpers.ts'
import { SCREEN_COLS, SCREEN_LINES, displayWidth } from '../src/summary.ts'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('turn streams, policy auto-approves allowlisted, owner approves dangerous, summary fits screen', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 2 }))
  try {
    const { status, json } = await b.api('POST', '/turn', { text: '로그인 버그 고쳐줘' })
    assert.equal(status, 202)
    const turnId = json.turnId as string

    const evs = await b.events(turnId, async (ev: any) => {
      if (ev.type === 'approval_request') {
        const st = await b.api('GET', '/state')
        assert.equal(st.json.pendingApprovals[0].id, ev.id, '/state exposes the pending approval for reconnects')
        const body = ev.options ? { id: ev.id, option: ev.options[1] } : { id: ev.id, choice: 'once' }
        const r = await b.api('POST', '/approve', body)
        assert.equal(r.status, 200)
      }
    })
    const types = evs.map((e) => e.type)
    assert.ok(types.includes('delta') && types.includes('tool'))
    // Seq numbers are gapless so clients can resume with ?since=.
    assert.deepEqual(evs.map((e) => e.seq), evs.map((_, i) => i + 1))

    const asked = evs.filter((e) => e.type === 'approval_request') as any[]
    assert.equal(asked.length, 2, 'the non-allowlisted command and the bot question reach the glasses; git status does not')
    assert.match(asked[0].command, /git push/)
    assert.deepEqual(asked[1].options, ['PR 만들기', '초안 PR', '나중에'])
    const resolved = evs.filter((e) => e.type === 'approval_resolved').map((e: any) => [e.by, e.option ?? e.choice])
    assert.deepEqual(resolved, [['policy', 'once'], ['user', 'once'], ['user', '초안 PR']])
    const done = evs.at(-1) as any
    assert.equal(done.type, 'done')
    assert.equal(done.status, 'completed')
    assert.match(done.text, /초안 PR/, 'the chosen option label reaches the backend')

    const sum = (await b.api('GET', '/summary')).json
    assert.equal(sum.turnId, turnId)
    assert.equal(sum.status, 'completed')
    assert.ok(sum.changedFiles.length >= 1)
    assert.deepEqual(sum.tests, { passed: 42, failed: 0 })
    assert.ok(sum.diff.length >= 3 && sum.diff.length <= 5)
    assert.ok(sum.lines.length <= SCREEN_LINES, 'summary fits the 288px-high screen')
    for (const line of sum.lines) assert.ok(displayWidth(line) <= SCREEN_COLS, `line too wide: ${line}`)

    // Replay: a late subscriber gets the whole log, and ?since skips what it already has.
    const replay = await b.events(turnId, undefined, `&since=${evs.length - 2}`)
    assert.deepEqual(replay.map((e) => e.seq), [evs.length - 1, evs.length])
  } finally {
    await b.close()
  }
})

test('deny is passed to the backend and the turn still finishes', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'push it' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: 'deny' })
    })
    const done = evs.at(-1) as any
    assert.equal(done.status, 'completed')
    assert.match(done.text, /거부/)
  } finally {
    await b.close()
  }
})

test('words never allow a permission request: denied, and passed on as an instruction', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'push it' })).json.turnId
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type !== 'approval_request') return
      if (ev.options) return void (await b.api('POST', '/approve', { id: ev.id, text: '초안으로 해 줘' })) // a question still takes words
      const r = await b.api('POST', '/approve', { id: ev.id, text: 'yes, but fix the login bug first' })
      assert.equal(r.status, 200)
      assert.deepEqual(r.json, { ok: true, turnId, denied: true, sent: true })
    }) as any[]
    const mine = evs.filter((e) => e.type === 'approval_resolved' && e.by === 'user')
    assert.deepEqual(mine.map((e) => [e.choice, e.option]), [['deny', undefined], ['once', '초안으로 해 줘']])
    assert.ok(evs.some((e) => e.type === 'tool' && e.detail === 'yes, but fix the login bug first'), 'the words reach the bot')
    assert.ok(!evs.some((e) => e.type === 'delta' && /push 했습니다/.test(e.text)), 'nothing was pushed')
  } finally {
    await b.close()
  }
})

test('stop cancels a turn waiting on approval; a new turn can then start', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'long job' })).json.turnId
    assert.equal((await b.api('POST', '/turn', { text: 'second' })).status, 409, 'one turn at a time')
    const evs = await b.events(turnId, async (ev) => {
      if (ev.type === 'approval_request') assert.equal((await b.api('POST', '/stop')).json.turnId, turnId)
    })
    assert.equal((evs.at(-1) as any).status, 'cancelled')
    assert.equal((await b.api('POST', '/turn', { text: 'next' })).status, 202)
  } finally {
    await b.close()
  }
})

test('unanswered approval is denied after the timeout', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), { approvalTimeoutMs: 30 })
  try {
    const turnId = (await b.api('POST', '/turn', { text: 'x' })).json.turnId
    const evs = await b.events(turnId)
    const res = evs.find((e) => e.type === 'approval_resolved' && (e as any).by === 'timeout') as any
    assert.equal(res?.choice, 'deny')
  } finally {
    await b.close()
  }
})

test('every route but /healthz needs the bearer token; never one in the URL', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    assert.equal((await b.api('GET', '/healthz', undefined, null)).status, 200)
    for (const [m, p] of [['POST', '/turn'], ['GET', '/summary'], ['POST', '/stop'], ['GET', '/state']]) {
      assert.equal((await b.api(m, p, { text: 'x' }, null)).status, 401, `${m} ${p} without token`)
      assert.equal((await b.api(m, p, { text: 'x' }, 'wrong')).status, 401, `${m} ${p} wrong token`)
    }
    const turnId = (await b.api('POST', '/turn', { text: 'x' })).json.turnId
    await b.api('POST', '/stop')
    const q = await fetch(`${b.base}/events?turn=${turnId}&access_token=${TOKEN}`)
    assert.equal(q.status, 401, 'a token in the URL is not accepted (0.7.1)')
    await q.body?.cancel()
    const evs = await b.events(turnId)
    assert.equal(evs.at(-1)?.type, 'done')
    const h = await b.api('GET', '/healthz', undefined, null)
    assert.deepEqual(h.json, { ok: true }, 'health says nothing else')
    assert.equal((await b.api('POST', '/approve', { id: 'nope', choice: 'maybe' })).status, 400)
    assert.equal((await b.api('POST', '/approve', { id: 'nope', choice: 'once' })).status, 404)
  } finally {
    await b.close()
  }
})

test('static plugin is served without a token, API routes still need one, no path escape', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'g2-static-'))
  writeFileSync(join(dir, 'index.html'), '<html>plugin</html>')
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), {}, dir)
  try {
    const page = await fetch(b.base + '/')
    assert.equal(page.status, 200)
    assert.match(await page.text(), /plugin/)
    const chat = await fetch(b.base + '/chat')
    assert.equal(chat.status, 200)
    const lock = await chat.text()
    assert.match(lock, /이 기기는 연결되지 않았어요/, '/chat without a token: the lock screen')
    for (const leak of [/\/approve/, /\/sessions/, /\/bots/, /(?<!Orca )Glass/, /봇/, /agent-settings/, /\/devices/]) assert.doesNotMatch(lock, leak, `lock screen has no chat UI: ${leak}`)
    assert.equal((await fetch(b.base + '/chat/app')).status, 401, 'the chat itself needs a token')
    const app = await fetch(b.base + '/chat/app', { headers: { authorization: `Bearer ${TOKEN}` } })
    assert.equal(app.status, 200)
    const html = await app.text()
    assert.match(html, /\/approve/, 'the web chat is served and talks to the same API')
    assert.match(html, /\/sessions\/close/, 'it has the session list with close')
    assert.match(html, /\/sessions\/close-past/, 'and close all past')
    assert.match(html, /\/sessions\/direct/, 'and the direct instruction')
    assert.match(html, /\/agent-settings/, 'and the model picker')
    assert.match(html, /\/sessions\/new/, 'and new session')
    assert.doesNotMatch(html, /보기 버튼 시험/, 'no test button in the owner UI')
    assert.equal((await b.api('GET', '/summary', undefined, null)).status, 401, 'API path is never shadowed by static')
    const escape = await fetch(b.base + '/..%2f..%2f..%2fetc%2fpasswd')
    assert.notEqual(escape.status, 200)
  } finally {
    await b.close()
  }
})

test('one-off downloads: /dl/<path> needs no token, is an attachment, 404s otherwise', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'g2-dl-'))
  mkdirSync(join(dir, 'abc123'))
  writeFileSync(join(dir, 'abc123', 'app.ehpk'), 'PK')
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), {}, undefined, dir)
  try {
    const ok = await fetch(b.base + '/dl/abc123/app.ehpk')
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get('content-disposition') ?? '', /attachment; filename="app.ehpk"/)
    assert.equal(ok.headers.get('cache-control'), 'no-store')
    assert.equal(await ok.text(), 'PK')
    assert.equal((await fetch(b.base + '/dl/')).status, 404, 'no listing')
    assert.equal((await fetch(b.base + '/dl/nope/app.ehpk')).status, 404)
    assert.notEqual((await fetch(b.base + '/dl/..%2f..%2fetc%2fpasswd')).status, 200)
  } finally {
    await b.close()
  }
})

test('pairing: a code from a paired device gives a NEW device its own token once; wrong codes lock the IP', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  const claim = (code: unknown, ip = '203.0.113.7') => fetch(b.base + '/pair/claim', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0 (iPhone) Safari/605.1' }, body: JSON.stringify({ code }),
  })
  try {
    assert.equal((await b.api('POST', '/pair', {}, null)).status, 401, 'issuing a code needs a token')
    const { json } = await b.api('POST', '/pair', {})
    assert.match(json.code, /^\d{6}$/)
    assert.equal((await claim('000000' === json.code ? '111111' : '000000')).status, 403)
    const ok = await claim(json.code)
    assert.equal(ok.status, 200)
    const dev = await ok.json()
    assert.notEqual(dev.token, TOKEN, 'its own token, not the master')
    assert.equal(dev.name, 'iPhone · Safari')
    assert.equal((await b.api('GET', '/state', undefined, dev.token)).status, 200, 'the new token works')
    assert.equal((await claim(json.code)).status, 403, 'single use')
    // The new device can make a code for the next one.
    assert.equal((await b.api('POST', '/pair', {}, dev.token)).status, 200)
    for (let i = 0; i < 3; i++) await claim('123456')
    const next = (await b.api('POST', '/pair', {})).json.code
    assert.equal((await claim(next)).status, 429, 'this IP is locked after 5 wrong codes, even with the right one')
    assert.equal((await claim(next, '198.51.100.9')).status, 200, 'another IP is not')
  } finally {
    await b.close()
  }
})

test('devices: list, upgrade off the shared token, 연결 끊기 locks that device out at once (open streams too)', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 400 }))
  const outside = { 'x-forwarded-for': '203.0.113.20' }
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await fetch(b.base + path, { method, headers: { authorization: `Bearer ${token}`, ...outside, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, json: (await res.json().catch(() => ({}))) as any }
  }
  try {
    // A pre-0.7.1 device from outside holds the master token: it is "기존 기기", and trades it in.
    const bots = await call('GET', '/bots', TOKEN)
    assert.equal(bots.json.device.legacy, true)
    const up = await call('POST', '/devices/upgrade', TOKEN, { name: '내 폰' })
    assert.equal(up.status, 200)
    assert.match(up.json.token, /^g2d_/)
    assert.equal((await call('POST', '/devices/upgrade', up.json.token, {})).status, 409, 'only from the shared token')
    let list = (await call('GET', '/devices', up.json.token)).json
    assert.deepEqual(list.devices.map((d: any) => [d.name, d.legacy, d.self]), [['기존 기기 (공용 토큰)', true, false], ['내 폰', false, true]])
    assert.ok(list.devices.every((d: any) => !('hash' in d) && !('token' in d)), 'no secrets in the list')
    // Cut the new phone off while it follows a turn: the stream ends and its token is dead.
    const turnId = (await call('POST', '/turn', up.json.token, { text: 'x' })).json.turnId
    const stream = await fetch(`${b.base}/events?turn=${turnId}`, { headers: { authorization: `Bearer ${up.json.token}` } })
    const ended = stream.text()
    assert.equal((await call('POST', '/devices/revoke', TOKEN, { id: up.json.id })).status, 200)
    await ended
    assert.equal((await call('GET', '/state', up.json.token)).status, 401)
    // Cutting off "기존 기기" stops the master token from outside; the server itself keeps it.
    assert.equal((await call('POST', '/devices/revoke', TOKEN, { id: 'legacy' })).status, 200)
    assert.equal((await call('GET', '/state', TOKEN)).status, 401, 'master from outside: no')
    assert.equal((await b.api('GET', '/state')).status, 200, 'master on the socket (no X-Forwarded-For): yes')
    list = (await b.api('GET', '/devices')).json
    assert.equal(list.self, 'server')
    assert.equal(list.devices.length, 0)
  } finally {
    await b.close()
  }
})

test('wrong tokens: 10 from one IP lock it out (429) for a while; a valid token still works there', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  const hit = (token: string, ip: string) => fetch(b.base + '/state', { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': `10.9.9.9, ${ip}` } })
  try {
    for (let i = 0; i < 10; i++) assert.equal((await hit('guess' + i, '203.0.113.5')).status, 401)
    assert.equal((await hit('guess-x', '203.0.113.5')).status, 429)
    assert.equal((await hit('guess-x', '203.0.113.6')).status, 401, 'per IP (the rightmost X-Forwarded-For, from Caddy)')
    assert.equal((await hit(TOKEN, '203.0.113.5')).status, 200, 'the owner on that IP is not locked out')
    assert.equal((await fetch(b.base + '/state', { headers: { 'x-forwarded-for': '203.0.113.8' } })).status, 401, 'no token is not a guess')
  } finally {
    await b.close()
  }
})

test('sessions: Glass plus the backend workers, needs-answer first; steer; spoken answers', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 5 }))
  try {
    let { json } = await b.api('GET', '/sessions')
    assert.equal(json.sessions.length, 5)
    assert.deepEqual(json.sessions.map((s: any) => s.state), ['working', 'done', 'done', 'done', 'done'], 'idle Glass is done')
    assert.deepEqual(json.sessions.filter((s: any) => s.old).map((s: any) => s.name), ['로그 정리', '의존성 점검'], 'finished hours ago: 지난 세션')
    assert.equal(json.sessions[1].main, true, 'Glass first among equal states')
    assert.equal(json.voice, false)
    const started = await b.api('POST', '/steer', { text: '결제 실패 처리 고쳐줘' })
    assert.equal(started.status, 202)
    assert.equal(started.json.steered, false, 'no turn running: steer starts one')
    for (let i = 0; i < 100; i++) {
      json = (await b.api('GET', '/sessions')).json
      if (json.sessions[0].state === 'answer') break
      await new Promise((r) => setTimeout(r, 20))
    }
    assert.equal(json.sessions[0].main, true)
    assert.equal(json.sessions[0].summary, '재시도는 몇 번으로 할까요?')
    const steer = await b.api('POST', '/steer', { text: '로그도 남겨 줘' })
    assert.equal(steer.json.steered, true, 'a running turn is steered')
    const st = (await b.api('GET', '/state')).json
    const id = st.pendingApprovals[0].id
    const spoken = await b.api('POST', '/approve', { id, text: '세 번으로 하고 테스트도 돌려 줘' })
    assert.equal(spoken.status, 200, 'free words answer a confirm question')
    const ev = await fetch(`${b.base}/events?turn=${started.json.turnId}`, { headers: { authorization: `Bearer ${TOKEN}` } })
    const reader = ev.body!.getReader()
    let text = ''
    while (!/approval_resolved/.test(text)) text += new TextDecoder().decode((await reader.read()).value)
    await reader.cancel()
    assert.match(text, /"option":"세 번으로 하고 테스트도 돌려 줘"/)
    assert.match(text, /지시 전달/)
  } finally {
    await b.api('POST', '/stop', {})
    await b.close()
  }
})

test('voice: PCM in, live and final transcript out; 503 without an engine', async () => {
  const { VoiceManager } = await import('../src/voice.ts')
  const calls: Array<{ bytes: number; final: boolean }> = []
  const engine = { transcribe: async (pcm: Buffer, final: boolean) => (calls.push({ bytes: pcm.length, final }), final ? '최종 문장' : `부분 ${pcm.length}`) }
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), {}, undefined, undefined, new VoiceManager(engine))
  const none = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    assert.equal((await none.api('POST', '/voice', {})).status, 503)
    const { json } = await b.api('POST', '/voice', {})
    const post = (pcm: Buffer) => fetch(`${b.base}/voice/${json.id}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: new Uint8Array(pcm) }).then((r) => r.json())
    await post(Buffer.alloc(32000 * 1.5))
    await new Promise((r) => setTimeout(r, 10))
    const live = await post(Buffer.alloc(0))
    assert.match(live.text, /^부분 48000$/)
    const end = await b.api('POST', `/voice/${json.id}/end`, {})
    assert.equal(end.json.text, '최종 문장')
    assert.deepEqual(calls.map((c) => c.final), [false, true])
    assert.equal((await b.api('POST', `/voice/${json.id}/end`, {})).status, 404, 'a clip ends once')
    const noAuth = await fetch(`${b.base}/voice/${json.id}`, { method: 'POST', body: new Uint8Array(10) })
    assert.equal(noAuth.status, 401)
  } finally {
    await b.close()
    await none.close()
  }
})

test('voice: an empty result (silence, made-up YouTube lines) ends as empty text', async () => {
  const { VoiceManager } = await import('../src/voice.ts')
  const engine = { transcribe: async () => ({ text: '', seconds: 3, dbfs: -62, dropped: 'hallucination 다음 영상에서 만나요!' }) }
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), {}, undefined, undefined, new VoiceManager(engine))
  try {
    const { json } = await b.api('POST', '/voice', {})
    await fetch(`${b.base}/voice/${json.id}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: new Uint8Array(32000 * 2) })
    const end = await b.api('POST', `/voice/${json.id}/end`, {})
    assert.deepEqual(end.json, { text: '', seconds: 2 })
  } finally {
    await b.close()
  }
})

test('button test: a fake question on its own card, answered in the bridge only; refused while Glass works', async () => {
  const fake = new FakeAdapter({ stepMs: 2 })
  const started: string[] = []
  const start = fake.start.bind(fake)
  fake.start = (id, text, emit) => (started.push(text), start(id, text, emit))
  const b = await startBridge(fake)
  try {
    const r = await b.api('POST', '/test-question', {})
    assert.equal(r.status, 202)
    const st = (await b.api('GET', '/state')).json
    const ask = st.pendingApprovals[0]
    assert.deepEqual([ask.options, ask.recommended], [['잘 보여요', '일부만 보여요', '안 보여요'], 0])
    const rows = (await b.api('GET', '/sessions')).json.sessions
    assert.deepEqual([rows[0].id, rows[0].state, rows[0].test], ['test', 'answer', true], 'its own card, at the top')
    assert.equal(rows.find((s: any) => s.main).state, 'done', 'the Glass row is not touched')
    assert.equal(ask.test, true)
    // A second test replaces the first one.
    const r2 = await b.api('POST', '/test-question', {})
    const ask2 = (await b.api('GET', '/state')).json.pendingApprovals[0]
    const ans = (await b.api('POST', '/approve', { id: ask2.id, option: '안 보여요' })).json
    assert.equal(ans.turnId, r2.json.turnId, 'no new turn: nothing goes to Glass')
    const evs = await b.events(r2.json.turnId)
    assert.match((evs.at(-1) as any).text, /시험 응답: 안 보여요/)
    assert.ok(!(await b.api('GET', '/sessions')).json.sessions.some((s: any) => s.test), 'the card goes away once answered')
    assert.deepEqual(started, [], 'the backend never saw the test')
    // While a real turn runs, the test is refused.
    const t = (await b.api('POST', '/turn', { text: '로그인 버그 고쳐줘' })).json.turnId
    assert.equal((await b.api('POST', '/test-question', {})).status, 409)
    await b.api('POST', '/stop', {})
    void t
  } finally {
    await b.close()
  }
})

test('clients: x-glass-client and Origin are recorded for /clients', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 2 }))
  try {
    await fetch(b.base + '/sessions', { headers: { authorization: `Bearer ${TOKEN}`, 'x-glass-client': 'plugin/0.4.2', origin: 'https://app.even' } })
    const { clients } = (await b.api('GET', '/clients')).json
    assert.ok(clients.some((c: any) => c.client === 'plugin/0.4.2' && c.origin === 'https://app.even'))
  } finally {
    await b.close()
  }
})

test('button test after a finished turn: its card is 답변 필요 at the top, /state carries the buttons', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }))
  try {
    await b.events((await b.api('POST', '/turn', { text: '상태 알려줘' })).json.turnId, async (ev: any) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: 'once' })
    })
    assert.equal((await b.api('GET', '/sessions')).json.sessions.find((s: any) => s.main).state, 'done')
    await b.api('POST', '/test-question', {})
    const rows = (await b.api('GET', '/sessions')).json.sessions
    assert.deepEqual([rows[0].id, rows[0].state, rows[0].summary], ['test', 'answer', '[시험] 번호 버튼이 보이나요?'])
    assert.equal(rows.find((s: any) => s.main).state, 'done')
    assert.equal((await b.api('GET', '/summary')).json.prompt, '상태 알려줘', 'Glass\'s last result is still its own')
    const st = (await b.api('GET', '/state')).json
    assert.deepEqual(st.pendingApprovals[0].options, ['잘 보여요', '일부만 보여요', '안 보여요'])
  } finally {
    await b.close()
  }
})

test('finished turns survive a restart (stateFile); the button test is not kept', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const stateFile = join(mkdtempSync(join(tmpdir(), 'g2-state-')), 'turns.json')
  const b = await startBridge(new FakeAdapter({ stepMs: 1 }), { stateFile })
  try {
    await b.events((await b.api('POST', '/turn', { text: '상태 알려줘' })).json.turnId, async (ev: any) => {
      if (ev.type === 'approval_request') await b.api('POST', '/approve', { id: ev.id, choice: 'once' })
    })
    const tq = (await b.api('POST', '/test-question', {})).json.turnId
    const ask = (await b.api('GET', '/state')).json.pendingApprovals[0]
    await b.api('POST', '/approve', { id: ask.id, option: '잘 보여요' })
    await b.events(tq)
  } finally {
    await b.close()
  }
  const b2 = await startBridge(new FakeAdapter({ stepMs: 1 }), { stateFile })
  try {
    const turns = (await b2.api('GET', '/turns')).json.turns
    assert.deepEqual(turns.map((t: any) => t.prompt), ['상태 알려줘'])
    assert.equal((await b2.api('GET', '/summary')).json.prompt, '상태 알려줘')
    assert.equal((await b2.api('GET', '/state')).json.activeTurn, null)
  } finally {
    await b2.close()
  }
})

test('orchestration: new session through Glass, an instruction about one, stop only that one', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 2 }))
  const rows = async () => (await b.api('GET', '/sessions')).json.sessions as any[]
  try {
    const n = await b.api('POST', '/sessions/new', { text: '결제 모듈 리팩터링' })
    assert.equal(n.status, 202)
    assert.equal(n.json.steered, false)
    const evs = await b.events(n.json.turnId)
    assert.match((evs.at(-1) as any).text, /새 세션 "결제 모듈 리팩터링" 을 시작했습니다/)
    assert.equal((await b.api('GET', '/summary')).json.prompt, '새 세션으로 시작: 결제 모듈 리팩터링', 'Glass gets the agreed prefix')
    const added = (await rows()).find((s) => s.name === '결제 모듈 리팩터링')
    assert.ok(added && added.state === 'working' && added.canStop, 'the new card appears, running')

    const t = await b.api('POST', '/sessions/tell', { id: 'fake-w1', text: '테스트만 먼저 돌려' })
    assert.equal(t.status, 202)
    await b.events(t.json.turnId)
    assert.equal((await b.api('GET', '/summary')).json.prompt, '세션 지시 (입력 검증, ctx_fake1): 테스트만 먼저 돌려')

    assert.equal((await b.api('POST', '/sessions/stop', {})).status, 400)
    assert.equal((await b.api('POST', '/sessions/stop', { id: 'main' })).status, 404, 'Glass itself is not stoppable here')
    const st = await b.api('POST', '/sessions/stop', { id: 'fake-w1' })
    assert.deepEqual(st.json, { ok: true, id: 'fake-w1', action: 'stopped' })
    const after = await rows()
    assert.equal(after.find((s) => s.id === 'fake-w1').state, 'done')
    assert.equal(after.find((s) => s.id === 'fake-w1').canStop, false)
    assert.equal(after.find((s) => s.id === added.id).state, 'working', 'the other worker keeps running')
    assert.equal((await b.api('POST', '/sessions/stop', { id: 'fake-w2' })).json.action, 'released', 'a finished one is closed, not stopped')
    assert.ok(!(await rows()).some((s) => s.id === 'fake-w2'), 'and it leaves the list')
  } finally {
    await b.close()
  }
})

test('0.6.0 closing: live = stop only; finished = release + off the list for good (dismissed.json); close all past', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'glass-dismiss-'))
  const stateFile = join(dir, 'turns.json')
  const adapter = new FakeAdapter({ stepMs: 2 })
  const b = await startBridge(adapter, { stateFile })
  const ids = async (bb = b) => ((await bb.api('GET', '/sessions')).json.sessions as any[]).filter((s) => !s.main).map((s) => s.id)
  try {
    assert.deepEqual(await ids(), ['fake-w1', 'fake-w2', 'fake-w3', 'fake-w4'])
    const live = await b.api('POST', '/sessions/close', { id: 'fake-w1' })
    assert.equal(live.json.action, 'stopped')
    assert.ok((await ids()).includes('fake-w1'), 'a stopped worker stays, as finished')
    const old = await b.api('POST', '/sessions/close', { id: 'fake-w3' })
    assert.deepEqual(old.json, { ok: true, id: 'fake-w3', action: 'dismissed' }, 'released long ago: just taken off the list')
    assert.deepEqual(await ids(), ['fake-w1', 'fake-w2', 'fake-w4'])
    assert.equal((await b.api('POST', '/sessions/close', { id: 'fake-w3' })).status, 404, 'closed is gone')
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'dismissed.json'), 'utf8')).sort(), ['ctx_fake3', 'fake-w3'])
    assert.equal((await b.api('POST', '/sessions/close', { id: 'main' })).status, 404, 'never Glass')
    // A new worker keeps running through "close all past".
    const n = await b.api('POST', '/sessions/new', { text: '새 일' })
    await b.events(n.json.turnId)
    const all = await b.api('POST', '/sessions/close-past', {})
    assert.equal(all.json.closed, 3)
    assert.equal(all.json.released, 1, 'only fake-w1 (stopped, terminal still held) needed a release')
    const left = ((await b.api('GET', '/sessions')).json.sessions as any[]).filter((s) => !s.main)
    assert.deepEqual(left.map((s) => [s.name, s.state]), [['새 일', 'working']])
  } finally {
    await b.close()
  }
  // A restarted bridge keeps them closed.
  const b2 = await startBridge(adapter, { stateFile })
  try {
    assert.deepEqual(await ids(b2), ['fake-w5'])
  } finally {
    await b2.close()
  }
})

test('0.6.0 direct instruction goes to the worker, not Glass; Glass에게 묻기 is "세션 문의"; model settings', async () => {
  const b = await startBridge(new FakeAdapter({ stepMs: 2 }))
  try {
    const before = (await b.api('GET', '/turns')).json.turns.length
    const d = await b.api('POST', '/sessions/direct', { id: 'fake-w2', text: '테스트 다시 돌려' })
    assert.equal(d.status, 202)
    assert.deepEqual(d.json, { ok: true, id: 'fake-w2', via: 'terminal' })
    assert.equal((await b.api('GET', '/turns')).json.turns.length, before, 'nothing went to Glass')
    const w = ((await b.api('GET', '/sessions')).json.sessions as any[]).find((s) => s.id === 'fake-w2')
    assert.equal(w.state, 'working')
    assert.match(w.text, /소유자 지시: 테스트 다시 돌려/)
    assert.equal((await b.api('POST', '/sessions/direct', { id: 'main', text: 'x' })).status, 404)
    const q = await b.api('POST', '/sessions/tell', { id: 'fake-w1', text: '어디까지 했어?', ask: true })
    await b.events(q.json.turnId)
    assert.equal((await b.api('GET', '/summary')).json.prompt, '세션 문의 (입력 검증, ctx_fake1): 어디까지 했어?')
    const st = await b.api('GET', '/agent-settings')
    assert.equal(st.json.model, 'opus')
    assert.equal(st.json.modelLabel, 'Opus 5.5', '0.7.0: the current model with its version')
    assert.deepEqual(st.json.models.map((m: any) => m.label), ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'])
    assert.deepEqual(st.json.efforts, ['low', 'medium', 'high', 'xhigh', 'max'])
    const ch = await b.api('POST', '/agent-settings', { model: 'sonnet', effort: 'high' })
    assert.equal(ch.status, 200)
    assert.deepEqual([ch.json.model, ch.json.effort, ch.json.modelLabel], ['sonnet', 'high', 'Sonnet 5.5'])
    assert.equal((await b.api('POST', '/agent-settings', {})).status, 400)
    assert.equal((await b.api('POST', '/agent-settings', { model: 'x y' })).status, 400)
  } finally {
    await b.close()
  }
})

test('device names: the glasses app is named after the phone OS (the Even WebView has no Even marker)', async () => {
  const { deviceName } = await import('../src/devices.ts')
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
  assert.equal(deviceName(iphone, 'plugin/0.7.1'), '안경 앱 · iPhone')
  assert.equal(deviceName(android, 'plugin/0.7.1'), '안경 앱 · Android')
  assert.equal(deviceName('', 'plugin/0.7.1'), '안경 앱')
  assert.equal(deviceName(iphone + ' Safari/604.1', 'chat'), 'iPhone · Safari')
})

test('device names: an old "안경 앱 (브라우저)" entry is renamed on load', async () => {
  const { Devices, sha256 } = await import('../src/devices.ts')
  const { writeFileSync } = await import('node:fs')
  const f = join(mkdtempSync(join(tmpdir(), 'dev-')), 'devices.json')
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
  writeFileSync(f, JSON.stringify({ devices: [{ id: 'd_1', name: '안경 앱 (브라우저)', ua, client: 'plugin/0.7.1', hash: sha256('x'), first: 1, last: 1 }, { id: 'd_2', name: '내 폰', ua, client: 'plugin/0.7.1', hash: sha256('y'), first: 1, last: 1 }] }))
  const d = new Devices({ master: 'm', file: f })
  const names = d.views('').filter((v) => !v.legacy).map((v) => v.name)
  d.dispose()
  assert.deepEqual(names, ['안경 앱 · iPhone', '내 폰'], 'names the owner gave are kept')
})
