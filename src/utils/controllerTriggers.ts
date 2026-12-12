/**
 * Web MIDI & Gamepad trigger parsing, formatting, learn-mode capture, and live dispatch.
 * Binding format:
 *   MIDI note: `midi:ch<1-16>:note<0-127>`
 *   MIDI CC:   `midi:ch<1-16>:cc<0-127>`
 *   Gamepad:   `gp:btn<index>`
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export interface ParsedControllerBinding {
  kind: 'midi-note' | 'midi-cc' | 'gamepad-button'
  channel?: number
  number: number
}

export function midiNoteName(note: number): string {
  const n = Math.max(0, Math.min(127, Math.round(note)))
  const octave = Math.floor(n / 12) - 1
  return `${NOTE_NAMES[n % 12]}${octave}`
}

export function parseControllerBinding(raw: string | null | undefined): ParsedControllerBinding | null {
  if (!raw) return null
  const s = String(raw).trim().toLowerCase()
  const noteMatch = /^midi:ch(\d{1,2}):note(\d{1,3})$/.exec(s)
  if (noteMatch) {
    const channel = Number(noteMatch[1])
    const number = Number(noteMatch[2])
    if (channel >= 1 && channel <= 16 && number >= 0 && number <= 127) {
      return { kind: 'midi-note', channel, number }
    }
  }
  const ccMatch = /^midi:ch(\d{1,2}):cc(\d{1,3})$/.exec(s)
  if (ccMatch) {
    const channel = Number(ccMatch[1])
    const number = Number(ccMatch[2])
    if (channel >= 1 && channel <= 16 && number >= 0 && number <= 127) {
      return { kind: 'midi-cc', channel, number }
    }
  }
  const gpMatch = /^gp:btn(\d{1,2})$/.exec(s)
  if (gpMatch) {
    const number = Number(gpMatch[1])
    if (number >= 0 && number <= 63) {
      return { kind: 'gamepad-button', number }
    }
  }
  return null
}

export function formatControllerBinding(raw: string | null | undefined): string {
  const parsed = parseControllerBinding(raw)
  if (!parsed) return ''
  if (parsed.kind === 'midi-note') {
    return `MIDI Ch${parsed.channel} · ${midiNoteName(parsed.number)}`
  }
  if (parsed.kind === 'midi-cc') {
    return `MIDI Ch${parsed.channel} · CC${parsed.number}`
  }
  return `Gamepad · Btn ${parsed.number + 1}`
}

/**
 * Converts a raw 3-byte MIDI message into a trigger binding string if it represents
 * a Note On (velocity > 0) or CC press (value >= 64). Returns null for release/other messages.
 */
export function midiMessageToBinding(data: ArrayLike<number> | null | undefined): string | null {
  if (!data || data.length < 3) return null
  const status = data[0]! & 0xf0
  const channel = (data[0]! & 0x0f) + 1
  const d1 = data[1]! & 0x7f
  const d2 = data[2]! & 0x7f
  // Note On with velocity > 0
  if (status === 0x90 && d2 > 0) {
    return `midi:ch${channel}:note${d1}`
  }
  // Control Change pressed (>= 64)
  if (status === 0xb0 && d2 >= 64) {
    return `midi:ch${channel}:cc${d1}`
  }
  return null
}

export interface ControllerDeviceStatus {
  midiSupported: boolean
  midiInputs: string[]
  gamepadSupported: boolean
  gamepads: string[]
}

type BindingCallback = (binding: string) => void

class ControllerTriggerEngine {
  private started = false
  private midiAccess: MIDIAccess | null = null
  private midiInputs: string[] = []
  private gamepads: string[] = []
  private prevGpButtons = new Map<number, boolean[]>()
  private gpRaf: number | null = null
  private dispatchListeners = new Set<BindingCallback>()
  private captureListener: ((binding: string, kind: 'midi' | 'gamepad') => void) | null = null
  private statusListeners = new Set<(status: ControllerDeviceStatus) => void>()

