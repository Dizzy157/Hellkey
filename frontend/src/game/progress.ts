import type { HandFilter, Loop } from './player'

// one practice pass (whole song, one loop pass, or a stopped attempt)
export interface Run {
  at: number
  mode: 'wait' | 'timing'
  hands: HandFilter
  tempo: number // percent
  from: number // song seconds covered
  to: number
  complete: boolean
  loop: boolean
  accuracy: number // 0..1
  hits: number
  misses: number
  wrong: number
  seconds: number // real time spent playing
  errors: number[] // song times of wrong or missed notes
  slow: number[] // song times where the wait mode waited long
}

export const BUCKET = 0.5 // seconds per heat map cell
const RECENT_RUNS = 15

// 0..1 per bucket: how often things went wrong there in recent runs
export function heatMap(runs: Run[], duration: number) {
  const size = Math.ceil(duration / BUCKET) + 1
  const errors = new Float32Array(size)
  const attempts = new Float32Array(size)
  for (const run of runs.slice(-RECENT_RUNS)) {
    for (let i = Math.floor(run.from / BUCKET); i <= Math.min(size - 1, Math.floor(run.to / BUCKET)); i++) attempts[i]++
    for (const t of run.errors) errors[Math.min(size - 1, Math.floor(t / BUCKET))] += 1
    for (const t of run.slow) errors[Math.min(size - 1, Math.floor(t / BUCKET))] += 0.5
  }
  const raw = errors.map((e, i) => (attempts[i] ? Math.min(1, e / attempts[i] / 1.5) : 0))
  // light smoothing so single cells become readable areas
  return raw.map((v, i) => Math.max(v, 0.5 * (raw[i - 1] ?? 0), 0.5 * (raw[i + 1] ?? 0)))
}

// window of `length` seconds with the most trouble, or null if everything is fine
export function hardestSection(heat: Float32Array, length = 8): Loop | null {
  const width = Math.round(length / BUCKET)
  let best = -1
  let bestSum = 0
  let sum = 0
  for (let i = 0; i < heat.length; i++) {
    sum += heat[i] - (i >= width ? heat[i - width] : 0)
    if (sum > bestSum) {
      bestSum = sum
      best = i
    }
  }
  if (bestSum < 0.6) return null
  const start = Math.max(0, (best - width + 1) * BUCKET)
  return { start, end: start + length }
}

export const bestAccuracy = (runs: Run[] = []) =>
  runs.filter(r => r.complete).reduce((best, r) => Math.max(best, r.accuracy), -1)

export const scoreClass = (accuracy: number) => (accuracy >= 0.9 ? 'good' : accuracy >= 0.7 ? 'ok' : 'low')
