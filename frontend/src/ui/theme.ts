export const PRESETS = ['#7c5cff', '#3fa7ff', '#00c2a8', '#ffb020', '#ff6b6b', '#e056fd']

export const isHex = (value: string) => /^#[0-9a-f]{6}$/i.test(value)

export function applyAccent(hex: string) {
  document.documentElement.style.setProperty('--accent', hex)
}

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// factor < 1 darkens, > 1 lightens
export function shade(hex: string, factor: number) {
  const [r, g, b] = rgb(hex).map(c => Math.min(255, Math.round(c * factor)))
  return `rgb(${r}, ${g}, ${b})`
}

export function withAlpha(hex: string, alpha: number) {
  return `rgba(${rgb(hex).join(', ')}, ${alpha})`
}

// dark text on light colours, white otherwise
export function readableText(color: string) {
  if (!isHex(color)) return '#fff'
  const [r, g, b] = rgb(color)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#111' : '#fff'
}
