// client for the Python backend (backend/main.py), proxied by Vite under /api

export interface VideoInfo {
  fps: number
  frames: number
  width: number
  height: number
  duration: number
}

export interface VideoJob {
  id: string
  title: string
  status: 'downloading' | 'ready' | 'analyzing' | 'analyzed' | 'error'
  progress: number
  error: string | null
  info: VideoInfo | null
  hasResult: boolean
}

export interface AnalysisSettings {
  left: number
  right: number
  y: number
  first: number
  last: number
  colorSpace: 'lab' | 'hsv'
  threshold: number
  minFrames: number
  gapFrames: number
  dynamics: boolean
}

export interface DetectedNote {
  pitch: number
  start: number
  end: number
  hand: 'L' | 'R' | null
  color: string
  velocity?: number
}

export interface AnalysisResult extends VideoInfo {
  keys: { pitch: number; x: number; y: number; black: boolean }[]
  raw: Record<string, [number, number][]> // lit frame intervals per pitch, before filtering
  notes: DetectedNote[]
  handColors: { L: string; R: string } | null
  onKeys?: boolean // false: idle colours don't look like white/black keys
  dynamics?: { available: boolean; offset?: number; pedal: [number, number][] }
  settings: AnalysisSettings
}

const BASE = '/api/videos'

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const detail = await response.json().then(body => body?.detail, () => null)
    throw new Error(detail ?? `HTTP ${response.status}`)
  }
  return response.json()
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const importUrl = (url: string) => request<{ id: string }>(BASE, json({ url }))

export function uploadVideo(file: File) {
  const body = new FormData()
  body.append('file', file)
  return request<{ id: string }>(`${BASE}/upload`, { method: 'POST', body })
}

export const getJob = (id: string) => request<VideoJob>(`${BASE}/${id}`)
export const startAnalysis = (id: string, settings: AnalysisSettings) => request(`${BASE}/${id}/analyze`, json(settings))
export const getResult = (id: string) => request<AnalysisResult>(`${BASE}/${id}/result`)
export const frameUrl = (id: string, seconds: number) => `${BASE}/${id}/frame?t=${seconds.toFixed(2)}`
export const videoUrl = (id: string) => `${BASE}/${id}/video`

export async function fetchMidi(id: string) {
  const response = await fetch(`${BASE}/${id}/midi`)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.arrayBuffer()
}
