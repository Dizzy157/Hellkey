import { icon, type IconName } from './icons'

export type MenuItem =
  | { label: string; icon?: IconName; action: () => void; danger?: boolean; checked?: boolean }
  | { heading: string }
  | 'separator'

let current: { el: HTMLElement; close: () => void } | null = null

export function closeMenu() {
  current?.close()
}

export function openMenu(anchor: HTMLElement, items: MenuItem[]) {
  closeMenu()
  const menu = document.createElement('div')
  menu.className = 'menu'
  menu.setAttribute('role', 'menu')

  for (const item of items) {
    if (item === 'separator') {
      menu.append(Object.assign(document.createElement('hr'), { className: 'menu-sep' }))
    } else if ('heading' in item) {
      menu.append(Object.assign(document.createElement('div'), { className: 'menu-heading', textContent: item.heading }))
    } else {
      const button = document.createElement('button')
      button.className = 'menu-item' + (item.danger ? ' danger' : '')
      button.setAttribute('role', 'menuitem')
      button.innerHTML = item.icon ? icon(item.icon) : '<span class="icon"></span>'
      button.append(Object.assign(document.createElement('span'), { textContent: item.label }))
      if (item.checked) button.insertAdjacentHTML('beforeend', `<span class="menu-check">${icon('check')}</span>`)
      button.addEventListener('click', () => {
        closeMenu()
        item.action()
      })
      menu.append(button)
    }
  }

  document.body.append(menu)
  const rect = anchor.getBoundingClientRect()
  const { width, height } = menu.getBoundingClientRect()
  const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8)
  const top = rect.bottom + 6 + height > window.innerHeight ? rect.top - height - 6 : rect.bottom + 6
  menu.style.left = `${left}px`
  menu.style.top = `${Math.max(8, top)}px`
  anchor.setAttribute('aria-expanded', 'true')

  const outside = (e: PointerEvent) => !menu.contains(e.target as Node) && !anchor.contains(e.target as Node) && closeMenu()
  const escape = (e: KeyboardEvent) => e.key === 'Escape' && closeMenu()
  const close = () => {
    menu.remove()
    anchor.removeAttribute('aria-expanded')
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('keydown', escape)
    window.removeEventListener('resize', closeMenu)
    current = null
  }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('keydown', escape)
  window.addEventListener('resize', closeMenu)
  current = { el: menu, close }
  menu.querySelector<HTMLElement>('.menu-item')?.focus()
}

// toggles: a second click on the same anchor closes the menu
export function toggleMenu(anchor: HTMLElement, items: () => MenuItem[]) {
  if (anchor.getAttribute('aria-expanded') === 'true') closeMenu()
  else openMenu(anchor, items())
}
