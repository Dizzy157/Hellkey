import { LOWEST, HIGHEST } from './song'

export type Source = 'midi' | 'keys' | 'mouse'

export interface Press {
  at: number
  source: Source
  used: boolean // already consumed by a completed wait-mode step
  mark?: 'ok' | 'bad' // timing-mode judgement
}

type Listener = (pitch: number, on: boolean, press: Press) => void

// physical key positions (layout independent): A row = white keys, row above = black keys
const KEY_OFFSETS: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
}

export class Input {
  readonly held = new Map<number, Press>()
  pedal = false // sustain pedal of the MIDI keyboard
  private listeners: Listener[] = []
  private octave = 4
  private keyPitches = new Map<string, number>()

  onChange(listener: Listener) {
    this.listeners.push(listener)
  }

  press(pitch: number, source: Source) {
    if (pitch < LOWEST || pitch > HIGHEST || this.held.has(pitch)) return
    const press: Press = { at: performance.now(), source, used: false }
    this.held.set(pitch, press)
    this.listeners.forEach(l => l(pitch, true, press))
  }

  release(pitch: number) {
    const press = this.held.get(pitch)
    if (!press) return
    this.held.delete(pitch)
    this.listeners.forEach(l => l(pitch, false, press))
  }

  releaseAll() {
    for (const pitch of [...this.held.keys()]) this.release(pitch)
  }

  // resolves with device names, or null if Web MIDI is unavailable
  async connectMidi(onDevices: (names: string[] | null) => void) {
    if (!navigator.requestMIDIAccess) return onDevices(null)
    try {
      const access = await navigator.requestMIDIAccess()
      const bind = () => {
        const names: string[] = []
        access.inputs.forEach(device => {
          if (/midi through/i.test(device.name ?? '')) return // Linux ALSA loopback port
          device.onmidimessage = e => this.handleMidi(e)
          names.push(device.name ?? 'MIDI')
        })
        onDevices(names)
      }
      access.onstatechange = bind
      bind()
    } catch {
      onDevices(null)
    }
  }

  private handleMidi(e: MIDIMessageEvent) {
    if (!e.data || e.data.length < 3) return
    const [status, pitch, velocity] = e.data
    const type = status & 0xf0
    if (type === 0xb0 && pitch === 64) this.pedal = velocity >= 64 // control change: sustain
    else if (type === 0x90 && velocity > 0) this.press(pitch, 'midi')
    else if (type === 0x80 || type === 0x90) this.release(pitch)
  }

  bindComputerKeyboard() {
    window.addEventListener('keydown', e => {
      if (e.repeat || e.ctrlKey || e.metaKey || isTextField(e.target)) return
      if (e.code === 'KeyZ' || e.code === 'KeyX') {
        this.octave = Math.min(7, Math.max(1, this.octave + (e.code === 'KeyX' ? 1 : -1)))
        return
      }
      const offset = KEY_OFFSETS[e.code]
      if (offset === undefined) return
      e.preventDefault()
      const pitch = (this.octave + 1) * 12 + offset
      this.keyPitches.set(e.code, pitch)
      this.press(pitch, 'keys')
    })
    window.addEventListener('keyup', e => {
      const pitch = this.keyPitches.get(e.code)
      if (pitch === undefined) return
      this.keyPitches.delete(e.code)
      this.release(pitch)
    })
    window.addEventListener('blur', () => {
      for (const pitch of this.keyPitches.values()) this.release(pitch)
      this.keyPitches.clear()
    })
  }
}

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && ['text', 'search', 'url'].includes(target.type))
