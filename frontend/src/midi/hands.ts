import { Midi } from '@tonejs/midi'
import type { Hand, Note, Song } from './song'

export type HandAssign = 'auto' | 'position' | 'split'

const LEFT_NAME = /left|links|\blh\b|bass/i
const RIGHT_NAME = /right|rechts|\brh\b|treble|melod/i
// tracks written by the hand editor; their split is final
const EDITED: Record<Hand, string> = { L: 'Left (edited)', R: 'Right (edited)' }
const CHORD_TOLERANCE = 0.03
const COMFORT_SPAN = 12 // an octave is easy
const MAX_SPAN = 16 // a tenth is the limit
const MAX_NOTES = 5

export function assignHands(song: Song, assign: HandAssign, split: number) {
  if (song.tracks.includes(EDITED.L) || song.tracks.includes(EDITED.R)) {
    for (const n of song.notes) n.hand = song.tracks[n.track] === EDITED.L ? 'L' : 'R'
    return
  }
  if (assign === 'split') {
    for (const n of song.notes) n.hand = n.pitch < split ? 'L' : 'R'
    return
  }
  // tracks are often split by pitch instead of by hand: only trust them if the result is playable
  if (assign === 'auto' && assignByParts(song, split) && unplayableRatio(song) < 0.02) return
  assignByPosition(song)
}

// parts = tracks, or channels for single-track files; false if there is only one part
function assignByParts(song: Song, split: number) {
  const byTrack = new Set(song.notes.map(n => n.track)).size > 1
  const groups = new Map<number, Note[]>()
  for (const n of song.notes) {
    const id = byTrack ? n.track : n.channel
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(n)
  }
  if (groups.size < 2) return false

  const parts = [...groups].map(([id, notes]) => ({
    notes,
    name: byTrack ? song.tracks[id] ?? '' : '',
    average: average(notes.map(n => n.pitch)),
  }))
  const lowest = parts.reduce((a, b) => (a.average <= b.average ? a : b))

  for (const part of parts) {
    let hand: Hand
    if (LEFT_NAME.test(part.name)) hand = 'L'
    else if (RIGHT_NAME.test(part.name)) hand = 'R'
    else if (parts.length === 2) hand = part === lowest ? 'L' : 'R'
    else hand = part.average < split ? 'L' : 'R'
    part.notes.forEach(n => (n.hand = hand))
  }
  return true
}

// walks the song chord by chord; held = notes of earlier chords that are still down
function eachChord(song: Song, visit: (chord: Note[], held: Note[]) => void) {
  const notes = song.notes
  let sounding: Note[] = []
  for (let i = 0; i < notes.length; ) {
    const time = notes[i].start
    const chord: Note[] = []
    while (i < notes.length && notes[i].start - time <= CHORD_TOLERANCE) chord.push(notes[i++])
    chord.sort((a, b) => a.pitch - b.pitch)
    // a key that is struck again must have been released (MIDI notes often overlap a little)
    const struck = new Set(chord.map(n => n.pitch))
    sounding = sounding.filter(n => n.end > time + 0.05 && !struck.has(n.pitch))
    visit(chord, sounding)
    sounding.push(...chord)
  }
}

function unplayableRatio(song: Song) {
  let chords = 0
  let unplayable = 0
  eachChord(song, (chord, held) => {
    chords++
    for (const hand of ['L', 'R'] as const) {
      const pitches = [...chord, ...held].filter(n => n.hand === hand).map(n => n.pitch)
      if (pitches.length && (Math.max(...pitches) - Math.min(...pitches) > MAX_SPAN || pitches.length > MAX_NOTES)) {
        unplayable++
        break
      }
    }
  })
  return chords ? unplayable / chords : 0
}

// For every chord, try each low/high split and pick the one that is physically
// playable (span, note count, notes still held) and closest to where each hand is.
function assignByPosition(song: Song) {
  const sorted = song.notes.map(n => n.pitch).sort((a, b) => a - b)
  const center = { L: sorted[Math.floor(sorted.length * 0.25)], R: sorted[Math.floor(sorted.length * 0.75)] }

  eachChord(song, (chord, held) => {
    const heldL = held.filter(n => n.hand === 'L').map(n => n.pitch)
    const heldR = held.filter(n => n.hand === 'R').map(n => n.pitch)
    let best = 0
    let bestCost = Infinity
    for (let s = 0; s <= chord.length; s++) {
      const left = chord.slice(0, s).map(n => n.pitch)
      const right = chord.slice(s).map(n => n.pitch)
      let cost = handCost(left, heldL, center.L) + handCost(right, heldR, center.R)
      if (left.length && heldR.length && Math.max(...left) > Math.min(...heldR)) cost += 50
      if (right.length && heldL.length && Math.min(...right) < Math.max(...heldL)) cost += 50
      if (cost < bestCost) {
        best = s
        bestCost = cost
      }
    }
    chord.forEach((n, index) => (n.hand = index < best ? 'L' : 'R'))
    if (best > 0) center.L = center.L * 0.6 + average(chord.slice(0, best).map(n => n.pitch)) * 0.4
    if (best < chord.length) center.R = center.R * 0.6 + average(chord.slice(best).map(n => n.pitch)) * 0.4
  })
}

function handCost(pitches: number[], held: number[], center: number) {
  if (!pitches.length) return 0
  const all = [...pitches, ...held]
  const span = Math.max(...all) - Math.min(...all)
  // every note pays its own distance, so one far-away note can't hide in an average
  let cost = pitches.reduce((sum, p) => sum + Math.abs(p - center), 0)
  if (span > COMFORT_SPAN) cost += (span - COMFORT_SPAN) * 6
  if (span > MAX_SPAN) cost += 100
  if (all.length > MAX_NOTES) cost += 100
  return cost
}

const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

// the same MIDI with one track per hand; `data` must be what `song` was parsed from
export function writeHands(data: ArrayBuffer, song: Song): ArrayBuffer {
  const source = new Midi(data)
  const hands = new Map(song.notes.map(n => [`${n.track}:${n.index}`, n.hand]))
  const result = new Midi()
  result.header.fromJSON(source.header.toJSON())
  const tracks = { R: result.addTrack(), L: result.addTrack() }
  for (const hand of ['R', 'L'] as const) {
    tracks[hand].name = EDITED[hand]
    tracks[hand].channel = hand === 'R' ? 0 : 1
  }
  source.tracks.forEach((track, t) => {
    if (track.instrument.percussion) return
    track.notes.forEach((n, i) => {
      const hand = hands.get(`${t}:${i}`)
      // ticks instead of seconds, so the timing stays exact
      if (hand) tracks[hand].addNote({ midi: n.midi, ticks: n.ticks, durationTicks: n.durationTicks, velocity: n.velocity })
    })
    for (const cc of track.controlChanges[64] ?? []) tracks.R.addCC({ number: 64, ticks: cc.ticks, value: cc.value })
  })
  return result.toArray().slice().buffer as ArrayBuffer
}
