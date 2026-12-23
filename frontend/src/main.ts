import './style.css'
import { parseMidi, pedalAt, soundEnd } from './midi/song'
import { assignHands, writeHands } from './midi/hands'
import { Input } from './midi/input'
import { addSong, saveSong, type LibraryEntry } from './midi/library'
import { noteOff, noteOn, playNote, stopAll, unlockAudio } from './audio/synth'
import { Player } from './game/player'
import { FreePlay } from './game/freePlay'
import { hardestSection, heatMap, type Run } from './game/progress'
import { Renderer } from './ui/renderer'
import { fitRange } from './ui/keyboard'
import { Timeline } from './ui/timeline'
import { HandEditor, type Tool } from './ui/handEditor'
import { LibraryView, formatDuration } from './ui/home'
import { VideoImport } from './ui/videoImport'
import { fillSplitOptions, initSettings } from './ui/settingsDialog'
import { hydrateIcons, setIcon } from './ui/icons'
import { noteName } from './ui/notation'
import { toast } from './ui/toast'
import { hideResults, showResults } from './ui/results'
import { setLabel, setLang, t } from './ui/i18n'
import { settings, type Settings } from './ui/settings'
import type { Loop } from './game/player'

hydrateIcons()

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const canvas = $<HTMLCanvasElement>('stage')
const playButton = $<HTMLButtonElement>('play')
const fileInput = $<HTMLInputElement>('file')
const songTitle = $('song-title')
const status = $('status')
const midiStatus = $('midi-status')
const timeNow = $('time-now')
const timeTotal = $('time-total')
const loopClear = $<HTMLButtonElement>('loop-clear')
const accompanimentButton = $<HTMLButtonElement>('accompaniment')
const fullscreenButton = $<HTMLButtonElement>('fullscreen')
const practiceHard = $<HTMLButtonElement>('practice-hard')
const tempoInput = document.querySelector<HTMLInputElement>('[data-setting="tempo"]')!

const input = new Input()
const player = new Player(input)
const freePlay = new FreePlay()
const renderer = new Renderer(canvas)
const timeline = new Timeline($<HTMLCanvasElement>('timeline'), { seek, loop: setLoop })
const library = new LibraryView(openSong)
const videoImport = new VideoImport(async (title, data) => {
  const entry = await addSong(`${title}.mid`, data, library.targetGroup)
  toast(t('importedOne').replace('{name}', entry.name))
  await openSong(entry)
})
let midiDevices: string[] | null = []
let currentEntry: LibraryEntry | null = null
let heat: Float32Array | null = null
let loopPasses = 0
let songData: ArrayBuffer | null = null // the MIDI player.song was parsed from

player.onJump = stopAll
player.onSound = (note, quiet) => {
  const end = settings.showPedal && player.song ? soundEnd(note, player.song.pedal) : note.end
  playNote(note.pitch, (end - note.start) / player.tempo, quiet ? note.velocity * 0.35 : note.velocity)
}

// --- progress ---

const percent = (value: number) => `${Math.round(value * 100)} %`

function updateHeat() {
  const runs = currentEntry?.runs
  heat = runs?.length && player.song ? heatMap(runs, player.song.duration) : null
  practiceHard.disabled = !hardSpot()
}

const hardSpot = () => (heat ? hardestSection(heat) : null)

function practiceHardest() {
  const section = hardSpot()
  if (!section || !player.song) return
  setLoop({ start: section.start, end: Math.min(section.end, player.song.duration) })
  stopAll()
  player.restart()
  toast(t('hardLoopSet'))
}

function setLoop(loop: Loop | null) {
  player.loop = loop
  loopPasses = 0
}

player.onRunEnd = (run: Run) => {
  const entry = currentEntry
  if (!entry) return
  const previous = entry.runs ?? []
  entry.runs = [...previous, run].slice(-200)
  saveSong(entry)
  updateHeat()
  if (!run.complete) return
  if (run.loop) {
    toast(`${t('loopPass')} ${++loopPasses} · ${percent(run.accuracy)}`)
  } else {
    showResults(run, previous, {
      again: () => {
        stopAll()
        player.restart()
        player.toggle()
      },
      hard: hardSpot() ? practiceHardest : null,
    })
  }
}

