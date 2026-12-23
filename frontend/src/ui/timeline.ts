import type { Note, Song } from '../midi/song'
import { drawNoteMap } from './noteMap'
import type { Loop } from '../game/player'
import type { Settings } from './settings'
import { withAlpha } from './theme'
import { BUCKET } from '../game/progress'

interface TimelineActions {
  seek: (time: number) => void
  loop: (loop: Loop | null) => void
}

export interface TimelineFrame {
  song: Song
  time: number
  loop: Loop | null
  isActive: (note: Note) => boolean
  options: Settings
  heat: Float32Array | null // difficult parts, see progress.ts
}

// click/drag = seek, shift+drag = mark loop
export class Timeline {
  private ctx: CanvasRenderingContext2D
  private map = document.createElement('canvas') // cached mini piano roll
  private mapKey = ''
  private mapSong: Song | null = null
  private width = 0
  private height = 0
  private duration = 0
  private drag: { loop: boolean; from: number } | null = null

  constructor(private canvas: HTMLCanvasElement, actions: TimelineActions) {
    this.ctx = canvas.getContext('2d')!
    new ResizeObserver(() => this.resize()).observe(canvas)

    canvas.addEventListener('pointerdown', e => {
      if (!this.duration) return
      canvas.setPointerCapture(e.pointerId)
      const time = this.timeAt(e.offsetX)
      this.drag = { loop: e.shiftKey, from: time }
      if (!e.shiftKey) actions.seek(time)
    })
    canvas.addEventListener('pointermove', e => {
      if (!this.drag) return
      const time = this.timeAt(e.offsetX)
      if (!this.drag.loop) actions.seek(time)
      else actions.loop({ start: Math.min(this.drag.from, time), end: Math.max(this.drag.from, time) })
    })
    canvas.addEventListener('pointerup', e => {
      if (this.drag?.loop && Math.abs(this.timeAt(e.offsetX) - this.drag.from) < 0.25) actions.loop(null)
      this.drag = null
    })
  }

  // redraw the mini map (hands were edited)
  invalidate() {
    this.mapKey = ''
  }

  private timeAt(x: number) {
    return Math.min(Math.max(x / this.width, 0), 1) * this.duration
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    this.canvas.width = this.map.width = Math.round(rect.width * dpr)
    this.canvas.height = this.map.height = Math.round(rect.height * dpr)
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.width = rect.width
    this.height = rect.height
    this.mapKey = ''
  }

  draw({ song, time, loop, isActive, options: o, heat }: TimelineFrame) {
    const { ctx, width, height } = this
    this.duration = song.duration
    if (!width || !height) return // not laid out yet
    const key = [o.hands, o.handAssign, o.splitPoint, o.accent, o.leftColor, o.showPedal, width].join('|')
    if (key !== this.mapKey || song !== this.mapSong) this.renderMap(song, isActive, o, key)

    const x = (t: number) => (t / song.duration) * width
    ctx.fillStyle = '#1f232c'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(this.map, 0, 0, width, height)

    if (heat && o.showHeat) {
      const cell = (BUCKET / song.duration) * width
      heat.forEach((value, i) => {
        if (value < 0.05) return
        ctx.fillStyle = `rgba(255, 77, 77, ${value * 0.22})`
        ctx.fillRect(i * cell, 0, cell + 0.5, height)
        ctx.fillStyle = `rgba(255, 77, 77, ${0.35 + value * 0.65})`
        ctx.fillRect(i * cell, height - 4, cell + 0.5, 4)
      })
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
    ctx.fillRect(0, 0, x(Math.max(0, time)), height)

    if (loop) {
      ctx.fillStyle = withAlpha(o.accent, 0.25)
      ctx.fillRect(x(loop.start), 0, x(loop.end) - x(loop.start), height)
      ctx.fillStyle = o.accent
      ctx.fillRect(x(loop.start) - 1, 0, 2, height)
      ctx.fillRect(x(loop.end) - 1, 0, 2, height)
    }

    ctx.fillStyle = '#fff'
    ctx.fillRect(x(Math.max(0, time)) - 1, 0, 2, height)
  }

  private renderMap(song: Song, isActive: (note: Note) => boolean, o: Settings, key: string) {
    const c = this.map.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, this.width, this.height)
    drawNoteMap(c, song, this.width, this.height, n => (n.hand === 'L' ? o.leftColor : o.accent), n => (isActive(n) ? 0.9 : 0.25))
    if (o.showPedal) {
      c.fillStyle = 'rgba(255, 176, 32, 0.8)'
      for (const [down, up] of song.pedal) c.fillRect((down / song.duration) * this.width, 0, ((up - down) / song.duration) * this.width, 2)
    }
    this.mapKey = key
    this.mapSong = song
  }
}
