import { grams as readable } from '../../../format.ts'
import { validation } from '../../lib/forecast.js'
import { wakeSlider } from './wake-slider.js'

// The same estimate as ScaleSimulator on the dashboard (src/components/ImpactReceipts.tsx) and `wattwindow report`.
const HOURS = 15, WATTS = 77
const { run_now_gco2_kwh: now, scheduled_gco2_kwh: scheduled } = validation.backtest['8h']
function avoided(machines) {
  const kwh = machines * HOURS * 52 * (WATTS / 1000)
  const [value, unit] = readable(kwh * (now - scheduled))
  return [value, unit === 't' ? 'tonnes' : unit]
}
const count = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'machine' : 'machines'}`

export function mount(root) {
  const out = Object.fromEntries([...root.querySelectorAll('[data-v]')].map((el) => [el.dataset.v, el]))
  wakeSlider(root.querySelector('[data-element="wake-slider"]'), {
    min: 1, max: 2000, value: 500, label: 'Machines in the lab',
    describe: (n) => `${count(n)}, ${avoided(n).join(' ')} of CO2e avoided in a year`,
    onInput: (n) => {
      [out.value.textContent, out.unit.textContent] = avoided(n)
      out.machines.textContent = count(n)
    },
  })
}