// --- hand editor ---

const editor = new HandEditor({
  renderer,
  song: () => player.song,
  time: () => player.time,
  visibleSeconds: () => settings.visibleSeconds,
  changed: () => {
    timeline.invalidate()
    if (!currentEntry || !songData || !player.song) return
    currentEntry.original ??= songData
    currentEntry.data = writeHands(songData, player.song)
    saveEdit(currentEntry)
  },
})

function saveEdit(entry: LibraryEntry) {
  library.forgetPreview(entry.id)
  saveSong(entry).catch(error => toast(String(error)))
}

// rebuilds the practice steps after hands or mode changed, staying at the same place
function reprepare() {
  const time = Math.max(0, player.time)
  stopAll()
  player.prepare()
  player.seek(time)
}

// while editing, playback is always "listen" with both hands
function setEditing(on: boolean) {
  if (on === editor.active || (on && !player.song)) return
  hideResults()
  player.endRun()
  if (on) editor.start()
  else editor.stop()
  document.body.dataset.edit = String(on)
  syncPlayer()
  reprepare()
}

function setTool(tool: Tool) {
  editor.tool = tool
  document.querySelectorAll<HTMLElement>('#edit-tool button').forEach(b => b.classList.toggle('active', b.dataset.value === tool))
}

$('edit-hands').addEventListener('click', e => {
  setEditing(!editor.active)
  ;(e.currentTarget as HTMLElement).blur()
})
$('edit-done').addEventListener('click', () => setEditing(false))
$('edit-undo').addEventListener('click', () => editor.undo())
document.querySelectorAll<HTMLElement>('#edit-tool button').forEach(b =>
  b.addEventListener('click', () => {
    setTool(b.dataset.value as Tool)
    b.blur()
  }),
)
$('edit-reset').addEventListener('click', () => {
  const entry = currentEntry
  if (!entry?.original) return
  const edited = entry.data
  const original = entry.original
  const load = (data: ArrayBuffer, backup?: ArrayBuffer) => {
    entry.data = data
    entry.original = backup
    saveEdit(entry)
    if (currentEntry !== entry) return
    const time = player.time
    const editing = editor.active
    setEditing(false)
    loadSong(entry)
    player.seek(time)
    setEditing(editing)
  }
  load(original)
  toast(t('editResetDone'), { label: t('undo'), run: () => load(edited, original) })
})
window.addEventListener('keydown', e => {
  if (!editor.active || !(e.ctrlKey || e.metaKey) || e.code !== 'KeyZ' && e.key.toLowerCase() !== 'z') return
  e.preventDefault()
  editor.undo()
})
canvas.addEventListener(
  'wheel',
  e => {
    if (!editor.active) return
    e.preventDefault()
    seek(player.time - (e.deltaY / 100) * settings.visibleSeconds * 0.2)
  },
  { passive: false },
)
setTool('swap')

// --- views & library ---

type View = 'home' | 'player' | 'video'
const currentView = () => document.body.dataset.view as View
const isFree = () => document.body.dataset.free === 'true'

function showView(view: View) {
  if (view !== 'player') setEditing(false)
  document.body.dataset.view = view
  if (view === 'video') {
    pause()
    songTitle.textContent = t('videoImport')
    document.title = `${t('videoImport')} – Hellkey`
    videoImport.show()
  } else {
    videoImport.hide()
  }
  if (view === 'home') {
    pause()
    player.endRun()
    hideResults()
    if (document.fullscreenElement) document.exitFullscreen()
    library.refresh()
  }
}

function loadSong(entry: LibraryEntry) {
  const song = parseMidi(entry.data, entry.name)
  assignHands(song, settings.handAssign, settings.splitPoint)
  songData = entry.data
  player.load(song)
  timeline.invalidate()
}

