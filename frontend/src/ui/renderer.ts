import { LOWEST, type Note, type Song } from '../midi/song'
import type { TrailNote } from '../game/freePlay'
import { BLACK_HEIGHT, keyAt, layoutKeys, type KeyRect } from './keyboard'
import { noteName } from './notation'
import { Particles, drawBeam } from './effects'
import { readableText, shade, withAlpha } from './theme'
import type { Settings } from './settings'
import { BUCKET } from '../game/progress'

export type KeyMark = 'ok' | 'bad' | 'held' | 'hint' | 'left' | 'right'

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Frame {
  song: Song | null
  time: number
  options: Settings
  keyMark: (pitch: number) => KeyMark | undefined
  isActive: (note: Note) => boolean
  trail: TrailNote[] | null // free play
  countdown: number | null // seconds of lead-in left
  heat: Float32Array | null
  selection: Box | null // drag rectangle of the hand editor
  pedal: boolean // pedal indicator lit
  range: [number, number] // visible keys
}

const COLORS = {
  bg: '#0f1115',
  grid: '#1c2029',
  white: '#e9e9ee',
  black: '#1b1d24',
  gap: '#0b0c10',
  ok: '#2ecc71',
  bad: '#ff4d4d',
  miss: '#4a2930',
  label: '#8a90a0',
  blackLabel: '#9aa0b0',
}

const PEDAL_COLOR = '#ffb020'

const isPressed = (mark: KeyMark | undefined) => mark !== undefined && mark !== 'hint'

