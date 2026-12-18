// Public edition (Scinco): first-run pairing with the PC address + 6-digit code, the bridge id
// check, and the wake word. The private edition never calls into this module.

import { CLIENT_HEADER } from './bridge-client'
import { APP_NAME, LANG, t as tr } from './i18n.ts'
import { resolveAddress } from './settings'
import { TAKES, WakeControl, wakeState, type WakeHost } from './wake-control.ts'

declare const __RELAY__: string
declare const __WAKE__: { ko: string; en: string } | null
declare const __REPO__: string
export const RELAY = typeof __RELAY__ === 'string' ? __RELAY__ : ''
const WAKE_PHRASE = (typeof __WAKE__ === 'object' && __WAKE__ ? __WAKE__[LANG] : null) ?? 'Hey Scinco'
const REPO = typeof __REPO__ === 'string' ? __REPO__ : ''

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export interface PublicHost extends WakeHost {
  /** Use these settings and connect. */
  use(url: string, token: string): Promise<void>
  token(): string
  /** The setup card is needed, or not any more. */
  setup(on: boolean): void
}

let host: PublicHost

/** Pairing errors in plain words. */
function why(err: unknown): string {
  const s = err instanceof Error ? err.message : String(err)
  if (/relay is not available|access/.test(s)) return tr('릴레이를 쓸 수 없어요. PC 에 나온 터널 주소로 연결해 보세요')
  return s
}

/**
 * Before the saved token goes anywhere: the address must still be the PC this phone paired with
 * (its bridge id). Returns an error text, or null when it is.
 */
export async function checkBridge(url: string, want: string): Promise<string | null> {
  if (!want) return null
  try {
    const r = await fetch(`${url}/healthz`, { headers: CLIENT_HEADER })
    const j = (await r.json().catch(() => ({}))) as { bridge?: string; error?: string }
    if (!r.ok) return tr('PC 에 연결할 수 없어요: {0}', j.error ?? `HTTP ${r.status}`)
    if (j.bridge && j.bridge !== want) return tr('이 주소는 연결했던 PC 가 아니에요. 그 PC 의 새 코드로 연결하세요.')
    return null
  } catch (err) {
    return tr('PC 에 연결할 수 없어요: {0}', why(err))
  }
}

export function showSetup(on: boolean, note = ''): void {
  host?.setup(on)
  if (note || !on) $('setup-msg').textContent = note
}

export function setupPublic(h: PublicHost): void {
  host = h
  $('advanced').hidden = true
  // Pairing happens on the setup card; the private build's code row (a code from the web chat) is not used here.
  $('pairbox').hidden = true
  const raw = `https://raw.githubusercontent.com/${REPO}/main`
  $('setup-install').textContent = `curl -fsSL ${raw}/install.sh | sh`
  $('setup-install-windows').textContent = `powershell -ExecutionPolicy Bypass -Command "irm ${raw}/install.ps1 | iex"`
  void host.load('bridge_addr').then((a) => a && !$<HTMLInputElement>('setup-addr').value && ($<HTMLInputElement>('setup-addr').value = a))
  $('setup-go').onclick = () => void pair()
  wireWake()
  // Simulator tests only (a packaged app is never opened with a query): fill in and pair.
  const q = new URLSearchParams(location.search)
  if (q.get('setup_addr') && q.get('setup_code')) {
    $<HTMLInputElement>('setup-addr').value = q.get('setup_addr')!
    $<HTMLInputElement>('setup-code').value = q.get('setup_code')!
    setTimeout(() => void pair(), 500)
  }
}

/** Trades a 6-digit code for this phone's own token on that PC. */
export async function claim(addr: string, code: string): Promise<{ url: string; token: string; id: string }> {
  const target = resolveAddress(addr, RELAY)
  if (!target) throw new Error(tr('PC 주소를 확인하세요 (PC 화면에 나온 그대로)'))
  const res = await fetch(`${target.url}/pair/claim`, { method: 'POST', headers: { 'content-type': 'application/json', ...CLIENT_HEADER }, body: JSON.stringify({ code }) })
  const json = (await res.json().catch(() => ({}))) as { token?: string; bridge?: string; error?: string; code?: string }
  if (!res.ok || !json.token) throw new Error(json.error ?? `HTTP ${res.status}`)
  if (target.id && json.bridge && json.bridge !== target.id) throw new Error('bridge id mismatch')
  return { url: target.url, token: json.token, id: json.bridge ?? '' }
}

/** "PC 추가": one more PC with its own bridge (docs/design/multi-pc.md, B). */
export function wireAddPc(add: (pc: { url: string; token: string; id: string; addr: string }) => Promise<string>): void {
  $('addpc').hidden = false
  $('pc-go').onclick = async () => {
    const msg = $('pc-msg')
    const addr = $<HTMLInputElement>('pc-addr').value.trim()
    const code = $<HTMLInputElement>('pc-code').value.replace(/\D/g, '')
    if (!addr) return void (msg.textContent = tr('PC 주소를 확인하세요 (PC 화면에 나온 그대로)'))
    if (code.length !== 6) return void (msg.textContent = tr('6자리 코드를 넣으세요'))
    try {
      const got = await claim(addr, code)
      // The id is what the saved token is bound to: a PC that gives none cannot be told from another.
      if (!got.id) throw new Error(tr('그 PC 의 Scinco 를 최신으로 올린 뒤 다시 추가하세요'))
      $<HTMLInputElement>('pc-addr').value = ''
      $<HTMLInputElement>('pc-code').value = ''
      msg.textContent = await add({ ...got, addr })
    } catch (err) {
      msg.textContent = tr('PC 추가 실패: {0}', why(err))
    }
  }
  // Simulator tests only, like setup_addr.
  const q = new URLSearchParams(location.search)
  if (q.get('add_addr') && q.get('add_code')) {
    $<HTMLInputElement>('pc-addr').value = q.get('add_addr')!
    $<HTMLInputElement>('pc-code').value = q.get('add_code')!
    setTimeout(() => $('pc-go').click(), 4000)
  }
}