async function openSong(entry: LibraryEntry) {
  setEditing(false)
  stopAll()
  player.endRun()
  currentEntry = entry
  loadSong(entry)
  loopPasses = 0
  updateHeat()
  hideResults()
  document.body.dataset.free = 'false'
  songTitle.textContent = entry.name
  document.title = `${entry.name} – Hellkey`
  showView('player')
  entry.playedAt = Date.now()
  await saveSong(entry)
}

function openFreePlay() {
  setEditing(false)
  stopAll()
  player.endRun()
  currentEntry = null
  player.load(null)
  heat = null
  hideResults()
  document.body.dataset.free = 'true'
  songTitle.textContent = t('freePlay')
  document.title = `${t('freePlay')} – Hellkey`
  showView('player')
}

async function addFiles(files: File[]) {
  const added: LibraryEntry[] = []
  for (const file of files) {
    try {
      added.push(await addSong(file.name, await file.arrayBuffer(), library.targetGroup))
    } catch (err) {
      console.error(err)
      toast(`${t('parseError')}: ${file.name}`)
    }
  }
  if (files.length === 1 && added.length === 1) return openSong(added[0])
  await library.refresh()
  if (added.length) toast(t('imported').replace('{count}', String(added.length)))
}

async function addSample() {
  const response = await fetch(`${import.meta.env.BASE_URL}samples/test-c-major.mid`)
  addFiles([new File([await response.arrayBuffer()], 'test-c-major.mid')])
}

fileInput.addEventListener('change', () => {
  addFiles([...(fileInput.files ?? [])])
  fileInput.value = ''
})
$('import').addEventListener('click', () => fileInput.click())
$('empty-import').addEventListener('click', () => fileInput.click())
$('empty-sample').addEventListener('click', addSample)
$('empty-free').addEventListener('click', openFreePlay)
$('free-play').addEventListener('click', openFreePlay)
$('video-import').addEventListener('click', () => showView('video'))
$('go-home').addEventListener('click', () => showView('home'))

// only file drags, song cards are dragged inside the library
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
window.addEventListener('dragover', e => {
  if (!hasFiles(e)) return
  e.preventDefault()
  document.body.classList.add('dragover')
})
window.addEventListener('dragleave', e => !e.relatedTarget && document.body.classList.remove('dragover'))
window.addEventListener('drop', e => {
  document.body.classList.remove('dragover')
  if (!hasFiles(e)) return
  e.preventDefault()
  addFiles([...(e.dataTransfer?.files ?? [])])
})

// --- input & sound ---

input.onChange((pitch, on, press) => {
  if (press.source !== 'midi' || settings.inputSound) on ? noteOn(pitch) : noteOff(pitch)
  if (on) {
    freePlay.press(pitch)
    player.handlePress(pitch, press)
  } else {
    freePlay.release(pitch)
  }
})
input.bindComputerKeyboard()
input.connectMidi(names => {
  midiDevices = names
  renderMidiStatus()
})

window.addEventListener('pointerdown', unlockAudio, { once: true })
window.addEventListener('keydown', unlockAudio, { once: true })
window.addEventListener('keydown', e => {
  if (currentView() !== 'player' || !player.song || e.target instanceof HTMLInputElement) return
  if (e.code === 'Space') togglePlay()
  else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') seek(player.time + (e.code === 'ArrowLeft' ? -5 : 5))
  else return
  e.preventDefault()
})

