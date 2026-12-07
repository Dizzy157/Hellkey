import { scoreClass, type Run } from '../game/progress'
import { formatDuration } from './home'
import { t, type TextKey } from './i18n'

const CIRCUMFERENCE = 2 * Math.PI * 52
const HISTORY = 12

const $ = (id: string) => document.getElementById(id)!
const percent = (value: number) => `${Math.round(value * 100)} %`

const SCORE_COLORS = { good: '#2ecc71', ok: '#ffb020', low: '#ff6b6b' }

const HAND_KEYS: Record<Run['hands'], TextKey> = { both: 'bothHands', left: 'leftHand', right: 'rightHand' }

function title(accuracy: number): TextKey {
  if (accuracy >= 0.97) return 'resultPerfect'
  if (accuracy >= 0.88) return 'resultGreat'
  if (accuracy >= 0.7) return 'resultGood'
  return 'resultKeepGoing'
}

interface ResultActions {
  again: () => void
  hard: (() => void) | null
}

// previous = runs before this one
export function showResults(run: Run, previous: Run[], actions: ResultActions) {
  const same = previous.filter(r => r.complete && r.mode === run.mode && r.hands === run.hands)
  const best = same.reduce((max, r) => Math.max(max, r.accuracy), -1)
  const last = same.at(-1)
  const score = scoreClass(run.accuracy)

  const ring = $('ring-value') as unknown as SVGCircleElement
  ring.style.stroke = SCORE_COLORS[score]
  ring.style.strokeDashoffset = String(CIRCUMFERENCE)
  requestAnimationFrame(() => (ring.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - run.accuracy))))

  $('results-accuracy').textContent = percent(run.accuracy)
  $('results-title').textContent = t(title(run.accuracy))
  $('results-sub').textContent = `${t(run.mode)} · ${t(HAND_KEYS[run.hands])} · ${run.tempo} %`
  $('res-hits').textContent = String(run.hits)
  $('res-errors').textContent = String(run.mode === 'wait' ? run.wrong : run.misses + run.wrong)
  $('res-errors-label').textContent = run.mode === 'wait' ? t('wrong') : t('mistakes')
  $('res-time').textContent = formatDuration(run.seconds)

  const delta = $('results-delta')
  delta.className = 'results-delta'
  if (best >= 0 && run.accuracy > best) {
    delta.textContent = t('newBest')
    delta.classList.add('up')
  } else if (last) {
    const diff = Math.round((run.accuracy - last.accuracy) * 100)
    delta.textContent = `${diff >= 0 ? '+' : ''}${diff} % ${t('vsLast')}`
    delta.classList.add(diff >= 0 ? 'up' : 'down')
  } else {
    delta.textContent = ''
  }

  const bars = [...same.slice(-(HISTORY - 1)), run].map((r, i, all) => {
    const bar = document.createElement('div')
    bar.className = `bar ${scoreClass(r.accuracy)}${i === all.length - 1 ? ' current' : ''}`
    bar.style.height = `${Math.max(6, r.accuracy * 100)}%`
    bar.title = `${new Date(r.at).toLocaleString()} · ${percent(r.accuracy)}`
    return bar
  })
  $('results-history').replaceChildren(...bars)
  $('results-history').hidden = bars.length < 2

  const hard = $('results-hard') as HTMLButtonElement
  hard.hidden = !actions.hard
  hard.onclick = () => {
    hideResults()
    actions.hard?.()
  }
  ;($('results-again') as HTMLButtonElement).onclick = () => {
    hideResults()
    actions.again()
  }
  $('results').hidden = false
}

export function hideResults() {
  $('results').hidden = true
}

$('results-close').addEventListener('click', hideResults)
