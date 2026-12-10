import { motion } from '../../lib/motion.js'
import { stage } from '../hero/index.js'
import { chart } from '../year/index.js'
import { FrameScrubber } from './scrubber.js'

// One shot from the hero to the year, rendered in Cycles from the same data (web/film/scene.py) and scrubbed by the scroll.
// It starts on the hero's own picture and ends as the live chart: the last frames chase the chart's place on the page, and
// when they are on it the chart takes over. No smooth-scroll library; the frames ease towards the scroll (frame-scrubber).
const LEAD = 0.45                                            // screens: the headline leaves, the light settles into frame 0
const PACE = [[0, 0], [0.13, 0.2], [0.47, 0.47], [1, 1]]     // scroll to film: slow while the words are read
const PHONE_PACE = [[0, 0], [0.2, 0.34], [0.64, 0.62], [1, 1]]
const PHONE_END = 0.6                                        // a phone's chart stands upright, so there the film ends on the lit year
const FIELD = { x: 78.55 / 1920, y: 226.1 / 1200, w: 1762.9 / 1920, h: 747.8 / 1200 }   // the year inside the last frame
const phone = matchMedia('(max-width: 767px)')
const clamp = (x) => Math.max(0, Math.min(1, x))
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
const mix = (a, b, k) => a + (b - a) * k
const pace = (s, keys) => { const i = Math.max(1, keys.findIndex(([at]) => s <= at)), [a, p] = keys[i - 1], [b, q] = keys[i]; return mix(p, q, (s - a) / (b - a)) }

class Film extends FrameScrubber {
  tick(t) {
    this.raf = requestAnimationFrame(this.tick)
    if (!this.urls || this.state === 'refused' || !this.onScreen) return
    const dt = Math.min(0.1, (t - (this.lastT ?? t)) / 1000); this.lastT = t
    if (this.reducedMotion) this.cur = this.target
    else if (Math.abs(this.target - this.cur) > this.count * 0.45) this.cur = this.target               // a jump, such as a menu link
    else this.cur += (this.target - this.cur) * (1 - (1 - this.damping) ** (dt * 60))
    if (Math.abs(this.target - this.cur) < 0.02) this.cur = this.target
    const c = Math.round(this.cur); this.manage(c)
    const at = this.nearest(c); this.paint?.(this.cur / (this.count - 1), at >= 0 ? this.bmp.get(at) : null)
  }
  async fetchAll(order) {                                                                                // a phone skips the frames it never shows
    const last = Math.ceil(PHONE_END * (this.count - 1)) + 1, rest = order.filter((i) => i > last)
    if (phone.matches) phone.addEventListener('change', () => super.fetchAll(rest), { once: true })
    await super.fetchAll(phone.matches ? order.filter((i) => i <= last) : order)
  }
  wanted(i) { return Math.abs(i - Math.round(this.cur)) <= this.win }
  show(img, x, y, w, h) {                                                                                // edges run on past the frame
    const key = [x, y, w, h].map(Math.round).join() + `,${this.canvas.width},${this.canvas.height}`
    if (img === this.last && key === this.at) return
    this.last = img; this.at = key
    const { ctx, canvas: { width: W, height: H } } = this, iw = img.width, ih = img.height, r = x + w, b = y + h
    if (y > 0) ctx.drawImage(img, 0, 0, iw, 1, x, 0, w, y + 1)
    if (b < H) ctx.drawImage(img, 0, ih - 1, iw, 1, x, b - 1, w, H - b + 1)
    if (x > 0) ctx.drawImage(img, 0, 0, 1, 1, 0, 0, x + 1, H)
    if (r < W) ctx.drawImage(img, iw - 1, 0, 1, 1, r - 1, 0, W - r + 1, H)
    ctx.drawImage(img, x, y, w, h)
  }
}

