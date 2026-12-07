import * as Tone from 'tone'

// Salamander grand piano samples; a plain synth is used until they are loaded (or if offline)
const urls: Record<string, string> = { A0: 'A0.mp3', C8: 'C8.mp3' }
for (let octave = 1; octave <= 7; octave++) {
  for (const n of ['C', 'D#', 'F#', 'A']) urls[n + octave] = `${n.replace('#', 's')}${octave}.mp3`
}

const synth = new Tone.PolySynth(Tone.Synth).toDestination()
synth.volume.value = -12

let samplerReady = false
const sampler = new Tone.Sampler({
  urls,
  baseUrl: 'https://tonejs.github.io/audio/salamander/',
  release: 1,
  onload: () => (samplerReady = true),
}).toDestination()

const toName = (pitch: number) => Tone.Frequency(pitch, 'midi').toNote()

export async function unlockAudio() {
  if (Tone.getContext().state !== 'running') await Tone.start()
}

export function noteOn(pitch: number, velocity = 0.7) {
  ;(samplerReady ? sampler : synth).triggerAttack(toName(pitch), Tone.now(), velocity)
}

export function noteOff(pitch: number) {
  synth.triggerRelease(toName(pitch), Tone.now())
  if (samplerReady) sampler.triggerRelease(toName(pitch), Tone.now())
}

export function playNote(pitch: number, duration: number, velocity: number) {
  ;(samplerReady ? sampler : synth).triggerAttackRelease(toName(pitch), duration, Tone.now(), velocity)
}

export function stopAll() {
  synth.releaseAll()
  sampler.releaseAll()
}
