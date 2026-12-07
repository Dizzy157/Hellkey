import { buildSteps, type Hand, type Note, type Song, type Step } from '../midi/song'
import type { Input, Press } from '../midi/input'
import type { KeyMark } from '../ui/renderer'
import type { Run } from './progress'

export type Mode = 'wait' | 'timing' | 'listen'
export type HandFilter = 'both' | 'left' | 'right'
export interface Loop {
  start: number
  end: number
}

const LEAD_IN = 2
const HIT_WINDOW = 0.15
const LOOP_PREROLL = 1
const SLOW_WAIT = 2.5 // seconds of waiting at one step that count as "hesitated"
const MIN_JUDGED = 4 // shorter attempts are not saved

const indexFrom = <T>(items: T[], test: (item: T) => boolean) => {
  const index = items.findIndex(test)
  return index < 0 ? items.length : index
}
const round1 = (t: number) => Math.round(t * 10) / 10

interface RunState {
  mode: 'wait' | 'timing'
  hands: HandFilter
  tempo: number
  from: number
  seconds: number
  steps: number
  cleanSteps: number
  stepHadError: boolean
  waitStart: number | null
  errors: number[]
  slow: number[]
}

export class Player {
  song: Song | null = null
  mode: Mode = 'wait'
  hands: HandFilter = 'both'
  accompaniment = true
  tempo = 1
  splitPoint = 60
  time = 0
  playing = false
  steps: Step[] = []
  stepIndex = 0
  stats = { hits: 0, misses: 0, wrong: 0 }
  loop: Loop | null = null
  onJump: () => void = () => {}
  onSound: (note: Note, quiet: boolean) => void = () => {}
  onRunEnd: (run: Run) => void = () => {}
  private active: Note[] = []
  private missCursor = 0
  private soundCursor = 0
  private sounding = new Map<number, Hand>()
  private run: RunState | null = null
  private origin = 0 // where the current attempt started

  constructor(private input: Input) {}

  isActive = (note: Note) => this.hands === 'both' || (this.hands === 'left') === (note.hand === 'L')

  get step(): Step | undefined {
    return this.steps[this.stepIndex]
  }

  get waiting() {
    const step = this.step
    return this.mode === 'wait' && this.playing && !!step && this.time >= step.time
  }

  get finished() {
    return !!this.song && this.time >= this.song.duration
  }

  // live accuracy of the current attempt, null if nothing was judged yet
  get accuracy() {
    return this.run ? this.accuracyOf(this.run) : null
  }

  private accuracyOf(run: RunState) {
    if (run.mode === 'wait') return run.steps ? run.cleanSteps / run.steps : null
    const { hits, misses, wrong } = this.stats
    return hits + misses + wrong ? hits / (hits + misses + wrong) : null
  }

  load(song: Song | null) {
    this.run = null
    this.song = song
    this.loop = null
    this.prepare()
  }

  // call after hands, mode or hand assignment changed
  prepare() {
    this.active = this.song?.notes.filter(this.isActive) ?? []
    this.steps = buildSteps(this.active)
    this.restart()
  }

  restart() {
    this.playing = false
    this.stats = { hits: 0, misses: 0, wrong: 0 }
    this.song?.notes.forEach(n => (n.state = undefined))
    this.seek(this.loop?.start ?? 0, this.loop ? LOOP_PREROLL : LEAD_IN)
  }

  // cursors start at `target`; preroll shows the notes before it without judging or playing them
  seek(target: number, preroll = 0) {
    if (!this.song) return
    this.endRun()
    const t = Math.min(Math.max(target, 0), this.song.duration)
    this.origin = t
    this.time = t - preroll
    this.stepIndex = indexFrom(this.steps, s => s.time >= t - 0.001)
    this.soundCursor = indexFrom(this.song.notes, n => n.start >= t - 0.001)
    this.missCursor = indexFrom(this.active, n => n.start >= t - 0.001)
    for (const n of this.song.notes) if (n.start >= t - 0.001) n.state = undefined
    this.sounding.clear()
    // keys already held must be pressed again to count
    for (const press of this.input.held.values()) press.used = true
  }

  toggle() {
    if (!this.song) return
    if (this.finished) this.restart()
    this.playing = !this.playing
  }

  update(dt: number) {
    if (!this.song || !this.playing) return
    if (this.mode !== 'listen' && !this.run) this.beginRun()
    if (this.run) this.run.seconds += dt

    const delta = dt * this.tempo
    if (this.mode === 'wait') this.advanceWait(delta)
    else this.time += delta
    if (this.mode === 'timing') this.judgeMisses()

    if (this.loop && this.time >= this.loop.end) {
      this.endRun(true)
      this.seek(this.loop.start, LOOP_PREROLL)
      this.onJump()
      return
    }
    this.triggerSounds()
    this.updateSounding()
    if (this.time > this.song.duration + 0.5) {
      this.playing = false
      this.endRun(true)
    }
  }

