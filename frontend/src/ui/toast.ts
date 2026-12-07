const DURATION = 5000

export function toast(message: string, action?: { label: string; run: () => void }) {
  let container = document.getElementById('toasts')
  if (!container) {
    container = Object.assign(document.createElement('div'), { id: 'toasts', className: 'toasts' })
    container.setAttribute('role', 'status')
    document.body.append(container)
  }
  const el = Object.assign(document.createElement('div'), { className: 'toast' })
  el.append(Object.assign(document.createElement('span'), { textContent: message }))

  const dismiss = () => {
    el.classList.add('leaving')
    setTimeout(() => el.remove(), 200)
  }
  if (action) {
    const button = Object.assign(document.createElement('button'), { className: 'toast-action', textContent: action.label })
    button.addEventListener('click', () => {
      action.run()
      dismiss()
    })
    el.append(button)
  }
  container.append(el)
  setTimeout(dismiss, DURATION)
}
