// Thin wrapper over the Even Hub SDK: shows a page of positioned text containers (screens.ts),
// streams gestures and microphone audio.
//
// A page whose containers keep their geometry and borders is updated in place with
// textContainerUpgrade (text + brightness), which is fast and flicker-free; any layout change
// rebuilds the page. The header container captures input (exactly one capture per page).

import {
  AudioInputSource,
  OsEventTypeList,
  StartUpPageCreateResult,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk'
import { PADDING, type Box } from './screens'

export type Gesture = 'tap' | 'double' | 'up' | 'down' | 'long' | 'long_release'

function role(b: Box): string {
  return b.name.replace(/\d+$/, '')
}

function container(b: Box) {
  return {
    xPosition: b.x, yPosition: b.y, width: b.w, height: b.h, containerID: b.id, containerName: b.name,
    content: b.text, textColor: b.color, isEventCapture: b.capture ? 1 : 0,
    paddingLength: b.border ? (PADDING[role(b)] ?? 6) : 0,
    ...(b.border ? { borderWidth: 1, borderColor: 9, borderRadius: 8 } : {}),
  }
}

const signature = (boxes: Box[]) => boxes.map((b) => [b.id, b.name, b.x, b.y, b.w, b.h, b.border ? 1 : 0, b.capture ? 1 : 0].join(',')).join('|')

function gestureOf(eventType: OsEventTypeList | undefined): Gesture | null {
  switch (eventType) {
    // CLICK_EVENT is PB value 0, which protobuf JSON omits: an event with no type is a click.
    case undefined:
    case OsEventTypeList.CLICK_EVENT: return 'tap'
    case OsEventTypeList.DOUBLE_CLICK_EVENT: return 'double'
    case OsEventTypeList.SCROLL_TOP_EVENT: return 'up'
    case OsEventTypeList.SCROLL_BOTTOM_EVENT: return 'down'
    case OsEventTypeList.LONG_PRESS_EVENT: return 'long'
    case OsEventTypeList.LONG_PRESS_RELEASE_EVENT: return 'long_release'
    default: return null
  }
}

/** audioPcm arrives as Uint8Array, number[] or base64 depending on the host. */
function toBytes(pcm: unknown): Uint8Array | null {
  if (pcm instanceof Uint8Array) return pcm
  if (Array.isArray(pcm)) return Uint8Array.from(pcm)
  if (typeof pcm === 'string') {
    const bin = atob(pcm)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  return null
}

export class Glasses {
  private bridge: EvenAppBridge
  private created = false
  private shape = ''
  private last = new Map<number, { text: string; color: number }>()

  constructor(bridge: EvenAppBridge) {
    this.bridge = bridge
  }

  async show(boxes: Box[]): Promise<void> {
    const shape = signature(boxes)
    if (this.created && shape === this.shape) {
      for (const b of boxes) {
        const prev = this.last.get(b.id)
        if (prev && prev.text === b.text && prev.color === b.color) continue
        await this.bridge.textContainerUpgrade({
          containerID: b.id, containerName: b.name, content: b.text, textColor: b.color,
        } as any)
        this.last.set(b.id, { text: b.text, color: b.color })
      }
      return
    }
    const layout = { containerTotalNum: boxes.length, textObject: boxes.map(container) }
    if (!this.created) await this.create(layout)
    else if (!(await this.bridge.rebuildPageContainer(layout as any))) throw new Error('rebuildPageContainer failed')
    this.created = true
    this.shape = shape
    this.last = new Map(boxes.map((b) => [b.id, { text: b.text, color: b.color }]))
  }

  /** The startup page can be created once per app launch; a WebView reload must rebuild instead. */
  private async create(layout: object): Promise<void> {
    const r = await this.bridge.createStartUpPageContainer(layout as any)
    if (r === StartUpPageCreateResult.success) return
    if (r === StartUpPageCreateResult.invalid && (await this.bridge.rebuildPageContainer(layout as any))) return
    throw new Error(`createStartUpPageContainer -> ${r}`)
  }

  async microphone(on: boolean): Promise<boolean> {
    return on ? this.bridge.audioControl(true, AudioInputSource.Glasses) : this.bridge.audioControl(false)
  }

  onAudio(fn: (pcm: Uint8Array) => void): () => void {
    return this.bridge.onEvenHubEvent((ev: EvenHubEvent) => {
      const bytes = ev.audioEvent ? toBytes((ev.audioEvent as { audioPcm: unknown }).audioPcm) : null
      if (bytes?.length) fn(bytes)
    })
  }

  /** The app was left (its page closed, another app in front) or is back. */
  onLeave(fn: (gone: boolean) => void): () => void {
    return this.bridge.onEvenHubEvent((ev: EvenHubEvent) => {
      switch (ev.sysEvent?.eventType) {
        case OsEventTypeList.FOREGROUND_ENTER_EVENT: return fn(false)
        case OsEventTypeList.FOREGROUND_EXIT_EVENT:
        case OsEventTypeList.ABNORMAL_EXIT_EVENT:
        case OsEventTypeList.SYSTEM_EXIT_EVENT: return fn(true)
      }
    })
  }

  onGesture(fn: (g: Gesture) => void): () => void {
    return this.bridge.onEvenHubEvent((ev: EvenHubEvent) => {
      const src = ev.listEvent ?? ev.textEvent ?? ev.sysEvent
      if (!src) return
      if (ev.sysEvent && ev.sysEvent.eventType === OsEventTypeList.IMU_DATA_REPORT) return
      const g = gestureOf(src.eventType)
      if (g) fn(g)
    })
  }
}
