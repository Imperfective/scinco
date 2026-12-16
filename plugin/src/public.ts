// Public edition (Scinco): first-run pairing with the PC address + 6-digit code, the bridge id
// check, and the wake word. The private edition never calls into this module.

import { CLIENT_HEADER } from './bridge-client'
import { APP_NAME, LANG, t as tr } from './i18n.ts'
import { resolveAddress } from './settings'
import { WakeDetector, recordOnce, train, type WakeModel } from './wake.ts'

declare const __RELAY__: string
declare const __WAKE__: { ko: string; en: string } | null
declare const __REPO__: string
export const RELAY = typeof __RELAY__ === 'string' ? __RELAY__ : ''
const WAKE_PHRASE = (typeof __WAKE__ === 'object' && __WAKE__ ? __WAKE__[LANG] : null) ?? 'Hey Scinco'
const REPO = typeof __REPO__ === 'string' ? __REPO__ : ''

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export interface PublicHost {
  load(key: string): Promise<string>
  save(key: string, value: string): Promise<void>
  /** Use these settings and connect. */
  use(url: string, token: string): Promise<void>
  token(): string
  microphone(on: boolean): Promise<boolean>
  onAudio(fn: (pcm: Uint8Array) => void): () => void
  /** True while the app may listen for the wake word (connected, nothing else uses the mic). */
  idle(): boolean
  wake(): void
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
  $('setup').hidden = !on
  if (note) $('setup-msg').textContent = note
}

export function setupPublic(h: PublicHost): void {
  host = h
  $('advanced').hidden = true
  // Pairing happens on the setup card; the private build's code row (a code from the web chat) is not used here.
  for (const el of [document.querySelector('label[for="pair-code"]'), $('pair-code').closest('.row')]) if (el) (el as HTMLElement).hidden = true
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

let model: WakeModel | null = null
let templates: number[][][] = []
let enabled = false
let enrolling = false
let micByWake = false
let detector: WakeDetector | null = null

function wakeUi(): void {
  $('wakebox').hidden = false
  $<HTMLInputElement>('wake-on').checked = enabled
  $('wake-desc').textContent = tr('"{0}" 로 말하기 시작 (앱이 열려 있을 때만)', WAKE_PHRASE)
  $('wake-rec').textContent = tr('목소리 등록 ({0}/3)', Math.min(3, templates.length))
  $('wake-note').textContent = tr('웨이크 워드는 이 폰에서만 처리돼요: 안경 마이크 소리를 폰에서 등록한 목소리와 비교하고, "{0}" 를 들은 뒤에만 말한 내용이 PC 로 가요. 앱이 열려 있는 동안만 동작하고, 폰이 앱을 백그라운드로 보내면 멈출 수 있어요. 마이크가 계속 켜져 있어 안경과 폰 배터리를 더 써요.', WAKE_PHRASE)
}

async function saveWake(): Promise<void> {
  await host.save('wake_on', enabled ? '1' : '')
  // Only MFCC frames are kept (not the audio), rounded to keep the storage small.
  await host.save('wake_templates', JSON.stringify(templates.map((t) => t.map((f) => f.map((v) => Math.round(v * 100) / 100)))))
}

function rebuild(): void {
  model = templates.length >= 3 ? train(templates.slice(-3)) : null
  detector = model ? new WakeDetector(model) : null
  if (detector) detector.onWake = () => host.wake()
}

function wireWake(): void {
  void (async () => {
    enabled = (await host.load('wake_on')) === '1'
    try {
      templates = JSON.parse((await host.load('wake_templates')) || '[]')
    } catch {
      templates = []
    }
    rebuild()
    wakeUi()
  })()
  $<HTMLInputElement>('wake-on').onchange = async () => {
    enabled = $<HTMLInputElement>('wake-on').checked
    if (enabled && !model) {
      enabled = false
      $('wake-msg').textContent = tr('먼저 목소리를 3번 등록하세요')
    } else $('wake-msg').textContent = enabled ? tr('웨이크 워드 듣는 중') : ''
    wakeUi()
    await saveWake()
  }
  $('wake-rec').onclick = async () => {
    if (enrolling) return
    enrolling = true
    await stopWakeMic()
    $('wake-msg').textContent = tr('"{0}" 라고 말하세요…', WAKE_PHRASE)
    const on = await host.microphone(true).catch(() => false)
    if (!on) {
      enrolling = false
      $('wake-msg').textContent = tr('마이크를 켤 수 없어요')
      return
    }
    const f = await recordOnce((fn) => host.onAudio(fn))
    await host.microphone(false).catch(() => false)
    enrolling = false
    if (!f) return void ($('wake-msg').textContent = tr('못 들었어요. 다시 등록해 주세요'))
    templates = [...templates, f].slice(-3)
    rebuild()
    $('wake-msg').textContent = tr('등록됐어요 ({0}/3)', templates.length)
    wakeUi()
    await saveWake()
  }
  $('wake-clear').onclick = async () => {
    templates = []
    enabled = false
    rebuild()
    await stopWakeMic()
    $('wake-msg').textContent = ''
    wakeUi()
    await saveWake()
  }
  // Keep the microphone on for the wake word only while the app is idle; the voice flow has it otherwise.
  setInterval(() => void tickWake(), 1000)
}

async function stopWakeMic(): Promise<void> {
  if (!micByWake) return
  micByWake = false
  detector?.reset()
  await host.microphone(false).catch(() => false)
}

async function tickWake(): Promise<void> {
  const want = enabled && !!detector && !enrolling && !document.hidden && host.idle()
  if (want && !micByWake) {
    micByWake = await host.microphone(true).catch(() => false)
    detector?.reset()
  } else if (!want && micByWake) {
    // The voice flow took over (or the app is not idle): it owns the microphone now.
    micByWake = false
    detector?.reset()
  }
}

/** PCM while nothing else listens: to the wake detector (never sent anywhere). */
export function wakeAudio(pcm: Uint8Array): void {
  if (micByWake && detector) detector.push(pcm)
}

export const appTitle = () => APP_NAME
