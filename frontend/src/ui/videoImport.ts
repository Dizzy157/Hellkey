import {
  fetchMidi,
  frameUrl,
  getJob,
  getResult,
  importUrl,
  startAnalysis,
  uploadVideo,
  videoUrl,
  type AnalysisResult,
  type AnalysisSettings,
  type DetectedNote,
  type VideoJob,
} from '../midi/videoApi'
import { HIGHEST, LOWEST } from '../midi/song'
import { isBlack } from './keyboard'
import { noteName } from './notation'
import { settings } from './settings'
import { t, type TextKey } from './i18n'
import { toast } from './toast'
import { formatDuration } from './home'
import { setIcon } from './icons'

type Marker = 'left' | 'right' | 'y'
interface Calibration {
  left?: number
  right?: number
  y?: number
}

const STORAGE_KEY = 'hellkey.videoImport'
const BLACK_WIDTH = 0.58
const NEXT_MARKER: Record<Marker, Marker> = { left: 'right', right: 'y', y: 'y' }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const format = (key: TextKey, values: Record<string, string | number>) =>
  t(key).replace(/\{(\w+)\}/g, (_, name) => String(values[name]))

// same geometry as backend/video/keyboard.py
export function keyPoints(left: number, right: number, first: number, last: number) {
  let whites = 0
  for (let p = first; p <= last; p++) if (!isBlack(p)) whites++
  const whiteWidth = (right - left) / whites
  const blackWidth = whiteWidth * BLACK_WIDTH
  const points: { pitch: number; x: number; black: boolean }[] = []
  let white = 0
  for (let pitch = first; pitch <= last; pitch++) {
    if (isBlack(pitch)) {
      points.push({ pitch, x: left + white * whiteWidth, black: true })
      continue
    }
    const coveredLeft = pitch > first && isBlack(pitch - 1) ? blackWidth / 2 : 0
    const coveredRight = pitch < last && isBlack(pitch + 1) ? blackWidth / 2 : 0
    points.push({ pitch, x: left + white * whiteWidth + coveredLeft + (whiteWidth - coveredLeft - coveredRight) / 2, black: false })
    white++
  }
  return { points, whiteWidth }
}

export class VideoImport {
  private job: VideoJob | null = null
  private result: AnalysisResult | null = null
  private calibration: Calibration = {}
  private first = LOWEST
  private last = HIGHEST
  private marker: Marker = 'left'
  private colorSpace: AnalysisSettings['colorSpace'] = 'lab'
  private debug = false
  private waiting = false // retrying until the backend answers
  private visible = false
  private loop = 0
  private scale = 1
  private notesByPitch = new Map<number, DetectedNote[]>()

  private stage = $('vi-stage')
  private media = $('vi-media')
  private image = $<HTMLImageElement>('vi-frame')
  private video = $<HTMLVideoElement>('vi-video')
  private overlay = $<HTMLCanvasElement>('vi-overlay')
  private ctx = this.overlay.getContext('2d')!
  private time = $<HTMLInputElement>('vi-time')
  private threshold = $<HTMLInputElement>('vi-threshold')
  private minFrames = $<HTMLInputElement>('vi-min-frames')
  private gapFrames = $<HTMLInputElement>('vi-gap-frames')
  private firstSelect = $<HTMLSelectElement>('vi-first')
  private lastSelect = $<HTMLSelectElement>('vi-last')

