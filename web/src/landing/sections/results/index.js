import { validation } from '../../lib/forecast.js'
import { motion } from '../../lib/motion.js'
import { enterKinds } from './enter.js'

const pct = (n) => `${n.toFixed(1)}%`
// the test period's boundaries are set in UTC
const day = (t, year) => new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year, timeZone: 'UTC' }).format(new Date(t.replace(' ', 'T')))

export function mount(root) {
  const { test, backtest } = validation
  const say = { hours: test.hours.toLocaleString('en-US'), from: day(test.from), to: day(test.to, 'numeric'), dirtier: pct(backtest['24h'].percent_of_jobs_made_dirtier) }
  for (const el of root.querySelectorAll('[data-v]')) el.textContent = say[el.dataset.v]

  const chart = root.querySelector('.results__rows'), rows = [...chart.children]
  chart.style.setProperty('--max', Math.max(...rows.map((r) => backtest[r.dataset.deadline].percent_saved_with_perfect_foresight)))
  for (const row of rows) {
    const b = backtest[row.dataset.deadline]
    row.style.setProperty('--v', b.percent_saved)
    row.style.setProperty('--b', b.percent_saved_with_perfect_foresight)
    row.querySelector('.results__n').textContent = pct(b.percent_saved)
    row.querySelector('[data-best]').textContent = pct(b.percent_saved_with_perfect_foresight)
    row.querySelector('.results__dirty b').textContent = pct(b.percent_of_jobs_made_dirtier)
  }

  if (motion.paused) return
  // Each row is its own box, so no bar grows off screen. Rows that arrive together still build as one picture.
  // On a narrow screen the bar is under its number, so more of the row has to show first.
  const enter = enterKinds(root, { threshold: matchMedia('(max-width: 1023px)').matches ? 0.75 : 0.5, phaseGap: 0.2 })
  motion.subscribe((paused) => { if (paused) enter.finish() })
}
