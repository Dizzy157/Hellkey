import { saveSettings, settings, type Settings } from './settings'
import { noteName } from './notation'
import { PRESETS, applyAccent, isHex } from './theme'

type Listener = (key: keyof Settings) => void
const store = settings as Record<string, unknown>

// every element with data-setting="<key>" is bound to settings[key]:
// segmented groups, toggle buttons, checkboxes, selects, ranges and colour inputs
export function initSettings(onChange: Listener) {
  const dialog = document.getElementById('settings') as HTMLDialogElement
  document.getElementById('open-settings')!.addEventListener('click', () => dialog.showModal())
  dialog.addEventListener('click', e => e.target === dialog && dialog.close())

  fillSplitOptions()
  document.querySelectorAll<HTMLElement>('[data-setting]').forEach(el => {
    const key = el.dataset.setting as keyof Settings
    const changed = (value: unknown) => {
      store[key] = value
      saveSettings()
      onChange(key)
    }
    if (el.classList.contains('segmented')) bindSegmented(el, key, changed)
    else if (el instanceof HTMLButtonElement) bindToggle(el, key, changed)
    else bindInput(el as HTMLInputElement | HTMLSelectElement, key, changed)
  })

  initAccent(onChange)
}

function bindSegmented(group: HTMLElement, key: keyof Settings, changed: (value: unknown) => void) {
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button[data-value]')]
  const sync = () =>
    buttons.forEach(b => {
      const active = b.dataset.value === String(store[key])
      b.classList.toggle('active', active)
      b.setAttribute('aria-pressed', String(active))
    })
  buttons.forEach(b =>
    b.addEventListener('click', () => {
      changed(b.dataset.value)
      sync()
      b.blur()
    }),
  )
  sync()
}

function bindToggle(button: HTMLButtonElement, key: keyof Settings, changed: (value: unknown) => void) {
  const sync = () => button.setAttribute('aria-pressed', String(Boolean(store[key])))
  button.addEventListener('click', () => {
    changed(!store[key])
    sync()
    button.blur()
  })
  sync()
}

function bindInput(el: HTMLInputElement | HTMLSelectElement, key: keyof Settings, changed: (value: unknown) => void) {
  const checkbox = el instanceof HTMLInputElement && el.type === 'checkbox' ? el : null
  const output = el.nextElementSibling instanceof HTMLOutputElement ? el.nextElementSibling : null
  const showValue = () => {
    if (!output) return
    const value = Number(el.value)
    output.textContent = `${Number((el as HTMLInputElement).step) < 1 ? value.toFixed(1) : value} ${output.dataset.unit}`
  }
  if (checkbox) checkbox.checked = Boolean(store[key])
  else el.value = String(store[key])
  showValue()

  el.addEventListener('input', () => {
    changed(checkbox ? checkbox.checked : typeof store[key] === 'number' ? Number(el.value) : el.value)
    showValue()
    // keep piano keys and Space from changing focused controls
    if (checkbox || el instanceof HTMLSelectElement) el.blur()
  })
}

export function fillSplitOptions() {
  const select = document.querySelector<HTMLSelectElement>('[data-setting="splitPoint"]')!
  const options = []
  for (let pitch = 48; pitch <= 72; pitch++) options.push(new Option(noteName(pitch, settings.naming), String(pitch)))
  select.replaceChildren(...options)
  select.value = String(settings.splitPoint)
}

function initAccent(onChange: Listener) {
  const picker = document.getElementById('accent-picker') as HTMLInputElement
  const hex = document.getElementById('accent-hex') as HTMLInputElement
  const swatches = document.getElementById('swatches')!

  const setAccent = (value: string, notify = true) => {
    settings.accent = value.toLowerCase()
    saveSettings()
    applyAccent(settings.accent)
    picker.value = hex.value = settings.accent
    swatches.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.color === settings.accent))
    if (notify) onChange('accent')
  }

  for (const color of PRESETS) {
    const button = document.createElement('button')
    button.type = 'button'
    button.style.background = color
    button.dataset.color = color
    button.setAttribute('aria-label', color)
    button.addEventListener('click', () => setAccent(color))
    swatches.append(button)
  }
  picker.addEventListener('input', () => setAccent(picker.value))
  hex.addEventListener('change', () => {
    const value = hex.value.trim().replace(/^#?/, '#')
    if (isHex(value)) setAccent(value)
    else hex.value = settings.accent
  })
  setAccent(settings.accent, false)
}
