import * as Tone from 'tone'

// Salamander grand piano samples, shipped with the app (public/piano)
const urls: Record<string, string> = { A0: 'A0.mp3', C8: 'C8.mp3' }
for (let octave = 1; octave <= 7; octave++) {
  for (const n of ['C', 'D#', 'F#', 'A']) urls[n + octave] = `${n.replace('#', 's')}${octave}.mp3`
}

const sampler = new Tone.Sampler({
  urls,
  baseUrl: `${import.meta.env.BASE_URL}piano/`,
  release: 1,
  onerror: error => console.error('piano samples failed to load', error),
}).toDestination()

const toName = (pitch: number) => Tone.Frequency(pitch, 'midi').toNote()

export async function unlockAudio() {
  if (Tone.getContext().state !== 'running') await Tone.start()
}

// silent until the samples are loaded (well under a second, they are local)
export function noteOn(pitch: number, velocity = 0.7) {
  if (sampler.loaded) sampler.triggerAttack(toName(pitch), Tone.now(), velocity)
}

export function noteOff(pitch: number) {
  if (sampler.loaded) sampler.triggerRelease(toName(pitch), Tone.now())
}

export function playNote(pitch: number, duration: number, velocity: number) {
  if (sampler.loaded) sampler.triggerAttackRelease(toName(pitch), duration, Tone.now(), velocity)
}

export function stopAll() {
  sampler.releaseAll()
}