  private beginRun() {
    this.stats = { hits: 0, misses: 0, wrong: 0 }
    this.run = {
      mode: this.mode as RunState['mode'],
      hands: this.hands,
      tempo: Math.round(this.tempo * 100),
      from: this.origin,
      seconds: 0,
      steps: 0,
      cleanSteps: 0,
      stepHadError: false,
      waitStart: null,
      errors: [],
      slow: [],
    }
  }

  // reports the attempt; complete = reached the end of the song or of the loop
  endRun(complete = false) {
    const run = this.run
    this.run = null
    if (!run || !this.song) return
    const { hits, misses, wrong } = this.stats
    const judged = run.mode === 'wait' ? run.steps : hits + misses + wrong
    if (judged < MIN_JUDGED) return
    const end = complete ? (this.loop?.end ?? this.song.duration) : this.time
    this.onRunEnd({
      at: Date.now(),
      mode: run.mode,
      hands: run.hands,
      tempo: run.tempo,
      from: round1(run.from),
      to: round1(Math.min(this.song.duration, Math.max(run.from, end))),
      complete,
      loop: !!this.loop,
      accuracy: this.accuracyOf(run) ?? 0,
      hits,
      misses,
      wrong,
      seconds: Math.round(run.seconds),
      errors: run.errors.map(round1),
      slow: run.slow.map(round1),
    })
  }

  private advanceWait(delta: number) {
    const step = this.step
    const next = this.time + delta
    if (!step || next < step.time) {
      this.time = next
      return
    }
    this.time = step.time
    const run = this.run
    if (run && run.waitStart === null) run.waitStart = run.seconds

    const held = this.input.held
    const complete = step.pitches.every(p => {
      const press = held.get(p)
      return press && !press.used
    })
    if (!complete) return
    step.pitches.forEach(p => (held.get(p)!.used = true))
    step.notes.forEach(n => (n.state = 'hit'))
    this.stats.hits += step.notes.length
    this.stepIndex++
    if (run) {
      run.steps++
      if (!run.stepHadError) run.cleanSteps++
      if (run.waitStart !== null && run.seconds - run.waitStart > SLOW_WAIT) run.slow.push(step.time)
      run.stepHadError = false
      run.waitStart = null
    }
  }

  private judgeMisses() {
    const notes = this.active
    while (this.missCursor < notes.length && notes[this.missCursor].start < this.time - HIT_WINDOW) {
      const note = notes[this.missCursor++]
      if (!note.state) {
        note.state = 'miss'
        this.stats.misses++
        this.run?.errors.push(note.start)
      }
    }
  }

  // listen mode plays the selected hands, the other hand is quiet accompaniment
  private triggerSounds() {
    const notes = this.song!.notes
    while (this.soundCursor < notes.length && notes[this.soundCursor].start <= this.time) {
      const note = notes[this.soundCursor++]
      if (this.isActive(note)) {
        if (this.mode === 'listen') this.onSound(note, false)
      } else if (this.accompaniment) {
        this.onSound(note, true)
      }
    }
  }

  private updateSounding() {
    this.sounding.clear()
    if (this.mode !== 'listen') return
    for (const n of this.song!.notes) {
      if (n.start > this.time) break
      if (n.end > this.time && (this.isActive(n) || this.accompaniment)) this.sounding.set(n.pitch, n.hand)
    }
  }

  handlePress(pitch: number, press: Press) {
    if (!this.song || !this.playing || this.mode === 'listen') return
    if (this.mode === 'wait') {
      if (this.step?.pitches.includes(pitch)) return
      this.stats.wrong++
      if (this.run) {
        this.run.stepHadError = true
        this.run.errors.push(this.step?.time ?? this.time)
      }
      return
    }
    const notes = this.active
    let best: Note | null = null
    let bestDistance = HIT_WINDOW
    for (let i = this.missCursor; i < notes.length && notes[i].start <= this.time + HIT_WINDOW; i++) {
      const n = notes[i]
      const distance = Math.abs(n.start - this.time)
      if (n.pitch === pitch && !n.state && distance <= bestDistance) {
        best = n
        bestDistance = distance
      }
    }
    if (best) {
      best.state = 'hit'
      this.stats.hits++
      press.mark = 'ok'
    } else {
      this.stats.wrong++
      press.mark = 'bad'
      this.run?.errors.push(this.time)
    }
  }

  keyMark(pitch: number): KeyMark | undefined {
    const press = this.input.held.get(pitch)
    if (!this.song) return press ? (pitch < this.splitPoint ? 'left' : 'right') : undefined
    if (this.mode === 'listen') {
      if (press) return 'held'
      const hand = this.sounding.get(pitch)
      return hand === 'L' ? 'left' : hand === 'R' ? 'right' : undefined
    }
    if (this.mode === 'timing') return press ? press.mark ?? 'held' : undefined
    const required = this.step?.pitches.includes(pitch)
    if (!press) return required ? 'hint' : undefined
    if (required) return press.used ? 'hint' : 'ok'
    return press.used ? 'held' : 'bad'
  }
}