// mouse and touch: every finger plays its own key, sliding changes the key
const fingers = new Map<number, number | null>()
function fingerTo(id: number, pitch: number | null) {
  const old = fingers.get(id) ?? null
  if (old === pitch) return
  fingers.set(id, pitch)
  const stillHeld = [...fingers.values()].includes(old)
  if (old !== null && !stillHeld) input.release(old)
  if (pitch !== null) input.press(pitch, 'mouse')
}
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId)
  if (editor.active && e.offsetY < renderer.keyboardTop) {
    pause()
    editor.down(e.pointerId, e.offsetX, e.offsetY)
    return
  }
  fingerTo(e.pointerId, renderer.pitchAt(e.offsetX, e.offsetY))
})
canvas.addEventListener('pointermove', e => editor.move(e.pointerId, e.offsetX, e.offsetY))
canvas.addEventListener('pointerup', e => editor.up(e.pointerId))
canvas.addEventListener('pointercancel', () => editor.cancel())
canvas.addEventListener('pointermove', e => fingers.has(e.pointerId) && fingerTo(e.pointerId, renderer.pitchAt(e.offsetX, e.offsetY)))
const lift = (e: PointerEvent) => {
  if (!fingers.has(e.pointerId)) return
  fingerTo(e.pointerId, null)
  fingers.delete(e.pointerId)
}
canvas.addEventListener('pointerup', lift)
canvas.addEventListener('pointercancel', lift)

// --- transport ---

function togglePlay() {
  hideResults()
  player.toggle()
  if (!player.playing) stopAll()
}

function pause() {
  player.playing = false
  stopAll()
}

function seek(time: number) {
  hideResults()
  stopAll()
  player.seek(time)
}

// blur so Space doesn't re-trigger the focused button
playButton.addEventListener('click', () => {
  togglePlay()
  playButton.blur()
})
$('restart').addEventListener('click', e => {
  hideResults()
  stopAll()
  player.restart()
  ;(e.currentTarget as HTMLElement).blur()
})

$('loop-a').addEventListener('click', () => {
  const start = Math.max(0, player.time)
  const end = player.loop && player.loop.end > start ? player.loop.end : player.song!.duration
  setLoop({ start, end })
})
$('loop-b').addEventListener('click', () => {
  const end = Math.max(0, player.time)
  const start = player.loop && player.loop.start < end ? player.loop.start : 0
  setLoop({ start, end })
})
loopClear.addEventListener('click', () => setLoop(null))
practiceHard.addEventListener('click', practiceHardest)

tempoInput.nextElementSibling!.addEventListener('click', e => {
  e.preventDefault()
  tempoInput.value = '100'
  tempoInput.dispatchEvent(new Event('input'))
})

fullscreenButton.addEventListener('click', () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
)
document.addEventListener('fullscreenchange', () => setIcon(fullscreenButton, document.fullscreenElement ? 'shrink' : 'expand'))

// --- settings ---

function syncPlayer() {
  player.mode = editor.active ? 'listen' : settings.mode
  player.hands = editor.active ? 'both' : settings.hands
  player.accompaniment = settings.accompaniment
  player.tempo = settings.tempo / 100
  player.splitPoint = settings.splitPoint
  accompanimentButton.disabled = settings.hands === 'both'
}

const RESTART_KEYS: (keyof Settings)[] = ['mode', 'hands', 'handAssign', 'splitPoint']
const LIBRARY_KEYS: (keyof Settings)[] = ['lang', 'accent', 'leftColor']

initSettings(key => {
  syncPlayer()
  if (key === 'lang') {
    setLang(settings.lang)
    if (isFree()) songTitle.textContent = t('freePlay')
    if (currentView() === 'video') songTitle.textContent = t('videoImport')
    videoImport.render()
    renderMidiStatus()
  }
  if (key === 'naming') {
    fillSplitOptions()
    videoImport.fillKeySelects()
  }
  if (LIBRARY_KEYS.includes(key)) library.render()
  if (key === 'showHeat') library.render()
  if ((key === 'handAssign' || key === 'splitPoint') && player.song && !currentEntry?.original) {
    assignHands(player.song, settings.handAssign, settings.splitPoint)
  }
  if (RESTART_KEYS.includes(key)) {
    stopAll()
    player.prepare()
  }
})

// --- status ---