export function mount(root) {
  const canvas = root.querySelector('.shot__film'), light = root.querySelector('.hero__light'), text = root.querySelector('.shot__words')

  // I7-B9 (studio-web replicas/I7-B9): words take their ink one after another under the scroll. Colour only.
  const words = []
  text.replaceChildren(...text.textContent.split(/([ \n]+)/).map((part) => {
    if (!part.trim()) return part
    const span = Object.assign(document.createElement('span'), { className: 'w', textContent: part }); words.push(span); return span
  }))
  const ink = (k) => words.forEach((w, i) => { const v = Math.round(clamp(k * (words.length + 2) - i) * 100); if (w.ink !== v) { w.ink = v; w.style.setProperty('--ink', `${v}%`) } })

  root.classList.toggle('shot--still', motion.paused)                                                     // three stills need less road
  let lead = 0, landed = null, ready = false, leave = 0
  const land = (on) => { if (on === landed) return; landed = on; chart.land(on); clearTimeout(leave); if (on) leave = setTimeout(() => { canvas.style.visibility = 'hidden' }, 260); else canvas.style.visibility = '' }   // the chart fades in over it

  const film = new Film(canvas, { manifest: '/film/manifest.json', window: 8, keyEvery: 8, dprCap: 1.5, damping: 0.16, reducedMotion: false })
  film.paint = (p, img) => {
    const { width: W, height: H } = canvas, dpr = W / canvas.clientWidth
    if (img) {
      ready = true
      // frame 0 lies on the hero: as wide as the screen, standing on its bottom edge. Then it covers the screen.
      const s = Math.max(W / img.width, H / img.height), k = smooth(0, 0.2, p)
      let w = mix(W, img.width * s, k), h = mix(W * 0.625, img.height * s, k), x = mix(0, (W - img.width * s) / 2, k), y = mix(H - W * 0.625, (H - img.height * s) / 2, k)
      const j = phone.matches ? 0 : smooth(0.84, 1, p)
      if (j) {
        const r = chart.fig.getBoundingClientRect(), o = canvas.getBoundingClientRect(), fw = (r.width * dpr) / FIELD.w, fh = (r.height * dpr) / FIELD.h
        x = mix(x, (r.left - o.left) * dpr - fw * FIELD.x, j); y = mix(y, (r.top - o.top) * dpr - fh * FIELD.y, j); w = mix(w, fw, j); h = mix(h, fh, j)
      }
      film.show(img, x, y, w, h)
    }
    const shown = ready ? smooth(0.8, 1, lead) : 0, end = phone.matches ? smooth(PHONE_END - 0.07, PHONE_END, p) : Number(p > 0.9)
    canvas.style.opacity = shown
    root.style.setProperty('--dawn', end)
    stage.sleep(shown === 1 || end === 1)
    const [in0, out0] = phone.matches ? [0.2, 0.36] : [0.17, 0.5]                                            // a phone's words stand on the dark floor
    text.style.opacity = smooth(in0, in0 + 0.06, p) * (1 - smooth(out0, out0 + (phone.matches ? 0.03 : 0.06), p)); ink(clamp((p - in0 - 0.03) / (phone.matches ? 0.1 : 0.2)))
    const tone = (phone.matches ? end > 0.5 : p > 0.72) ? 'light' : 'dark'
    if (root.dataset.tone !== tone) { root.dataset.tone = tone; dispatchEvent(new Event('scroll')) }          // the bar takes the new tone
    chart.near(phone.matches ? end > 0.8 : p > 0.986)
    if (!phone.matches) land(p > 0.996)
  }

  const read = () => {
    const vh = root.querySelector('.shot__stage').offsetHeight, y = -root.getBoundingClientRect().top, run = root.offsetHeight - vh - LEAD * vh - 0.08 * vh
    lead = clamp(y / (LEAD * vh)); stage.lead(root.classList.contains('shot--none') ? 0 : smooth(0, 0.8, lead))
    const s = clamp((y - LEAD * vh) / run), end = phone.matches ? PHONE_END : 1
    let p = pace(s, phone.matches ? PHONE_PACE : PACE) * end
    if (motion.paused) p = phone.matches ? (s < 0.2 ? 0 : s < 0.9 ? 0.336 : end) : s < 0.2 ? 0 : s < 0.62 ? 0.4 : s < 0.9 ? 0.62 : 1     // stills, no travel
    film.set(p * ((film.count ?? 120) - 1))
  }
  addEventListener('scroll', read, { passive: true }); addEventListener('resize', read); film.ready.catch(() => ({})).then((r) => {
    if (!r.ok || !film.blobs.some(Boolean)) { root.classList.add('shot--none'); film.paint = null; stage.lead(0); stage.sleep(false); root.dataset.tone = 'dark'; chart.near(true); chart.land(true) }   // no film: the hero, then the chart
    read()
  })
  motion.subscribe(read); read()
}
