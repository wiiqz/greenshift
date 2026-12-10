// One motion state for the page. The switch (I3-08) lives in the nav; a page without one still follows the system setting.
//   motion.paused · motion.subscribe(fn(paused)) · loop(el, draw(t), still(t))
import { motionLoop, motionSwitch } from './motion-switch.js'

const storage = {
  get: (k) => { try { return localStorage.getItem('wattwindow:' + k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem('wattwindow:' + k, v) } catch { /* private mode */ } },
  clear: (k) => { try { localStorage.removeItem('wattwindow:' + k) } catch { /* private mode */ } },
}

export const motion = motionSwitch(document.getElementById('motion') ?? document.createElement('button'), {
  storage, labels: ['Pause motion', 'Play motion'],
})
export const loop = (el, draw, still) => motionLoop(el, draw, { motion, still })
