import { parseMidi } from './song'
import type { Run } from '../game/progress'

// songs and groups are stored in the browser (IndexedDB), nothing leaves the machine
export interface LibraryEntry {
  id: string
  name: string
  data: ArrayBuffer
  addedAt: number
  playedAt?: number
  duration: number
  notes: number
  group?: string
  favorite?: boolean
  runs?: Run[]
  original?: ArrayBuffer // MIDI before the hands were edited
}

export interface Group {
  id: string
  name: string
  createdAt: number
}

type StoreName = 'songs' | 'groups'
let database: Promise<IDBDatabase> | null = null

function db() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('hellkey', 2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('groups')) db.createObjectStore('groups', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}

async function run<T>(name: StoreName, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const store = (await db()).transaction(name, mode).objectStore(name)
  return new Promise((resolve, reject) => {
    const request = action(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export const listSongs = () => run<LibraryEntry[]>('songs', 'readonly', store => store.getAll())
export const saveSong = (entry: LibraryEntry) => run('songs', 'readwrite', store => store.put(entry))
export const deleteSong = (id: string) => run('songs', 'readwrite', store => store.delete(id))

export const listGroups = () => run<Group[]>('groups', 'readonly', store => store.getAll())
export const saveGroup = (group: Group) => run('groups', 'readwrite', store => store.put(group))
export const deleteGroup = (id: string) => run('groups', 'readwrite', store => store.delete(id))

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => {
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)]
  return x.length === y.length && x.every((value, i) => value === y[i])
}

export async function addSong(fileName: string, data: ArrayBuffer, group?: string): Promise<LibraryEntry> {
  const name = fileName.replace(/\.midi?$/i, '')
  const song = parseMidi(data, name) // throws on invalid files
  const existing = (await listSongs()).find(s => s.name === name && sameBytes(s.data, data))
  if (existing) return existing
  const entry: LibraryEntry = {
    id: crypto.randomUUID(),
    name,
    data,
    addedAt: Date.now(),
    duration: song.duration,
    notes: song.notes.length,
    group,
  }
  await saveSong(entry)
  return entry
}
