import { motion } from '../../lib/motion.js'
import { FrameScrubber } from '../film/scrubber.js'

// The rendered printer. It lies over the morph's last shape and prints once by the clock when the shape has settled. Then window
// light crosses the paper, three times with long rests, and it stays still. Scrolling back brings the plain shape back.
const PRINT = 44, LIGHT = 60, FPS = [22, 20]        // as in web/film/receipt.py
const REST = [1.2, 5.8], PASSES = 3                 // seconds before the first pass, and after each
const SETTLED = 0.42                                // seconds of the morph's own clock

class Player extends FrameScrubber {
  tick(t) { this.raf = requestAnimationFrame(this.tick); if (this.urls && this.state !== 'refused' && this.onScreen) this.play?.(t) }
  wanted(i) { return Math.abs(i - Math.floor(this.cur)) <= this.win }
}

export function printer(root) {
  const canvas = Object.assign(document.createElement('canvas'), { className: 'um-print' }), again = root.querySelector('.job__again')
  canvas.ariaHidden = 'true'
  let film = null, on = false, t0 = 0, shown = -1
  const load = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting || motion.paused) return
    load.disconnect()
    film = new Player(canvas, { manifest: '/receipt/manifest.json', window: 4, keyEvery: 4, transparent: true, reducedMotion: false })
    film.resize = () => {}; film.ready.then((r) => { if (r.ok) { canvas.width = film.frameW; canvas.height = film.frameH } })
    film.play = (now) => {
      const s = on ? Math.max(0, (now - t0) / 1000) : 0, T = PRINT / FPS[0]
      const length = LIGHT / FPS[1], after = s - T - REST[0], pass = Math.floor(after / (length + REST[1])), q = after - pass * (length + REST[1])
      const f = s < T ? Math.min(PRINT - 1, s * FPS[0]) : after < 0 ? PRINT : PRINT + (pass < PASSES ? Math.min(LIGHT - 1, q * FPS[1]) : LIGHT - 1)
      const i = Math.floor(f), next = Math.min(i + 1, PRINT + LIGHT - 1), k = s < T ? 0 : f - i
      film.cur = f; film.manage(i)
      const a = film.bmp.get(i) ?? film.bmp.get(film.nearest(i)), b = film.bmp.get(next)
      canvas.style.opacity = on && a ? 1 : 0
      again.toggleAttribute('data-on', on && s > T + 0.6)
      if (!a || f === shown) return
      shown = f
      const { ctx } = film; ctx.globalAlpha = 1; ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(a, 0, 0, canvas.width, canvas.height)
      if (k && b) { ctx.globalAlpha = k; ctx.drawImage(b, 0, 0, canvas.width, canvas.height) }
    }
  }, { rootMargin: '120% 0px' })
  load.observe(root)
  motion.subscribe((paused) => { if (!paused && !film) { load.unobserve(root); load.observe(root) } })
  again.addEventListener('click', () => { t0 = performance.now() })
  return {
    /** tau: seconds into the last state, on the morph's clock. y: how far the shape still is from its place. */
    at(tau, y) {
      if (!canvas.isConnected) root.querySelector('.um-cam').append(canvas)
      canvas.style.translate = `0 ${y}px`
      const now = tau > SETTLED; if (now && !on) t0 = performance.now() + 250
      on = now
    },
  }
}
