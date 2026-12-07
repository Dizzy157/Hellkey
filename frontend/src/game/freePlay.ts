// notes played without a song; they rise from the keyboard like a reversed piano roll
export interface TrailNote {
  pitch: number
  start: number
  end?: number
}

const now = () => performance.now() / 1000

export class FreePlay {
  notes: TrailNote[] = []

  press(pitch: number) {
    this.notes.push({ pitch, start: now() })
  }

  release(pitch: number) {
    const note = this.notes.findLast(n => n.pitch === pitch && n.end === undefined)
    if (note) note.end = now()
  }

  prune(maxAge: number) {
    const t = now()
    this.notes = this.notes.filter(n => n.end === undefined || t - n.end < maxAge)
  }
}