async function pair(): Promise<void> {
  const msg = $('setup-msg')
  const addr = $<HTMLInputElement>('setup-addr').value
  const code = $<HTMLInputElement>('setup-code').value.replace(/\D/g, '')
  const target = resolveAddress(addr, RELAY)
  if (!target) return void (msg.textContent = tr('PC 주소를 확인하세요 (PC 화면에 나온 그대로)'))
  // Only the address changed (the quick tunnel got a new URL): same PC, same token, no new code.
  if (!code && host.token()) {
    const bad = await checkBridge(target.url, await host.load('bridge_id'))
    if (bad) return void (msg.textContent = bad)
    await host.save('bridge_addr', addr.trim())
    msg.textContent = tr('PC 주소만 바꿨어요. 다시 연결합니다.')
    return host.use(target.url, host.token())
  }
  if (code.length !== 6) return void (msg.textContent = tr('6자리 코드를 넣으세요'))
  try {
    const got = await claim(addr, code)
    await host.save('bridge_id', got.id)
    await host.save('bridge_addr', addr.trim())
    $<HTMLInputElement>('setup-code').value = ''
    msg.textContent = tr('연결됐어요. 이 기기만의 토큰을 저장했습니다.')
    showSetup(false)
    await host.use(got.url, got.token)
  } catch (err) {
    msg.textContent = tr('연결 코드 실패: {0}', why(err))
  }
}

// ── Wake word ────────────────────────────────────────────────────────────────────────────────

/** One state for the phone page and the glasses (wake-control.ts). */
export let wake: WakeControl | undefined
/** 등록 지우기 was tapped once. */
let clearArmed = false

/** The wake word box of the phone's settings, from the shared state. */
export function wakeUi(): void {
  if (!wake) return
  const v = wake.view
  const busy = !!v.rec && ['ready', 'listen', 'got'].includes(v.rec.phase)
  $('wakebox').hidden = false
  $<HTMLInputElement>('wake-on').checked = v.on
  $<HTMLInputElement>('wake-on').disabled = busy
  $('wake-desc').textContent = tr('"{0}" 로 말하기 시작 (앱이 열려 있을 때만)', v.phrase)
  $('wake-state').textContent = wakeState(v.on, v.takes)
  $('wake-rec').textContent = (v.rec && !busy) || v.takes >= TAKES ? tr('다시 녹음') : tr('목소리 등록 ({0}/3)', v.takes)
  $('wake-rec').hidden = busy
  $('wake-stop').hidden = !v.rec
  $('wake-clear').hidden = busy || !v.takes
  $('wake-clear').textContent = clearArmed ? tr('한 번 더 눌러 {0}', tr('녹음 지우기')) : tr('녹음 지우기')
  $('wake-msg').textContent = v.rec ? wakeSays(v.rec.phase, v.rec.n, v.phrase) : ''
  $('wake-note').textContent = tr('헤이 신코는 이 폰에서만 처리돼요: 안경 마이크 소리를 폰에서 등록한 목소리와 비교하고, "{0}" 를 들은 뒤에만 말한 내용이 PC 로 가요. 앱이 열려 있는 동안만 동작하고, 폰이 앱을 백그라운드로 보내면 멈출 수 있어요. 마이크가 계속 켜져 있어 안경과 폰 배터리를 더 써요.', v.phrase)
}

function wakeSays(phase: string, n: number, phrase: string): string {
  switch (phase) {
    case 'ready': return tr('마이크를 켜는 중… ({0}/3)', n)
    case 'listen': return tr('지금 안경에 대고 "{0}" 라고 말하세요 ({1}/3)', phrase, n)
    case 'got': return tr('등록됐어요 ({0}/3)', n)
    case 'missed': return tr('못 들었어요. 다시 등록해 주세요')
    default: return tr('마이크를 켤 수 없어요')
  }
}

function wireWake(): void {
  const w = (wake = new WakeControl(host, WAKE_PHRASE))
  void w.load()
  $<HTMLInputElement>('wake-on').onchange = () => {
    clearArmed = false
    // Without recordings it starts recording and turns on after the last one.
    void w.setOn($<HTMLInputElement>('wake-on').checked).then(wakeUi)
  }
  $('wake-rec').onclick = () => {
    clearArmed = false
    void (w.view.rec ? w.again() : w.record())
  }
  $('wake-stop').onclick = () => void w.cancel()
  $('wake-clear').onclick = () => {
    clearArmed = !clearArmed
    if (clearArmed) return wakeUi()
    void w.clear()
  }
  // Keep the microphone on for the wake word only while the app is idle; the voice flow has it otherwise.
  setInterval(() => void w.tick(document.hidden), 1000)
}

/** PCM while nothing else listens: to the wake detector (never sent anywhere). */
export function wakeAudio(pcm: Uint8Array): void {
  wake?.push(pcm)
}

export const appTitle = () => APP_NAME
