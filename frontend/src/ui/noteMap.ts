import type { Note, Song } from '../midi/song'

// compact piano roll of a whole song (timeline and library thumbnails)
export function drawNoteMap(
  ctx: CanvasRenderingContext2D,
  song: Song,
  width: number,
  height: number,
  color: (note: Note) => string,
  alpha: (note: Note) => number = () => 0.9,
) {
  let low = 127
  let high = 0
  for (const n of song.notes) {
    low = Math.min(low, n.pitch)
    high = Math.max(high, n.pitch)
  }
  const pad = Math.max(2, height * 0.08)
  const range = Math.max(12, high - low)
  const bar = Math.max(1.5, Math.min(3, (height - 2 * pad) / range))
  for (const n of song.notes) {
    ctx.globalAlpha = alpha(n)
    ctx.fillStyle = color(n)
    const y = pad + (1 - (n.pitch - low) / range) * (height - 2 * pad - bar)
    ctx.fillRect((n.start / song.duration) * width, y, Math.max(1.5, ((n.end - n.start) / song.duration) * width), bar)
  }
  ctx.globalAlpha = 1
}