function renderMidiStatus() {
  midiStatus.dataset.state = midiDevices === null ? 'na' : midiDevices.length ? 'on' : 'off'
  midiStatus.title = midiDevices?.length ? '' : t('keyboardHint')
  $('midi-text').textContent = midiDevices === null ? t('midiUnsupported') : midiDevices.join(', ') || t('noMidi')
}

function statusText() {
  const song = player.song
  if (currentView() === 'home') return t('dropTip')
  if (currentView() === 'video') return t('viLimits')
  if (!song) return t('freeHint')
  const { hits, misses, wrong } = player.stats
  if (editor.active) {
    const left = song.notes.filter(n => n.hand === 'L').length
    return t('editStatus').replace('{left}', String(left)).replace('{right}', String(song.notes.length - left))
  }
  if (player.mode === 'listen') return t('listen')
  if (player.finished && !player.playing) return `${t('finished')} ${t('hits')}: ${hits} · ${t('misses')}: ${misses} · ${t('wrong')}: ${wrong}`
  const accuracy = player.accuracy === null ? '' : ` · ${t('accuracy')} ${percent(player.accuracy)}`
  if (player.mode === 'timing') return `${t('hits')}: ${hits} · ${t('misses')}: ${misses} · ${t('wrong')}: ${wrong}${accuracy}`
  const step = player.step
  let text = `${t('step')} ${Math.min(player.stepIndex + 1, player.steps.length)}/${player.steps.length} · ${t('wrong')}: ${wrong}${accuracy}`
  if (player.waiting && step) text += ` · ${t('waitingFor')} ${step.pitches.map(p => noteName(p, settings.naming)).join(' ')}`
  return text
}

function setText(el: HTMLElement, text: string) {
  if (el.textContent !== text) el.textContent = text
}

// --- keyboard range ---

let songRange: [number, number] = fitRange([])
let rangeSong: unknown = null
function keyRange(): [number, number] {
  const fit = settings.keyboardRange === 'song' || (settings.keyboardRange === 'auto' && canvas.clientWidth < 1100)
  if (!fit) return [21, 108]
  if (rangeSong !== player.song) {
    rangeSong = player.song
    songRange = fitRange(player.song?.notes.map(n => n.pitch) ?? [])
  }
  return songRange
}

// video import needs the Python backend on the laptop; hide it where there is none (e.g. GitHub Pages)
fetch('/api/health')
  .then(response => (response.ok ? response.json() : null))
  .catch(() => null)
  .then(body => ($('video-import').hidden = !body?.ok))

// --- main loop ---

let last = performance.now()
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  player.update(dt)
  freePlay.prune(settings.visibleSeconds + 1)
  if (currentView() === 'player') {
    renderer.draw({
      song: player.song,
      time: player.time,
      options: settings,
      keyMark: pitch => player.keyMark(pitch),
      isActive: player.isActive,
      trail: player.song ? null : freePlay.notes,
      countdown: player.playing && player.time < 0 ? Math.ceil(-player.time) : null,
      heat,
      selection: editor.selection,
      range: keyRange(),
      // your own pedal, or the song's pedal while it is played to you
      pedal: input.pedal || (player.mode === 'listen' && !!player.song && pedalAt(player.song.pedal, player.time)),
    })
    setIcon(playButton, player.playing ? 'pause' : 'play')
    setLabel(playButton, t(player.playing ? 'pause' : 'play'))
    if (player.song) {
      timeline.draw({ song: player.song, time: player.time, loop: player.loop, isActive: player.isActive, options: settings, heat })
      setText(timeNow, formatDuration(Math.min(player.song.duration, Math.max(0, player.time))))
      setText(timeTotal, formatDuration(player.song.duration))
      $<HTMLButtonElement>('edit-undo').disabled = !editor.canUndo
      $<HTMLButtonElement>('edit-reset').disabled = !currentEntry?.original
      loopClear.disabled = !player.loop
    }
  }
  setText(status, statusText())
  requestAnimationFrame(frame)
}

setLang(settings.lang)
syncPlayer()
renderMidiStatus()
library.refresh()
requestAnimationFrame(frame)
