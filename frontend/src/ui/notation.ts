export type Naming = 'de' | 'en' | 'solfege'

const NAMES: Record<Naming, string[]> = {
  de: ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'Ais', 'H'],
  en: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
  solfege: ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'],
}

export const noteName = (pitch: number, naming: Naming, withOctave = true) =>
  NAMES[naming][pitch % 12] + (withOctave ? Math.floor(pitch / 12) - 1 : '')
