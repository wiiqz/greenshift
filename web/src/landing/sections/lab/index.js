import { grams as readable } from '../../../format.ts'
import { baton, hold } from '../../lib/baton.js'
import { validation } from '../../lib/forecast.js'
import { wakeSlider } from './wake-slider.js'

// The same estimate as the campus estimate on the dashboard (src/components/impact/ImpactView.tsx) and `wattwindow report`.
const HOURS = 15, WATTS = 77
const { run_now_gco2_kwh: now, scheduled_gco2_kwh: scheduled } = validation.backtest['8h']
function avoided(machines) {
  const kwh = machines * HOURS * 52 * (WATTS / 1000)
  const [value, unit] = readable(kwh * (now - scheduled))
  return [value, unit === 't' ? 'tonnes' : unit]
}
const count = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'machine' : 'machines'}`

const WAVE = 1200, REST = 3600                                // ms: the last machine's start and stop are in wake-slider.css

export function mount(root) {
  const row = root.querySelector('[data-element="wake-slider"]')
  const out = Object.fromEntries([...root.querySelectorAll('[data-v]')].map((el) => [el.dataset.v, el]))
  wakeSlider(row, {
    min: 1, max: 2000, value: 500, label: 'Machines in the lab',
    describe: (n) => `${count(n)}, ${avoided(n).join(' ')} of CO2e avoided in a year`,
    onInput: (n) => {
      [out.value.textContent, out.unit.textContent] = avoided(n)
      out.machines.textContent = count(n)
    },
  })

  // Twice, the chosen machines wait at 12 W and start again. A touch or Pause finds them running.
  baton.join(root, {
    view: row.querySelector('.hf-wk-bars'),
    async play(signal) {
      const waiting = (on) => row.toggleAttribute('data-waiting', on)
      signal.addEventListener('abort', () => waiting(false))
      for (const last of [false, true]) {
        waiting(true); await hold(WAVE + REST, signal)
        waiting(false); await hold(last ? WAVE : WAVE + REST, signal)
      }
    },
  })
}
