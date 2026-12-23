import { Midi } from '@tonejs/midi'

export const LOWEST = 21 // A0
export const HIGHEST = 108 // C8
const CHORD_TOLERANCE = 0.03

export type Hand = 'L' | 'R'

export interface Note {
  pitch: number
  start: number
  end: number
  velocity: number
  track: number
  index: number // position within the MIDI track
  channel: number
  hand: Hand
  state?: 'hit' | 'miss'
}

// notes that start together and must be held together in wait mode
export interface Step {
  time: number
  pitches: number[]
  notes: Note[]
}

export interface Song {
  name: string
  tracks: string[]
  notes: Note[]
  pedal: [number, number][] // sustain pedal (CC 64) down intervals
  duration: number
}

export function parseMidi(data: ArrayBuffer, name: string): Song {
  const midi = new Midi(data)
  const notes: Note[] = []
  midi.tracks.forEach((track, index) => {
    if (track.instrument.percussion) return
    for (const [position, n] of track.notes.entries()) {
      if (n.midi < LOWEST || n.midi > HIGHEST) continue
      notes.push({
        pitch: n.midi,
        start: n.time,
        end: n.time + Math.max(n.duration, 0.05),
        velocity: n.velocity,
        track: index,
        index: position,
        channel: track.channel,
        hand: n.midi < 60 ? 'L' : 'R', // refined by assignHands
      })
    }
  })
  if (!notes.length) throw new Error('no playable notes')
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const duration = notes.reduce((max, n) => Math.max(max, n.end), 0)
  return { name, tracks: midi.tracks.map(t => t.name), notes, pedal: pedalIntervals(midi), duration }
}

// CC 64 from all tracks merged: down while any track holds the pedal
function pedalIntervals(midi: Midi): [number, number][] {
  const events = midi.tracks
    .flatMap((track, index) => (track.controlChanges[64] ?? []).map(cc => ({ time: cc.time, down: cc.value >= 0.5, track: index })))
    .sort((a, b) => a.time - b.time)
  const holding = new Set<number>()
  const intervals: [number, number][] = []
  let since: number | null = null
  for (const event of events) {
    if (event.down) holding.add(event.track)
    else holding.delete(event.track)
    if (holding.size && since === null) since = event.time
    if (!holding.size && since !== null) {
      if (event.time > since) intervals.push([since, event.time])
      since = null
    }
  }
  if (since !== null) intervals.push([since, midi.duration])
  return intervals
}

export const pedalAt = (pedal: [number, number][], time: number) => pedal.some(([a, b]) => a <= time && time < b)

// with the pedal down at release the string keeps ringing until the pedal is lifted
export function soundEnd(note: Note, pedal: [number, number][]) {
  const held = pedal.find(([a, b]) => a <= note.end && note.end < b)
  return held ? Math.max(note.end, held[1]) : note.end
}

export function buildSteps(notes: Note[]): Step[] {
  const steps: Step[] = []
  for (const note of notes) {
    const last = steps[steps.length - 1]
    if (last && note.start - last.time <= CHORD_TOLERANCE) {
      last.notes.push(note)
      if (!last.pitches.includes(note.pitch)) last.pitches.push(note.pitch)
    } else {
      steps.push({ time: note.start, pitches: [note.pitch], notes: [note] })
    }
  }
  return steps
}
