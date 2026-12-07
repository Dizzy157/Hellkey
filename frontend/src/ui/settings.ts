import type { Lang } from './i18n'
import type { Naming } from './notation'
import type { HandFilter, Mode } from '../game/player'
import type { HandAssign } from '../midi/hands'
import type { LibrarySort } from './home'

const STORAGE_KEY = 'hellkey.settings'

const defaults = {
  lang: 'de' as Lang,
  accent: '#7c5cff', // also the right hand colour
  leftColor: '#00c2a8',
  mode: 'wait' as Mode,
  hands: 'both' as HandFilter,
  accompaniment: true,
  tempo: 100,
  handAssign: 'auto' as HandAssign,
  splitPoint: 60,
  inputSound: false,
  naming: 'de' as Naming,
  noteLabels: 'name' as 'off' | 'name' | 'nameOctave',
  keyLabels: 'white' as 'off' | 'c' | 'white' | 'all',
  visibleSeconds: 3,
  keyboardRange: 'auto' as 'auto' | 'full' | 'song', // auto = song range on small screens
  glow: true,
  beams: true,
  particles: true,
  showHeat: true,
  showPedal: true,
  showDynamics: true,
  librarySort: 'recent' as LibrarySort,
}

export type Settings = typeof defaults

function load(): Partial<Settings> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

export const settings: Settings = { ...defaults, ...load() }

export function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // storage blocked: settings just won't persist
  }
}