  start() {
    if (this.started || typeof window === 'undefined') return
    this.started = true
    this.initMidi()
    this.initGamepad()
  }

  stop() {
    this.started = false
    if (this.gpRaf != null) {
      cancelAnimationFrame(this.gpRaf)
      this.gpRaf = null
    }
    if (this.midiAccess) {
      for (const input of this.midiAccess.inputs.values()) {
        input.onmidimessage = null
      }
      this.midiAccess.onstatechange = null
    }
  }

  onTrigger(cb: BindingCallback): () => void {
    this.start()
    this.dispatchListeners.add(cb)
    return () => this.dispatchListeners.delete(cb)
  }

  onStatusChange(cb: (status: ControllerDeviceStatus) => void): () => void {
    this.start()
    this.statusListeners.add(cb)
    cb(this.getStatus())
    return () => this.statusListeners.delete(cb)
  }

  /** Captures the very next MIDI or Gamepad press without firing bound pads. */
  startCapture(cb: (binding: string, kind: 'midi' | 'gamepad') => void) {
    this.start()
    this.captureListener = cb
  }

  cancelCapture() {
    this.captureListener = null
  }

  getStatus(): ControllerDeviceStatus {
    return {
      midiSupported: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
      midiInputs: [...this.midiInputs],
      gamepadSupported: typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function',
      gamepads: [...this.gamepads],
    }
  }

  /** Programmatic trigger hook for testing or virtual triggers. */
  emitBinding(binding: string) {
    const kind: 'midi' | 'gamepad' = binding.startsWith('gp:') ? 'gamepad' : 'midi'
    if (this.captureListener) {
      const cap = this.captureListener
      this.captureListener = null
      cap(binding, kind)
      return
    }
    for (const cb of this.dispatchListeners) {
      try { cb(binding) } catch { /* ignore */ }
    }
  }

  private notifyStatus() {
    const st = this.getStatus()
    for (const cb of this.statusListeners) {
      try { cb(st) } catch { /* ignore */ }
    }
  }

  private initMidi() {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') return
    navigator.requestMIDIAccess()
      .then((access) => {
        this.midiAccess = access
        const bindInputs = () => {
          const names: string[] = []
          for (const input of access.inputs.values()) {
            if (input.name) names.push(input.name)
            input.onmidimessage = (ev: MIDIMessageEvent) => {
              const binding = midiMessageToBinding(ev.data)
              if (binding) this.emitBinding(binding)
            }
          }
          this.midiInputs = names
          this.notifyStatus()
        }
        bindInputs()
        access.onstatechange = bindInputs
      })
      .catch(() => {
        /* MIDI permission denied or unsupported in this browser context */
      })
  }

  private initGamepad() {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return
    const refreshNames = () => {
      const pads = navigator.getGamepads?.() ?? []
      const names: string[] = []
      for (const p of pads) {
        if (p && p.connected) names.push(p.id || `Gamepad ${p.index + 1}`)
      }
      if (names.join('|') !== this.gamepads.join('|')) {
        this.gamepads = names
        this.notifyStatus()
      }
    }
    window.addEventListener('gamepadconnected', refreshNames)
    window.addEventListener('gamepaddisconnected', refreshNames)
    refreshNames()

    const poll = () => {
      if (!this.started) return
      const pads = navigator.getGamepads?.() ?? []
      for (const pad of pads) {
        if (!pad || !pad.connected) continue
        const prev = this.prevGpButtons.get(pad.index) ?? []
        const curr = pad.buttons.map((b) => Boolean(b.pressed || b.value > 0.5))
        for (let i = 0; i < curr.length; i++) {
          if (curr[i] && !prev[i]) {
            this.emitBinding(`gp:btn${i}`)
          }
        }
        this.prevGpButtons.set(pad.index, curr)
      }
      this.gpRaf = requestAnimationFrame(poll)
    }
    this.gpRaf = requestAnimationFrame(poll)
  }
}

export const controllerTriggers = new ControllerTriggerEngine()