  constructor(private onImport: (title: string, data: ArrayBuffer) => Promise<void>) {
    const url = $<HTMLInputElement>('vi-url')
    const loadUrl = () => url.value.trim() && this.run(async () => this.open((await importUrl(url.value.trim())).id))
    $('vi-load').addEventListener('click', loadUrl)
    url.addEventListener('keydown', e => e.key === 'Enter' && loadUrl())

    const file = $<HTMLInputElement>('vi-file')
    $('vi-file-btn').addEventListener('click', () => file.click())
    file.addEventListener('change', () => {
      const chosen = file.files?.[0]
      file.value = ''
      if (!chosen) return
      this.setStatus(t('viUploading'), null)
      this.run(async () => this.open((await uploadVideo(chosen)).id))
    })

    document.querySelectorAll<HTMLButtonElement>('#vi-marker button').forEach(b =>
      b.addEventListener('click', () => {
        this.marker = b.dataset.value as Marker
        this.render()
      }),
    )
    document.querySelectorAll<HTMLButtonElement>('#vi-space button').forEach(b =>
      b.addEventListener('click', () => {
        this.colorSpace = b.dataset.value as AnalysisSettings['colorSpace']
        this.render()
      }),
    )

    for (const [input, unit] of [[this.threshold, ''], [this.minFrames, ' f'], [this.gapFrames, ' f']] as const) {
      const show = () => ((input.nextElementSibling as HTMLOutputElement).textContent = input.value + unit)
      input.addEventListener('input', show)
      show()
    }

    this.time.addEventListener('input', () => {
      const seconds = Number(this.time.value)
      $('vi-time-out').textContent = formatDuration(seconds)
      if (this.debug) this.video.currentTime = seconds
      else if (this.job) this.image.src = frameUrl(this.job.id, seconds)
    })

    this.fillKeySelects()
    const keyChanged = () => {
      const first = Number(this.firstSelect.value)
      const last = Number(this.lastSelect.value)
      if (first >= last) return this.render()
      this.first = first
      this.last = last
      this.persist()
      this.render()
    }
    this.firstSelect.addEventListener('change', keyChanged)
    this.lastSelect.addEventListener('change', keyChanged)

    const play = $('vi-play')
    play.addEventListener('click', () => (this.video.paused ? this.video.play() : this.video.pause()))
    this.video.addEventListener('play', () => setIcon(play, 'pause'))
    this.video.addEventListener('pause', () => setIcon(play, 'play'))

    $('vi-auto-y').addEventListener('click', () => this.suggestHeight())
    $('vi-analyze').addEventListener('click', () => this.run(() => this.analyze()))
    $<HTMLInputElement>('vi-debug').addEventListener('change', e => this.setDebug((e.target as HTMLInputElement).checked))
    $('vi-import').addEventListener('click', () => this.run(() => this.import()))

    this.overlay.addEventListener('click', e => this.calibrate(e))
    this.image.addEventListener('load', () => this.draw())
    new ResizeObserver(() => this.layout()).observe(this.stage)
  }

  async show() {
    this.visible = true
    if (!this.job) {
      const saved = this.load()
      if (saved) await this.run(() => this.open(saved.id, saved))
    }
    this.render()
    this.layout()
    if (this.debug) this.startLoop()
  }

  hide() {
    this.visible = false
    cancelAnimationFrame(this.loop)
    this.video.pause()
  }

  fillKeySelects() {
    const whites = []
    for (let p = LOWEST; p <= HIGHEST; p++) if (!isBlack(p)) whites.push(new Option(noteName(p, settings.naming), String(p)))
    this.firstSelect.replaceChildren(...whites.map(o => o.cloneNode(true) as HTMLOptionElement))
    this.lastSelect.replaceChildren(...whites)
    this.firstSelect.value = String(this.first)
    this.lastSelect.value = String(this.last)
  }

  // --- loading ---

  private async run(task: () => Promise<void>) {
    try {
      await task()
    } catch (error) {
      console.error(error)
      const message = error instanceof Error ? error.message : String(error)
      const unreachable = error instanceof TypeError || /HTTP 50[0234]/.test(message)
      if (!unreachable) return this.setStatus(`${t('viError')}: ${message}`, null, true)
      // backend not running (yet): keep trying and repeat the action once it answers
      this.setStatus(t('backendDown'), null, true)
      if (this.waiting) return
      this.waiting = true
      while (!(await fetch('/api/health').then(r => r.ok, () => false))) await sleep(2000)
      this.waiting = false
      await this.run(task)
    }
  }

