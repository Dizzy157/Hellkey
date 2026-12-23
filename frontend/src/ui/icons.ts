// 24x24 line icons drawn with currentColor
const polygon = (count: number, outer: number, inner: number, offset = -Math.PI / 2) => {
  const points = []
  for (let i = 0; i < count * 2; i++) {
    const r = i % 2 ? inner : outer
    const a = offset + (i * Math.PI) / count
    points.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`)
  }
  return `M${points.join('L')}Z`
}

const gear = () => {
  const teeth = 8
  const points = []
  for (let i = 0; i < teeth; i++) {
    const a = (i * 2 * Math.PI) / teeth
    for (const [r, d] of [[7.4, -0.32], [10, -0.17], [10, 0.17], [7.4, 0.32]]) {
      points.push(`${(12 + r * Math.cos(a + d)).toFixed(2)} ${(12 + r * Math.sin(a + d)).toFixed(2)}`)
    }
  }
  return `<path d="M${points.join('L')}Z"/><circle cx="12" cy="12" r="3"/>`
}

const hand = '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v6M17 12v-1.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1.5a6 6 0 0 1-5-2.7L3.8 15.5a1.5 1.5 0 0 1 2.4-1.8L8 15.5"/>'
const letter = (text: string, x: number) =>
  `<text x="${x}" y="16.2" font-size="10" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui">${text}</text>`

const ICONS = {
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>',
  restart: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 3.5v5h5"/>',
  settings: gear(),
  library: '<rect x="3.5" y="4" width="4" height="16" rx="1"/><rect x="9.5" y="4" width="4" height="16" rx="1"/><path d="M15.4 5.6l3.3-.9 3.9 14.6-3.3.9z"/>',
  piano: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.5 4v9h2.5V4M14 4v9h2.5V4M8.75 13v7M15.25 13v7"/>',
  upload: '<path d="M12 15V3.5M7 8.5l5-5 5 5M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  pencil: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>',
  download: '<path d="M12 3.5V15M7 10l5 5 5-5M4 20h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  star: `<path d="${polygon(5, 9.5, 4.2)}"/>`,
  starFilled: `<path d="${polygon(5, 9.5, 4.2)}" fill="currentColor"/>`,
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  wait: '<path d="M6.5 3h11M6.5 21h11M8 3v3.5l4 5 4-5V3M8 21v-3.5l4-5 4 5V21"/>',
  timing: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M10 2.5h4M12 2.5V6"/>',
  listen: '<path d="M3.5 18v-6a8.5 8.5 0 0 1 17 0v6"/><path d="M20.5 19a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h2.5zM3.5 19a2 2 0 0 0 2 2H6a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3.5z"/>',
  handRight: hand,
  handLeft: `<g transform="matrix(-1 0 0 1 24 0)">${hand}</g>`,
  handsBoth: `<g transform="matrix(-0.7 0 0 0.7 15.4 3.4)" stroke-width="2.6">${hand}</g><g transform="matrix(0.7 0 0 0.7 8.6 3.4)" stroke-width="2.6">${hand}</g>`,
  speaker: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  gauge: '<path d="M4.2 18.5a9 9 0 1 1 15.6 0"/><path d="M12 13.5l4-4.5"/><circle cx="12" cy="13.5" r="1.3" fill="currentColor"/>',
  expand: '<path d="M8.5 3.5h-3a2 2 0 0 0-2 2v3M20.5 8.5v-3a2 2 0 0 0-2-2h-3M3.5 15.5v3a2 2 0 0 0 2 2h3M15.5 20.5h3a2 2 0 0 0 2-2v-3"/>',
  shrink: '<path d="M8.5 3.5v3a2 2 0 0 1-2 2h-3M20.5 8.5h-3a2 2 0 0 1-2-2v-3M3.5 15.5h3a2 2 0 0 1 2 2v3M15.5 20.5v-3a2 2 0 0 1 2-2h3"/>',
  loopStart: `<path d="M9 4.5H6v15h3"/>${letter('A', 15)}`,
  loopEnd: `<path d="M15 4.5h3v15h-3"/>${letter('B', 9)}`,
  loopOff: '<path d="M17 2.5l3.5 3.5-3.5 3.5M3.5 11V9.5a3.5 3.5 0 0 1 3.5-3.5h13.5M7 21.5L3.5 18 7 14.5M20.5 13v1.5a3.5 3.5 0 0 1-3.5 3.5H3.5"/><path d="M3 3l18 18" stroke-width="2.2"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>',
  reset: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 3.5v5h5"/><path d="M12 8v4l2.5 2"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7.5 4v16M16.5 4v16M3 9h4.5M3 15h4.5M16.5 9H21M16.5 15H21"/>',
  undo: '<path d="M8 4.5L3.5 9 8 13.5"/><path d="M3.5 9H14a6 6 0 0 1 0 12H9"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',
}

export type IconName = keyof typeof ICONS

export const icon = (name: IconName) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

// <i data-icon="name"></i> placeholders in the HTML become inline SVGs
export function hydrateIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('i[data-icon]').forEach(el => (el.outerHTML = icon(el.dataset.icon as IconName)))
}

export function setIcon(el: HTMLElement, name: IconName) {
  if (el.dataset.current === name) return
  el.dataset.current = name
  el.querySelector('svg')?.remove()
  el.insertAdjacentHTML('afterbegin', icon(name))
}
