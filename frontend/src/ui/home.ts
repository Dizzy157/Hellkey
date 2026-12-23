import {
  deleteGroup,
  deleteSong,
  listGroups,
  listSongs,
  saveGroup,
  saveSong,
  type Group,
  type LibraryEntry,
} from '../midi/library'
import { parseMidi, type Song } from '../midi/song'
import { assignHands } from '../midi/hands'
import { currentLang, t, type TextKey } from './i18n'
import { icon, type IconName } from './icons'
import { toggleMenu, type MenuItem } from './menu'
import { toast } from './toast'
import { drawNoteMap } from './noteMap'
import { saveSettings, settings } from './settings'
import { BUCKET, bestAccuracy, heatMap, scoreClass } from '../game/progress'

export type LibrarySort = 'recent' | 'name' | 'added' | 'duration'
type Collection = 'all' | 'favorites' | string // or a group id

const DRAG_TYPE = 'application/x-hellkey-song'

const SORTERS: Record<LibrarySort, (a: LibraryEntry, b: LibraryEntry) => number> = {
  recent: (a, b) => (b.playedAt ?? b.addedAt) - (a.playedAt ?? a.addedAt),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  added: (a, b) => b.addedAt - a.addedAt,
  duration: (a, b) => a.duration - b.duration,
}

export const formatDuration = (seconds: number) => {
  const s = Math.floor(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}

function iconButton(name: IconName, label: string, className = 'icon-btn sm') {
  const button = make('button', className)
  button.type = 'button'
  button.innerHTML = icon(name)
  button.setAttribute('aria-label', label)
  button.dataset.tip = label
  return button
}

const plural = (count: number) => `${count} ${t(count === 1 ? 'song' : 'songs')}`
const format = (key: TextKey, values: Record<string, string | number>) =>
  t(key).replace(/\{(\w+)\}/g, (_, name) => String(values[name]))

function relativeTime(ms: number) {
  const rtf = new Intl.RelativeTimeFormat(currentLang(), { numeric: 'auto' })
  const diff = (ms - Date.now()) / 1000
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60],
  ]
  for (const [unit, seconds] of units) if (Math.abs(diff) >= seconds) return rtf.format(Math.round(diff / seconds), unit)
  return rtf.format(0, 'minute')
}

// replaces the element's text with an input; resolves with the new value, or null if cancelled
function editInline(target: HTMLElement, value: string): Promise<string | null> {
  return new Promise(resolve => {
    const input = make('input', 'inline-edit')
    input.value = value
    target.replaceChildren(input)
    input.focus()
    input.select()
    let done = false
    const finish = (result: string | null) => {
      if (done) return
      done = true
      resolve(result)
    }
    input.addEventListener('keydown', e => {
      e.stopPropagation() // no piano notes while typing
      if (e.key === 'Enter') finish(input.value.trim() || null)
      if (e.key === 'Escape') finish(null)
    })
    input.addEventListener('blur', () => finish(input.value.trim() || null))
    input.addEventListener('click', e => e.stopPropagation())
  })
}