  private async open(id: string, saved?: { calibration: Calibration; first: number; last: number }) {
    this.setDebug(false)
    this.result = null
    this.calibration = saved?.calibration ?? {}
    this.first = saved?.first ?? LOWEST
    this.last = saved?.last ?? HIGHEST
    this.video.removeAttribute('src')
    this.job = await getJob(id)
    this.persist()
    this.render()
    if (this.job.status === 'downloading') this.job = await this.poll('downloading')
    if (this.job.status === 'error') throw new Error(this.job.error ?? 'download failed')

    const info = this.job.info!
    this.time.max = String(info.duration)
    this.time.value = String(Math.min(info.duration, Math.max(0, info.duration * 0.1)))
    this.time.dispatchEvent(new Event('input'))
    if (this.job.hasResult) {
      this.setResult(await getResult(id))
      const s = this.result!.settings
      this.calibration = { left: s.left, right: s.right, y: s.y }
      this.first = s.first
      this.last = s.last
    }
    this.marker = this.calibration.left === undefined ? 'left' : this.calibration.right === undefined ? 'right' : 'y'
    this.fillKeySelects()
    this.render()
    this.layout()
  }

  private async poll(busy: VideoJob['status']) {
    let job = await getJob(this.job!.id)
    while (job.status === busy) {
      this.job = job
      this.render()
      await sleep(400)
      job = await getJob(job.id)
    }
    return job
  }

  private async analyze() {
    const { left, right, y } = this.calibration
    if (!this.job || left === undefined || right === undefined || y === undefined) return
    await startAnalysis(this.job.id, {
      left,
      right,
      y,
      first: this.first,
      last: this.last,
      colorSpace: this.colorSpace,
      threshold: Number(this.threshold.value),
      minFrames: Number(this.minFrames.value),
      gapFrames: Number(this.gapFrames.value),
      dynamics: $<HTMLInputElement>('vi-dynamics').checked,
    })
    this.job = { ...this.job, status: 'analyzing', progress: 0 }
    this.render()
    this.job = await this.poll('analyzing')
    if (this.job.status !== 'analyzed') throw new Error(this.job.error ?? 'analysis failed')
    this.setResult(await getResult(this.job.id))
    this.render()
    this.setDebug(true)
  }

  private setResult(result: AnalysisResult) {
    this.result = result
    this.notesByPitch.clear()
    for (const note of result.notes) {
      if (!this.notesByPitch.has(note.pitch)) this.notesByPitch.set(note.pitch, [])
      this.notesByPitch.get(note.pitch)!.push(note)
    }
    const s = result.settings
    this.threshold.value = String(s.threshold)
    this.minFrames.value = String(s.minFrames)
    this.gapFrames.value = String(s.gapFrames)
    this.colorSpace = s.colorSpace
    for (const input of [this.threshold, this.minFrames, this.gapFrames]) input.dispatchEvent(new Event('input'))
  }

  private async import() {
    if (!this.job || !this.result) return
    await this.onImport(this.job.title, await fetchMidi(this.job.id))
  }

  // --- calibration ---

  private calibrate(e: MouseEvent) {
    if (!this.job?.info || this.debug) return
    const x = e.offsetX / this.scale
    const y = e.offsetY / this.scale
    if (this.marker === 'y') this.calibration.y = y
    else this.calibration[this.marker] = x
    const { left, right } = this.calibration
    if (left !== undefined && right !== undefined && left > right) this.calibration = { ...this.calibration, left: right, right: left }
    const placedEdge = this.marker !== 'y'
    this.marker = NEXT_MARKER[this.marker]
    if (placedEdge && this.calibration.y === undefined && this.calibration.left !== undefined && this.calibration.right !== undefined) {
      this.suggestHeight()
    }
    this.persist()
    this.render()
  }

