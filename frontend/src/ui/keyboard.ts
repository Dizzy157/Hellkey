import { LOWEST, HIGHEST } from '../midi/song'

export interface KeyRect {
  pitch: number
  x: number
  w: number
  black: boolean
}

export const BLACK_HEIGHT = 0.62

export const isBlack = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12)

const whitesBetween = (from: number, to: number) => {
  let count = 0
  for (let p = from; p <= to; p++) if (!isBlack(p)) count++
  return count
}

// index = pitch - LOWEST; black keys sit centred on the gap between two white keys.
// low..high (white keys) fill the width, the other keys lie outside the canvas.
export function layoutKeys(width: number, low = LOWEST, high = HIGHEST): KeyRect[] {
  const whiteWidth = width / whitesBetween(low, high)
  const blackWidth = whiteWidth * 0.6
  const keys: KeyRect[] = []
  let white = -whitesBetween(LOWEST, low - 1)
  for (let pitch = LOWEST; pitch <= HIGHEST; pitch++) {
    if (isBlack(pitch)) keys.push({ pitch, x: white * whiteWidth - blackWidth / 2, w: blackWidth, black: true })
    else keys.push({ pitch, x: white++ * whiteWidth, w: whiteWidth, black: false })
  }
  return keys
}

export function keyAt(keys: KeyRect[], x: number, y: number, top: number, height: number): number | null {
  if (y < top || y > top + height) return null
  const inside = (k: KeyRect) => x >= k.x && x < k.x + k.w
  if (y < top + height * BLACK_HEIGHT) {
    const black = keys.find(k => k.black && inside(k))
    if (black) return black.pitch
  }
  return keys.find(k => !k.black && inside(k))?.pitch ?? null
}

// visible range around the given notes: at least two octaves, edges on white keys
export function fitRange(pitches: number[]): [number, number] {
  if (!pitches.length) return [48, 84] // C3-C6 for free play
  let low = Math.max(LOWEST, Math.min(...pitches) - 1)
  let high = Math.min(HIGHEST, Math.max(...pitches) + 1)
  while (high - low < 24) {
    if (low > LOWEST) low--
    if (high < HIGHEST && high - low < 24) high++
  }
  while (isBlack(low)) low--
  while (isBlack(high)) high++
  return [low, high]
}