function exportMidi(song: LibraryEntry) {
  const url = URL.createObjectURL(new Blob([song.data], { type: 'audio/midi' }))
  const link = make('a')
  link.href = url
  link.download = `${song.name}.mid`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export class LibraryView {
  songs: LibraryEntry[] = []
  groups: Group[] = []
  collection: Collection = 'all'
  private query = ''
  private previews = new Map<string, Song | null>()
  private navMain = document.getElementById('nav-main')!
  private navGroups = document.getElementById('nav-groups')!
  private grid = document.getElementById('song-grid')!

  constructor(private onOpen: (entry: LibraryEntry) => void) {
    const search = document.getElementById('search') as HTMLInputElement
    search.addEventListener('input', () => {
      this.query = search.value
      this.renderGrid()
    })
    const sort = document.getElementById('sort') as HTMLSelectElement
    sort.value = settings.librarySort
    sort.addEventListener('change', () => {
      settings.librarySort = sort.value as LibrarySort
      saveSettings()
      this.renderGrid()
      sort.blur()
    })
    document.getElementById('add-group')!.addEventListener('click', () => this.createGroup())
  }

  // the song's notes changed: redraw its thumbnail
  forgetPreview(id: string) {
    this.previews.delete(id)
  }

  // group that newly imported songs go into
  get targetGroup() {
    return this.groups.some(g => g.id === this.collection) ? this.collection : undefined
  }

  async refresh() {
    ;[this.songs, this.groups] = await Promise.all([listSongs(), listGroups()])
    this.groups.sort((a, b) => a.name.localeCompare(b.name))
    if (this.collection !== 'all' && this.collection !== 'favorites' && !this.targetGroup) this.collection = 'all'
    this.render()
  }

  render() {
    this.renderNav()
    this.renderGrid()
  }

  private inCollection(song: LibraryEntry, collection = this.collection) {
    if (collection === 'all') return true
    if (collection === 'favorites') return !!song.favorite
    return song.group === collection
  }

  private collectionName() {
    if (this.collection === 'all') return t('allSongs')
    if (this.collection === 'favorites') return t('favorites')
    return this.groups.find(g => g.id === this.collection)?.name ?? ''
  }

  // --- sidebar ---

  private renderNav() {
    this.navMain.replaceChildren(this.navItem('all', 'music', t('allSongs')), this.navItem('favorites', 'star', t('favorites')))
    this.navGroups.replaceChildren(
      ...(this.groups.length ? this.groups.map(g => this.navItem(g.id, 'folder', g.name, g)) : [make('p', 'nav-empty', t('noGroups'))]),
    )
  }

  private navItem(id: Collection, iconName: IconName, label: string, group?: Group) {
    const item = make('div', 'nav-item' + (this.collection === id ? ' active' : ''))
    item.dataset.id = id
    item.tabIndex = 0
    item.setAttribute('role', 'button')
    item.innerHTML = icon(iconName)
    const name = make('span', 'nav-label', label)
    item.append(name, make('span', 'nav-count', String(this.songs.filter(s => this.inCollection(s, id)).length)))

    item.addEventListener('click', () => {
      if (this.collection === id) return
      this.collection = id
      this.render()
    })
    item.addEventListener('keydown', e => e.key === 'Enter' && item.click())

    if (group) {
      const more = iconButton('more', t('more'), 'icon-btn xs nav-more')
      more.addEventListener('click', e => {
        e.stopPropagation()
        toggleMenu(more, () => [
          { label: t('rename'), icon: 'pencil', action: () => this.renameGroup(group, name) },
          { label: t('delete'), icon: 'trash', danger: true, action: () => this.removeGroup(group) },
        ])
      })
      item.append(more)
      item.addEventListener('dblclick', () => this.renameGroup(group, name))
    }

    // songs can be dragged onto any collection
    item.addEventListener('dragover', e => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      item.classList.add('drop')
    })
    item.addEventListener('dragleave', () => item.classList.remove('drop'))
    item.addEventListener('drop', e => {
      e.preventDefault()
      item.classList.remove('drop')
      const song = this.songs.find(s => s.id === e.dataTransfer?.getData(DRAG_TYPE))
      if (song) this.moveTo(song, id)
    })
    return item
  }

  // --- grid ---

  private renderGrid() {
    const inCollection = this.songs.filter(s => this.inCollection(s))
    const q = this.query.trim().toLowerCase()
    const visible = inCollection.filter(s => s.name.toLowerCase().includes(q)).sort(SORTERS[settings.librarySort])
    const minutes = Math.round(inCollection.reduce((sum, s) => sum + s.duration, 0) / 60)

    document.getElementById('collection-title')!.textContent = this.collectionName()
    document.getElementById('collection-meta')!.textContent = `${plural(inCollection.length)} · ${minutes} min`
    document.getElementById('empty-library')!.hidden = this.songs.length > 0
    this.grid.hidden = this.songs.length === 0

    if (!visible.length) {
      const message = q ? t('noResults') : this.collection === 'favorites' ? t('noFavorites') : t('emptyGroup')
      this.grid.replaceChildren(make('p', 'grid-empty', message))
      return
    }
    const cards = visible.map(song => this.card(song))
    this.grid.replaceChildren(...cards.map(c => c.card))
    requestAnimationFrame(() => cards.forEach(c => this.drawThumb(c.canvas, c.song)))
  }

  private card(song: LibraryEntry) {
    const card = make('article', 'card')
    card.draggable = true

    const thumb = make('div', 'thumb')
    const canvas = make('canvas')
    const play = iconButton('play', t('practice'), 'thumb-play')
    thumb.append(canvas, play)
    thumb.addEventListener('click', () => this.onOpen(song))

    const title = make('h3', 'card-title', song.name)
    title.title = song.name
    title.addEventListener('dblclick', () => this.renameSong(song, title))
    const favorite = iconButton(song.favorite ? 'starFilled' : 'star', song.favorite ? t('unfavorite') : t('favorite'))
    favorite.classList.toggle('fav-on', !!song.favorite)
    favorite.setAttribute('aria-pressed', String(!!song.favorite))
    favorite.addEventListener('click', () => this.toggleFavorite(song))
    const more = iconButton('more', t('more'))
    more.dataset.tipPos = 'end'
    more.addEventListener('click', () => toggleMenu(more, () => this.songMenu(song, title)))
    const head = make('div', 'card-head')
    head.append(title, favorite, more)

    const meta = make('p', 'card-meta', `${formatDuration(song.duration)} · ${song.notes} ${t('notes')}`)
    const group = this.groups.find(g => g.id === song.group)
    if (group && this.collection !== group.id) meta.append(make('span', 'chip', group.name))
    const best = bestAccuracy(song.runs)
    if (best >= 0) {
      const chip = make('span', `chip score ${scoreClass(best)}`, `${t('best')} ${Math.round(best * 100)} %`)
      chip.title = `${song.runs!.length} ${t('runs')}`
      meta.append(chip)
    }
    const played = make('p', 'card-meta', song.playedAt ? `${t('lastPlayed')} ${relativeTime(song.playedAt)}` : t('neverPlayed'))

    const body = make('div', 'card-body')
    body.append(head, meta, played)
    card.append(thumb, body)

    card.addEventListener('dragstart', e => {
      e.dataTransfer!.setData(DRAG_TYPE, song.id)
      e.dataTransfer!.effectAllowed = 'move'
      card.classList.add('dragging')
    })
    card.addEventListener('dragend', () => card.classList.remove('dragging'))
    return { card, canvas, song }
  }

  private preview(entry: LibraryEntry) {
    if (!this.previews.has(entry.id)) {
      try {
        const song = parseMidi(entry.data, entry.name)
        assignHands(song, settings.handAssign, settings.splitPoint)
        this.previews.set(entry.id, song)
      } catch {
        this.previews.set(entry.id, null)
      }
    }
    return this.previews.get(entry.id)
  }

  private drawThumb(canvas: HTMLCanvasElement, entry: LibraryEntry) {
    const song = this.preview(entry)
    const { clientWidth: width, clientHeight: height } = canvas
    if (!song || !width) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = width * dpr
    canvas.height = height * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    drawNoteMap(ctx, song, width, height, n => (n.hand === 'L' ? settings.leftColor : settings.accent))
    if (!entry.runs?.length) return
    const cell = (BUCKET / song.duration) * width
    heatMap(entry.runs, song.duration).forEach((value, i) => {
      if (value < 0.1) return
      ctx.fillStyle = `rgba(255, 77, 77, ${0.3 + value * 0.7})`
      ctx.fillRect(i * cell, height - 3, cell + 0.5, 3)
    })
  }

  private songMenu(song: LibraryEntry, title: HTMLElement): MenuItem[] {
    return [
      { label: t('practice'), icon: 'play', action: () => this.onOpen(song) },
      { label: t('rename'), icon: 'pencil', action: () => this.renameSong(song, title) },
      {
        label: song.favorite ? t('unfavorite') : t('favorite'),
        icon: song.favorite ? 'starFilled' : 'star',
        action: () => this.toggleFavorite(song),
      },
      { heading: t('group') },
      { label: t('noGroup'), icon: 'music', checked: !song.group, action: () => this.setGroup(song, undefined) },
      ...this.groups.map(g => ({
        label: g.name,
        icon: 'folder' as const,
        checked: song.group === g.id,
        action: () => this.setGroup(song, g.id),
      })),
      { label: t('newGroup'), icon: 'folderPlus', action: () => this.createGroup(song) },
      'separator',
      ...(song.runs?.length ? [{ label: t('resetProgress'), icon: 'reset' as const, action: () => this.resetProgress(song) }] : []),
      { label: t('exportMidi'), icon: 'download', action: () => exportMidi(song) },
      { label: t('delete'), icon: 'trash', danger: true, action: () => this.removeSong(song) },
    ]
  }

  // --- actions ---

  private async renameSong(song: LibraryEntry, title: HTMLElement) {
    const name = await editInline(title, song.name)
    if (name && name !== song.name) {
      song.name = name
      await saveSong(song)
    }
    this.render()
  }

  private async toggleFavorite(song: LibraryEntry) {
    song.favorite = !song.favorite
    await saveSong(song)
    this.render()
  }

  private async setGroup(song: LibraryEntry, group: string | undefined) {
    song.group = group
    await saveSong(song)
    this.render()
  }

  private async moveTo(song: LibraryEntry, collection: Collection) {
    if (collection === 'favorites') {
      song.favorite = true
      toast(t('addedToFavorites'))
    } else if (collection === 'all') {
      song.group = undefined
      toast(t('removedFromGroup'))
    } else {
      song.group = collection
      toast(format('movedTo', { name: this.groups.find(g => g.id === collection)?.name ?? '' }))
    }
    await saveSong(song)
    this.render()
  }

  private async resetProgress(song: LibraryEntry) {
    const runs = song.runs
    song.runs = []
    await saveSong(song)
    this.render()
    toast(format('progressReset', { name: song.name }), {
      label: t('undo'),
      run: async () => {
        song.runs = runs
        await saveSong(song)
        this.render()
      },
    })
  }

  private async removeSong(song: LibraryEntry) {
    await deleteSong(song.id)
    this.songs = this.songs.filter(s => s !== song)
    this.render()
    toast(format('songDeleted', { name: song.name }), {
      label: t('undo'),
      run: async () => {
        await saveSong(song)
        this.refresh()
      },
    })
  }

  private async createGroup(song?: LibraryEntry) {
    const group: Group = { id: crypto.randomUUID(), name: t('newGroup'), createdAt: Date.now() }
    await saveGroup(group)
    this.groups.push(group)
    if (song) await this.setGroup(song, group.id)
    else this.renderNav()
    const label = this.navGroups.querySelector<HTMLElement>(`[data-id="${group.id}"] .nav-label`)
    if (label) this.renameGroup(group, label)
  }

  private async renameGroup(group: Group, label: HTMLElement) {
    const name = await editInline(label, group.name)
    if (name && name !== group.name) {
      group.name = name
      await saveGroup(group)
      this.groups.sort((a, b) => a.name.localeCompare(b.name))
    }
    this.render()
  }

  private async removeGroup(group: Group) {
    const members = this.songs.filter(s => s.group === group.id)
    for (const song of members) {
      song.group = undefined
      await saveSong(song)
    }
    await deleteGroup(group.id)
    if (this.collection === group.id) this.collection = 'all'
    await this.refresh()
    toast(format('groupDeleted', { name: group.name }), {
      label: t('undo'),
      run: async () => {
        await saveGroup(group)
        for (const song of members) {
          song.group = group.id
          await saveSong(song)
        }
        this.refresh()
      },
    })
  }
}