  // finds the rows where white and black sample points differ most (the black-key band)
  // and samples in its upper third: below the top edge with its felt strip and spark effects
  private suggestHeight() {
    const { left, right } = this.calibration
    const info = this.job?.info
    if (left === undefined || right === undefined || !info || !this.image.complete) return
    const canvas = document.createElement('canvas')
    canvas.width = info.width
    canvas.height = info.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(this.image, 0, 0, info.width, info.height)
    const pixels = ctx.getImageData(0, 0, info.width, info.height).data
    const { points } = keyPoints(left, right, this.first, this.last)
    const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
    const brightness = (x: number, y: number) => {
      const i = (Math.round(y) * info.width + Math.min(info.width - 1, Math.max(0, Math.round(x)))) * 4
      return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3
    }

    const contrast: number[] = []
    for (let y = 0; y < info.height; y++) {
      const white = median(points.filter(p => !p.black).map(p => brightness(p.x, y)))
      const black = median(points.filter(p => p.black).map(p => brightness(p.x, y)))
      contrast.push(white > 100 && black < 100 ? white - black : 0)
    }
    const best = Math.max(...contrast)
    if (best < 60) return toast(t('viAutoYFailed'))
    const peak = contrast.indexOf(best)
    let top = peak
    let bottom = peak
    while (top > 0 && contrast[top - 1] > best * 0.6) top--
    while (bottom < info.height - 1 && contrast[bottom + 1] > best * 0.6) bottom++
    this.calibration.y = top + (bottom - top) * 0.35
    this.marker = 'y'
    this.persist()
    this.render()
  }

  private get calibrated() {
    const { left, right, y } = this.calibration
    return left !== undefined && right !== undefined && y !== undefined && right - left > 20
  }

  // --- view state ---

  private setStatus(text: string, progress: number | null, error = false) {
    const status = $('vi-status')
    status.textContent = text
    status.classList.toggle('error', error)
    const bar = $('vi-progress')
    bar.hidden = progress === null
    ;(bar.firstElementChild as HTMLElement).style.width = `${Math.round((progress ?? 0) * 100)}%`
  }

  render() {
    const job = this.job
    const info = job?.info
    const usable = !!info && job!.status !== 'error' && job!.status !== 'downloading'

    if (!job) this.setStatus(t('viEmpty'), null)
    else if (job.status === 'downloading') this.setStatus(format('viDownloading', { p: Math.round(job.progress * 100) }), job.progress)
    else if (job.status === 'analyzing') this.setStatus(format('viAnalyzing', { p: Math.round(job.progress * 100) }), job.progress)
    else if (job.status === 'error') this.setStatus(`${t('viError')}: ${job.error}`, null, true)
    else if (info) {
      const details = `${info.width}×${info.height} · ${Math.round(info.fps)} fps · ${formatDuration(info.duration)}`
      this.setStatus(`${job.title} · ${details}`, null)
    }

    $('vi-empty').hidden = usable
    this.media.hidden = !usable
    document.querySelectorAll<HTMLElement>('.vp-step').forEach(step => {
      const needs = step.dataset.step
      const enabled = needs === 'source' || (needs === 'result' ? !!this.result : usable)
      step.classList.toggle('disabled', !enabled)
    })

    document.querySelectorAll<HTMLButtonElement>('#vi-marker button').forEach(b => {
      const value = b.dataset.value as Marker
      b.classList.toggle('active', value === this.marker)
      b.classList.toggle('done', this.calibration[value] !== undefined)
    })
    document.querySelectorAll<HTMLButtonElement>('#vi-space button').forEach(b =>
      b.classList.toggle('active', b.dataset.value === this.colorSpace),
    )
    const hints: Record<Marker, string> = {
      left: format('viHintLeft', { key: noteName(this.first, settings.naming) }),
      right: format('viHintRight', { key: noteName(this.last, settings.naming) }),
      y: t('viHintY'),
    }
    $('vi-hint').textContent = this.calibrated && this.marker === 'y' ? t('viHintDone') : hints[this.marker]
    $<HTMLButtonElement>('vi-analyze').disabled = !this.calibrated || job?.status === 'analyzing'
    $<HTMLInputElement>('vi-debug').checked = this.debug
    this.renderSummary()
    this.draw()
  }