export class Renderer {
  private ctx: CanvasRenderingContext2D
  private keys: KeyRect[] = []
  private marks: (KeyMark | undefined)[] = []
  private particles = new Particles()
  private lastDraw = performance.now()
  private width = 0
  private height = 0
  private range: [number, number] = [21, 108]

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)
    this.resize()
  }

  get keyboardHeight() {
    return Math.min(170, Math.max(90, this.height * 0.22))
  }

  get keyboardTop() {
    return this.height - this.keyboardHeight
  }

  pitchAt(x: number, y: number) {
    return keyAt(this.keys, x, y, this.keyboardTop, this.keyboardHeight)
  }

  // notes whose bar touches the box; a click is a tiny box and yields only the topmost bar
  notesIn(box: Box, song: Song, time: number, visibleSeconds: number, single: boolean): Note[] {
    const top = this.keyboardTop
    const pps = top / visibleSeconds
    const [x0, x1] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)]
    const [y0, y1] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)]
    const found = song.notes.filter(n => {
      const k = this.keys[n.pitch - LOWEST]
      const yTop = top - (n.end - time) * pps
      const yBottom = top - (n.start - time) * pps
      return k.x < x1 && k.x + k.w > x0 && yTop < y1 && Math.max(yBottom, yTop + 4) > y0 && yTop < top && yBottom > 0
    })
    if (!single || found.length < 2) return found
    const distance = (n: Note) => {
      const k = this.keys[n.pitch - LOWEST]
      return Math.abs(k.x + k.w / 2 - (x0 + x1) / 2)
    }
    return [found.reduce((a, b) => (distance(b) < distance(a) ? b : a))]
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.round(rect.width * dpr)
    this.canvas.height = Math.round(rect.height * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.width = rect.width
    this.height = rect.height
    this.keys = layoutKeys(this.width, ...this.range)
  }

  private markColor(mark: KeyMark | undefined, o: Settings) {
    if (mark === 'ok') return COLORS.ok
    if (mark === 'bad') return COLORS.bad
    return mark === 'left' ? o.leftColor : o.accent
  }

  draw(frame: Frame) {
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.lastDraw) / 1000)
    this.lastDraw = now
    if (frame.range[0] !== this.range[0] || frame.range[1] !== this.range[1]) {
      this.range = frame.range
      this.keys = layoutKeys(this.width, ...this.range)
    }
    const previous = this.marks
    this.marks = this.keys.map(k => frame.keyMark(k.pitch))

    const { ctx, width, height, keys, marks } = this
    const o = frame.options
    const top = this.keyboardTop

    ctx.fillStyle = COLORS.bg
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = COLORS.grid
    for (const k of keys) if (k.pitch % 12 === 0) ctx.fillRect(Math.round(k.x), 0, 1, top)

    if (o.beams) keys.forEach((k, i) => isPressed(marks[i]) && drawBeam(ctx, k.x, k.w, top, this.markColor(marks[i], o)))

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, width, top - 3)
    ctx.clip()
    ctx.textAlign = 'center'
    if (frame.song && frame.heat && o.showHeat) this.drawHeat(frame.heat, frame.time, o, top)
    if (frame.song && o.showPedal) this.drawPedalLane(frame.song.pedal, frame.time, o, top)
    if (frame.song) this.drawNotes(frame, top)
    if (frame.trail) this.drawTrail(frame.trail, o, top)
    if (frame.selection) {
      const { x0, y0, x1, y1 } = frame.selection
      ctx.shadowBlur = 0
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.5
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0)
    }
    ctx.restore()

    ctx.shadowColor = o.accent
    ctx.shadowBlur = o.glow ? 12 : 0
    ctx.fillStyle = o.accent
    ctx.fillRect(0, top - 3, width, 3)
    ctx.shadowBlur = 0

    this.drawKeyboard(o, top)
    if (o.showPedal) this.drawPedalIndicator(frame.pedal, top)

    if (frame.countdown) {
      ctx.font = `800 ${Math.round(Math.min(160, top * 0.4))}px system-ui`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = withAlpha(o.accent, 0.35)
      ctx.fillText(String(frame.countdown), width / 2, top / 2)
      ctx.textBaseline = 'alphabetic'
    }

    if (o.particles) {
      keys.forEach((k, i) => {
        if (isPressed(marks[i]) && !isPressed(previous[i])) this.particles.burst(k.x, top - 2, k.w, this.markColor(marks[i], o))
      })
      this.particles.draw(ctx, dt)
    }
  }

  private noteColor(pitch: number, left: boolean, o: Settings) {
    const base = left ? o.leftColor : o.accent
    return this.keys[pitch - LOWEST].black ? shade(base, 0.65) : base
  }

  private drawNotes({ song, time, options: o, isActive }: Frame, top: number) {
    const pps = top / o.visibleSeconds
    for (const n of song!.notes) {
      if (n.start > time + o.visibleSeconds) break
      if (n.end < time) continue
      const active = isActive(n)
      const color =
        n.state === 'hit' ? COLORS.ok : n.state === 'miss' ? COLORS.miss : this.noteColor(n.pitch, n.hand === 'L', o)
      // quieter notes are drawn fainter
      const loudness = o.showDynamics ? 0.5 + 0.5 * Math.min(1, n.velocity / 0.85) : 1
      this.ctx.globalAlpha = (active ? 1 : 0.22) * loudness
      this.drawBar(n.pitch, top - (n.end - time) * pps, top - (n.start - time) * pps, color, active && n.start <= time, active, o, top)
    }
    this.ctx.globalAlpha = 1
  }

  // red bands over the parts that went wrong in recent runs
  private drawHeat(heat: Float32Array, time: number, o: Settings, top: number) {
    const pps = top / o.visibleSeconds
    const first = Math.max(0, Math.floor(time / BUCKET))
    const last = Math.min(heat.length - 1, Math.ceil((time + o.visibleSeconds) / BUCKET))
    for (let i = first; i <= last; i++) {
      if (heat[i] < 0.15) continue
      const yBottom = top - (i * BUCKET - time) * pps
      this.ctx.fillStyle = `rgba(255, 77, 77, ${heat[i] * 0.13})`
      this.ctx.fillRect(0, yBottom - BUCKET * pps, this.width, BUCKET * pps)
    }
  }

  // sustain pedal as a falling lane at the left edge
  private drawPedalLane(pedal: [number, number][], time: number, o: Settings, top: number) {
    const pps = top / o.visibleSeconds
    this.ctx.fillStyle = PEDAL_COLOR
    for (const [down, up] of pedal) {
      if (up < time || down > time + o.visibleSeconds) continue
      const yBottom = top - (down - time) * pps
      const yTop = top - (up - time) * pps
      this.ctx.globalAlpha = 0.75
      this.ctx.beginPath()
      this.ctx.roundRect(2, yTop, 5, yBottom - yTop - 2, 2)
      this.ctx.fill()
    }
    this.ctx.globalAlpha = 1
  }

  private drawPedalIndicator(down: boolean, top: number) {
    const { ctx } = this
    ctx.font = '700 10px system-ui'
    ctx.textAlign = 'left'
    ctx.globalAlpha = down ? 1 : 0.35
    ctx.fillStyle = down ? PEDAL_COLOR : '#3a3f4b'
    ctx.beginPath()
    ctx.roundRect(10, top - 22, 34, 16, 8)
    ctx.fill()
    ctx.fillStyle = down ? '#1a1200' : '#c3c8d2'
    ctx.fillText('PED', 16, top - 10.5)
    ctx.globalAlpha = 1
  }

  // played notes rise from the keyboard
  private drawTrail(trail: TrailNote[], o: Settings, top: number) {
    const now = performance.now() / 1000
    const pps = top / o.visibleSeconds
    for (const n of trail) {
      const color = this.noteColor(n.pitch, n.pitch < o.splitPoint, o)
      this.drawBar(n.pitch, top - (now - n.start) * pps, top - (now - (n.end ?? now)) * pps, color, n.end === undefined, true, o, top)
    }
  }

  private drawBar(pitch: number, yTop: number, yBottom: number, color: string, glow: boolean, label: boolean, o: Settings, top: number) {
    const { ctx } = this
    const k = this.keys[pitch - LOWEST]
    ctx.shadowColor = color
    ctx.shadowBlur = o.glow && glow ? 18 : 0
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(k.x + 1, yTop, k.w - 2, Math.max(4, yBottom - yTop), 4)
    ctx.fill()
    ctx.shadowBlur = 0
    if (label && o.noteLabels !== 'off' && yBottom - yTop > 18) {
      const text = noteName(pitch, o.naming, o.noteLabels === 'nameOctave')
      this.label(text, k.x + k.w / 2, Math.min(yBottom, top) - 6, k.w - 4, Math.min(12, k.w * 0.45), readableText(color))
    }
  }

  private drawKeyboard(o: Settings, top: number) {
    const { ctx, marks } = this
    const h = this.keyboardHeight
    const blackH = h * BLACK_HEIGHT
    ctx.textAlign = 'center'

    this.keys.forEach((k, i) => {
      if (k.black) return
      const mark = marks[i]
      const color = isPressed(mark) ? this.markColor(mark, o) : COLORS.white
      ctx.fillStyle = color
      ctx.fillRect(k.x, top, k.w, h)
      ctx.fillStyle = COLORS.gap
      ctx.fillRect(Math.round(k.x), top, 1, h)
      if (mark === 'hint') this.dot(k.x + k.w / 2, top + h - 24, k.w * 0.22, o.accent)
      const isC = k.pitch % 12 === 0
      if (o.keyLabels === 'white' || o.keyLabels === 'all' || (o.keyLabels === 'c' && isC)) {
        const textColor = isPressed(mark) ? readableText(color) : COLORS.label
        this.label(noteName(k.pitch, o.naming, isC), k.x + k.w / 2, top + h - 6, k.w - 2, Math.min(11, k.w * 0.4), textColor)
      }
    })

    this.keys.forEach((k, i) => {
      if (!k.black) return
      const mark = marks[i]
      const color = isPressed(mark) ? this.markColor(mark, o) : COLORS.black
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(k.x, top - 1, k.w, blackH, [0, 0, 3, 3])
      ctx.fill()
      if (mark === 'hint') this.dot(k.x + k.w / 2, top + blackH * 0.55, k.w * 0.3, o.accent)
      if (o.keyLabels === 'all') {
        const textColor = isPressed(mark) ? readableText(color) : COLORS.blackLabel
        this.label(noteName(k.pitch, o.naming, false), k.x + k.w / 2, top + blackH - 6, k.w - 1, Math.min(10, k.w * 0.45), textColor)
      }
    })
  }

  private label(text: string, x: number, y: number, maxWidth: number, size: number, color: string) {
    const { ctx } = this
    if (size < 7) return
    ctx.font = `600 ${Math.round(size)}px system-ui`
    if (ctx.measureText(text).width > maxWidth) return
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }

  private dot(x: number, y: number, r: number, color: string) {
    this.ctx.fillStyle = color
    this.ctx.beginPath()
    this.ctx.arc(x, y, Math.max(3, r), 0, Math.PI * 2)
    this.ctx.fill()
  }
}
