import { chooseWindow, clock, grams, slots } from '../../lib/forecast.js'
import { printer } from './print.js'
import { uiMorph } from './ui-morph.js'

// A job given at midnight with a day to wait, planned on the recorded forecast by the same rule as the server.
const plan = chooseWindow(slots, 24)
const midnight = Date.parse(slots[0].timestamp)
const job = {
  command: 'python train.py', label: 'Schedule job', grams, from: plan.from, to: plan.to,
  start: clock(plan.start), end: clock(plan.end), timeAt: (minutes) => clock(midnight + minutes * 60_000),
  now: Math.round(plan.now), then: Math.round(plan.then), percent: Math.round(plan.percent), share: (plan.then / plan.now) * 100,
}

export function mount(root) {
  root.classList.add('um-on')
  const print = printer(root)
  return uiMorph({
    section: root, root: root.querySelector('.um'), steps: [...root.querySelectorAll('.job__steps > li')], onFrame: print.at,
    states: ['button', 'wait', 'run', 'print'].map((type) => ({ type, ...job })),
  })
}