  private renderSummary() {
    const summary = $('vi-summary')
    const result = this.result
    if (!result) return summary.replaceChildren()
    const line = (text: string, color?: string) => {
      const row = document.createElement('div')
      row.className = 'vp-summary-row'
      if (color) row.append(Object.assign(document.createElement('span'), { className: 'swatch', style: `background:${color}` }))
      row.append(text)
      return row
    }
    const count = (hand: 'L' | 'R') => result.notes.filter(n => n.hand === hand).length
    const rows = [line(`${format('viNotes', { count: result.notes.length })} · ${Math.round(result.fps)} fps`)]
    if (result.onKeys === false) {
      const warning = line(t('viWarnHeight'))
      warning.classList.add('warning')
      rows.push(warning)
    }
    const dynamics = result.dynamics
    if (dynamics?.available) {
      const velocities = result.notes.map(n => n.velocity ?? 80)
      rows.push(line(format('viDynamicsResult', {
        low: Math.min(...velocities),
        high: Math.max(...velocities),
        pedal: dynamics.pedal.length,
        offset: Math.round((dynamics.offset ?? 0) * 1000),
      })))
    } else if (dynamics && result.settings.dynamics !== false) {
      rows.push(line(t('viNoAudio')))
    }
    if (result.handColors) {
      rows.push(line(`${t('leftHand')}: ${count('L')}`, result.handColors.L), line(`${t('rightHand')}: ${count('R')}`, result.handColors.R))
    } else {
      rows.push(line(t('viOneColor')))
    }
    summary.replaceChildren(...rows)
  }

  private setDebug(on: boolean) {
    this.debug = on && !!this.result && !!this.job
    this.video.hidden = !this.debug
    this.image.hidden = this.debug
    this.overlay.classList.toggle('passive', this.debug)
    $('vi-play').hidden = !this.debug
    cancelAnimationFrame(this.loop)
    if (this.debug) {
      if (!this.video.getAttribute('src')) this.video.src = videoUrl(this.job!.id)
      this.video.currentTime = Number(this.time.value)
      if (this.visible) this.startLoop()
    } else {
      this.video.pause()
    }
    $<HTMLInputElement>('vi-debug').checked = this.debug
    this.draw()
  }

  private startLoop() {
    const tick = () => {
      if (!this.video.paused) {
        this.time.value = String(this.video.currentTime)
        $('vi-time-out').textContent = formatDuration(this.video.currentTime)
      }
      this.draw()
      this.loop = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(this.loop)
    tick()
  }

  private persist() {
    if (!this.job) return
    const data = { id: this.job.id, calibration: this.calibration, first: this.first, last: this.last }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch {
      // not persisted, the import still works
    }
  }

  private load(): { id: string; calibration: Calibration; first: number; last: number } | null {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    } catch {
      return null
    }
  }

  // --- drawing ---

  private layout() {
    const info = this.job?.info
    if (!info || !this.visible) return
    const box = this.stage.getBoundingClientRect()
    this.scale = Math.min((box.width - 32) / info.width, (box.height - 32) / info.height)
    if (this.scale <= 0) return
    const width = info.width * this.scale
    const height = info.height * this.scale
    this.media.style.width = `${width}px`
    this.media.style.height = `${height}px`
    const dpr = window.devicePixelRatio || 1
    this.overlay.width = Math.round(width * dpr)
    this.overlay.height = Math.round(height * dpr)
    this.draw()
  }

