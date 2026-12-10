import './section.css'
import { GradientMap } from '../../lib/gradient-map.js'
import { chooseWindow, clock, grams, slots } from '../../lib/forecast.js'
import { motion } from '../../lib/motion.js'
import { actingHeadline } from './acting-headline.js'

// The recorded day as light behind 48 slats. A clean hour lets the light climb; a dirty one keeps it low and dark.
const plan = chooseWindow(slots, 24)
const lo = Math.min(...grams), hi = Math.max(...grams)
const clean = grams.map((g) => (hi - g) / (hi - lo))
const glsl = (a) => a.map((v) => v.toFixed(4)).join(',')

const SHADE = /* glsl */ `
const float CLEAN[96] = float[96](${glsl(clean)});
const float SLATS = 48.;
float cleanAt(float x){ float p = clamp(x, 0., .9999) * 96. - .5; int i = int(max(floor(p), 0.)); return mix(CLEAN[i], CLEAN[min(i + 1, 95)], clamp(p - float(i), 0., 1.)); }
vec3 shade(vec2 uv, vec2 q, float t){
  // u_a: pointer x, pointer strength, opening 0..1, top of the light (share of height from the bottom)
  // u_b: clean window from, to, how far the shaft has fallen, where it starts (from the top)
  float s = uv.x * SLATS, k = floor(s), f = fract(s);
  float near = exp(-pow((k + .5) / SLATS - u_a.x, 2.) * 700.) * u_a.y;
  // each slat is a shallow lens: it shows a slice of the day a little wider than itself
  float bend = (f - .5) * (1. - 2.2 * pow(abs(f - .5), 2.));
  float x = (k + .5 + bend * 2.6) / SLATS;
  float c = cleanAt(x);
  float wave = .035 * sin(t * .35 + k * .33) + .02 * sin(t * .23 - k * .81);
  float top = u_a.w * (.2 + .8 * pow(c, 1.15) + wave * (.4 + c) + near * .16) * mix(.12, 1., u_a.z);
  float y = 1. - uv.y;
  float v = smoothstep(top, top * .12 - .05, y) * (.12 + .88 * smoothstep(.3, .95, c));
  v += near * .07;
  v *= .9 + .16 * f;                                                   // lit edge to shaded edge
  vec3 col = ramp(v);
  float win = smoothstep(u_b.x - .001, u_b.x + .001, (k + .5) / SLATS) * (1. - smoothstep(u_b.y - .001, u_b.y + .001, (k + .5) / SLATS));
  float beam = step(uv.y, u_b.w + (1. - u_b.w) * u_b.z) * step(u_b.w, uv.y) * win;   // the shaft falls from the open o
  col = mix(col, u_bg * (.93 + .09 * f), beam);
  float gap = smoothstep(.0, .035, f) * smoothstep(1., .965, f);
  return mix(col * .72, col, gap);
}`

export function mount(root) {
  const light = root.querySelector('.hero__light'), canvas = root.querySelector('.hero__canvas')
  const read = root.querySelector('.hero__read'), job = root.querySelector('.hero__job')
  const reduced = motion.paused
  const phone = matchMedia('(max-width: 767px)')
  const css = getComputedStyle(document.documentElement), token = (n) => css.getPropertyValue(n).trim()

  // the window snaps outward to whole slats, two quarter hours each
  const from = Math.floor(plan.from / 2) / 48, to = Math.ceil(plan.to / 2) / 48
  const params = { a: [0.5, 0, reduced ? 1 : 0, 0.5], b: [from, to, reduced ? 1 : 0, 0] }
  const gm = new GradientMap(canvas, {
    field: { shade: SHADE }, params, bg: token('--color-clean'), motion: 1,
    stops: [[0, '#00384b'], [0.2, '#00506a'], [0.46, '#2f86a0'], [0.72, '#8cc5d4'], [1, '#eaf6f3']],
  })
  const title = root.querySelector('.hero__title')
  const size = () => {
    const box = light.getBoundingClientRect(), t = title.getBoundingClientRect()
    params.a[3] = phone.matches ? 0.38 : 0.56
    params.b[3] = phone.matches ? 0.62 : (t.bottom - box.top - t.height * 0.06) / box.height   // under the o's lower stroke
    gm.kick?.()
  }
  size(); addEventListener('resize', size); document.fonts.ready.then(size)

  // job chip: waits at midnight, then moves to the clean hour when the headline opens
  const place = (p) => {
    const W = light.clientWidth, H = light.clientHeight, w = job.offsetWidth
    const x0 = phone.matches ? 14 : parseFloat(css.getPropertyValue('--pad')) || 60
    const x1 = ((from + to) / 2) * W - w / 2
    job.style.transform = `translate(${x0 + (x1 - x0) * p}px, ${H - (phone.matches ? 78 : 88)}px)`
  }
  const ease = (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2)
  let p = reduced ? 1 : 0
  place(p)
  addEventListener('resize', () => place(p))

  const tween = (ms, step, after) => {
    const t0 = performance.now()
    const frame = (now) => {
      const k = document.hidden ? 1 : Math.min(1, (now - t0) / ms)
      step(k); gm.kick?.()
      if (k < 1) requestAnimationFrame(frame); else after?.()
    }
    requestAnimationFrame(frame)
  }
  if (!reduced) {
    tween(1200, (k) => { params.a[2] = 1 - (1 - k) ** 4 })
    setTimeout(() => tween(700, (k) => { params.b[2] = k * k * (3 - 2 * k) }), 900)
    setTimeout(() => tween(1100, (k) => { p = ease(k); place(p) }), 500)
  }
  actingHeadline(root.querySelector('[data-act]'), { still: reduced })
  if (!gm.failed) motion.subscribe((paused) => (paused ? gm.pause() : gm.play()))

  // pointer: the slats under it open, and the hour reads out
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return
  let target = 0, raf = 0
  const settle = () => {
    raf = 0
    params.a[1] += (target - params.a[1]) * 0.18
    gm.kick?.()
    if (Math.abs(target - params.a[1]) > 0.004) raf = requestAnimationFrame(settle)
  }
  root.addEventListener('pointermove', (e) => {
    const box = light.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = e.clientY - box.top
    const i = Math.max(0, Math.min(95, Math.floor(x * 96))), on = y > box.height * 0.46 && !e.target.closest('a, .hero__copy')
    params.a[0] = x; target = on ? 1 : 0.35
    read.toggleAttribute('data-on', on)
    if (on) {
      read.firstElementChild.textContent = clock(slots[i].timestamp)
      read.lastElementChild.textContent = `${Math.round(grams[i])} g per kWh`
      read.style.transform = `translate(${Math.min(e.clientX - box.left + 16, box.width - read.offsetWidth - 12)}px, ${y - 46}px)`
    }
    if (!raf) raf = requestAnimationFrame(settle)
  })
  root.addEventListener('pointerleave', () => { target = 0; read.removeAttribute('data-on'); if (!raf) raf = requestAnimationFrame(settle) })
}
