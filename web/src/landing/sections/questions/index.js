import { validation } from '../../lib/forecast.js'
import { questions } from './qa.js'

export function mount(root) {
  // the three figures come from the model's test; the markup carries the same ones for a page without JS
  const day = validation.backtest['24h']
  const figures = { dirtier: day.percent_of_jobs_made_dirtier, saved: day.percent_saved, timetable: validation.backtest_fixed_timetable['24h'].percent_saved }
  root.querySelectorAll('[data-n]').forEach((el) => { el.textContent = figures[el.dataset.n].toFixed(1) })
  questions(root.querySelector('[data-qa]'))
}