  private draw() {
    const { ctx } = this
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height)
    if (!this.job?.info) return
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, 0, 0) // draw in video pixels
    if (this.debug && this.result) this.drawDebug(this.result)
    else this.drawCalibration()
  }

  private drawCalibration() {
    const { ctx, scale } = this
    const { left, right, y } = this.calibration
    const info = this.job!.info!
    const accent = settings.accent
    ctx.lineWidth = 2 / scale
    ctx.strokeStyle = accent
    ctx.fillStyle = accent
    ctx.font = `600 ${13 / scale}px system-ui`
    ctx.textAlign = 'center'

    if (y !== undefined) {
      ctx.setLineDash([6 / scale, 4 / scale])
      ctx.beginPath()
      ctx.moveTo(left ?? 0, y)
      ctx.lineTo(right ?? info.width, y)
      ctx.stroke()
      ctx.setLineDash([])
    }
    for (const [x, pitch] of [[left, this.first], [right, this.last]] as const) {
      if (x === undefined) continue
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, info.height)
      ctx.stroke()
      ctx.fillText(noteName(pitch, settings.naming), x, 18 / scale)
    }
    if (!this.calibrated) return
    const { points, whiteWidth } = keyPoints(left!, right!, this.first, this.last)
    const radius = Math.max(2 / scale, whiteWidth * 0.14)
    for (const point of points) {
      ctx.beginPath()
      ctx.arc(point.x, y!, radius, 0, Math.PI * 2)
      ctx.fillStyle = point.black ? '#111' : '#fff'
      ctx.strokeStyle = point.black ? '#fff' : '#111'
      ctx.lineWidth = 1.2 / scale
      ctx.fill()
      ctx.stroke()
    }
  }

  // filled = detected note, red ring = lit but filtered as flicker, yellow ring = gap bridged
  private drawDebug(result: AnalysisResult) {
    const { ctx, scale } = this
    const frame = Math.floor(this.video.currentTime * result.fps + 0.001)
    const seconds = frame / result.fps
    const whiteWidth = (result.keys.at(-1)!.x - result.keys[0].x) / result.keys.filter(k => !k.black).length
    const radius = Math.max(2.5 / scale, whiteWidth * 0.18)
    let count = 0

    ctx.strokeStyle = settings.accent
    ctx.globalAlpha = 0.5
    ctx.lineWidth = 1.5 / scale
    ctx.setLineDash([6 / scale, 4 / scale])
    ctx.beginPath()
    ctx.moveTo(result.keys[0].x, result.keys[0].y)
    ctx.lineTo(result.keys.at(-1)!.x, result.keys[0].y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1

    for (const key of result.keys) {
      const lit = (result.raw[key.pitch] ?? []).some(([start, end]) => start <= frame && frame < end)
      const note = this.notesByPitch.get(key.pitch)?.find(n => n.start <= seconds + 1e-6 && seconds < n.end - 1e-6)
      ctx.beginPath()
      if (note) {
        count++
        ctx.arc(key.x, key.y, radius * 1.6, 0, Math.PI * 2)
        ctx.fillStyle = (note.hand && result.handColors?.[note.hand]) || note.color
        ctx.strokeStyle = lit ? '#fff' : '#ffb020'
        ctx.lineWidth = (lit ? 1.5 : 3) / scale
        ctx.fill()
        ctx.stroke()
      } else if (lit) {
        ctx.arc(key.x, key.y, radius * 1.6, 0, Math.PI * 2)
        ctx.strokeStyle = '#ff4d4d'
        ctx.lineWidth = 3 / scale
        ctx.stroke()
      } else {
        ctx.arc(key.x, key.y, radius * 0.55, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
        ctx.fill()
      }
    }

    // legend in screen pixels
    const dpr = window.devicePixelRatio || 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const text = format('viLegend', { frame, count })
    ctx.font = '600 12px system-ui'
    ctx.textAlign = 'left'
    const width = ctx.measureText(text).width + 20
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)'
    ctx.beginPath()
    ctx.roundRect(10, 10, width, 26, 8)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.fillText(text, 20, 27)
  }
}
