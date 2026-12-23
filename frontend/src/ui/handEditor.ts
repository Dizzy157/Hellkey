import type { Hand, Note, Song } from '../midi/song'
import type { Box, Renderer } from './renderer'

export type Tool = 'swap' | Hand

interface EditorHost {
  renderer: Renderer
  song: () => Song | null
  time: () => number
  visibleSeconds: () => number
  changed: () => void
}

const CLICK = 6 // pixels a finger or mouse may move and still count as a click

// moves notes between the hands: click one, or drag a box over many
export class HandEditor {
  active = false
  tool: Tool = 'swap'
  private from: { id: number; x: number; y: number } | null = null
  private box: Box | null = null
  private history: { note: Note; hand: Hand }[][] = []

  constructor(private host: EditorHost) {}

  get selection() {
    return this.box && this.isDrag(this.box) ? this.box : null
  }

  get canUndo() {
    return this.history.length > 0
  }

  start() {
    this.active = true
    this.history = []
  }

  stop() {
    this.active = false
    this.cancel()
  }

  private isDrag = (b: Box) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > CLICK

  down(id: number, x: number, y: number) {
    if (this.from) return // second finger
    this.from = { id, x, y }
    this.box = { x0: x, y0: y, x1: x, y1: y }
  }

  move(id: number, x: number, y: number) {
    if (this.from?.id === id && this.box) this.box = { ...this.box, x1: x, y1: y }
  }

  up(id: number) {
    const song = this.host.song()
    if (this.from?.id !== id || !this.box) return
    const drag = this.isDrag(this.box)
    const { x0, y0 } = this.box
    const box = drag ? this.box : { x0: x0 - 3, y0: y0 - 3, x1: x0 + 3, y1: y0 + 3 }
    this.cancel()
    if (song) this.apply(this.host.renderer.notesIn(box, song, this.host.time(), this.host.visibleSeconds(), !drag))
  }

  cancel() {
    this.from = null
    this.box = null
  }

  private apply(notes: Note[]) {
    const target = (n: Note): Hand => (this.tool === 'swap' ? (n.hand === 'L' ? 'R' : 'L') : this.tool)
    const changes = notes.filter(n => target(n) !== n.hand)
    if (!changes.length) return
    this.history.push(changes.map(note => ({ note, hand: note.hand })))
    changes.forEach(n => (n.hand = target(n)))
    this.host.changed()
  }

  undo() {
    const last = this.history.pop()
    if (!last) return
    last.forEach(({ note, hand }) => (note.hand = hand))
    this.host.changed()
  }
}
