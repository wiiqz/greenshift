import { GradientMap } from '../../lib/gradient-map.js'
import { chooseWindow, clock, grams, slots } from '../../lib/forecast.js'
import { motion } from '../../lib/motion.js'
import { actingHeadline } from './acting-headline.js'

// The hero and the film share one stage. The film section reads where the light is and leads it into its first frame.
export const stage = { lead: () => {}, sleep: () => {} }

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
  float still = 1. - clamp(u_b.z - 1., 0., 1.), fall = min(u_b.z, 1.);      // past 1 the light comes to rest for the film's first frame
  float wave = still * (.035 * sin(t * .35 + k * .33) + .02 * sin(t * .23 - k * .81));
  float top = u_a.w * (.2 + .8 * pow(c, 1.15) + wave * (.4 + c) + near * .16) * mix(.12, 1., u_a.z);
  float y = 1. - uv.y;
  float v = smoothstep(top, top * .12 - .05, y) * (.12 + .88 * smoothstep(.3, .95, c));
  v += near * .07;
  v *= .9 + .16 * f;                                                   // lit edge to shaded edge
  vec3 col = ramp(v);
  float win = smoothstep(u_b.x - .001, u_b.x + .001, (k + .5) / SLATS) * (1. - smoothstep(u_b.y - .001, u_b.y + .001, (k + .5) / SLATS));
  float beam = step(uv.y, u_b.w + (1. - u_b.w) * fall) * step(u_b.w, uv.y) * win;   // the shaft falls from the open o
  col = mix(col, u_bg * (.93 + .09 * f), beam);
  float gap = smoothstep(.0, .035, f) * smoothstep(1., .965, f);
  return mix(col * .72, col, gap);
}`

// What is behind the open o: the sky of those hours, and the clean hour in yellow. Slat by slat, like the light below it.
const SKY = [[0, [0, 80, 106]], [0.5, [47, 134, 160]], [1, [140, 197, 212]]]
function sky(left, width) {
  const W = innerWidth, slat = W / 48, stops = []
  for (let k = Math.floor(left / slat); k * slat < left + width; k++) {
    const c = clean[Math.min(95, Math.max(0, k * 2 + 1))], j = c < 0.5 ? 0 : 1, f = (c - SKY[j][0]) * 2, rgb = SKY[j][1].map((v, i) => Math.round(v + (SKY[j + 1][1][i] - v) * f))
    const chosen = k >= Math.floor(plan.from / 2) && k < Math.ceil(plan.to / 2), a = k * slat - left, b = a + slat
    const tone = chosen ? 'var(--color-clean)' : `rgb(${rgb})`
    stops.push(`color-mix(in srgb, ${tone} 86%, #00384b) ${a.toFixed(1)}px ${(a + 1).toFixed(1)}px`, `${tone} ${(a + 1).toFixed(1)}px ${b.toFixed(1)}px`)
  }
  return { image: `linear-gradient(90deg, ${stops.join()})`, beam: Math.ceil(plan.to / 2) * slat - left }
}

export function mount(root) {
  const light = root.parentElement.querySelector('.hero__light'), canvas = light.querySelector('.hero__canvas')
  const read = light.querySelector('.hero__read'), job = light.querySelector('.hero__job'), axis = light.querySelector('.hero__axis')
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
  const title = root.querySelector('.hero__title'), time = light.querySelector('.hero__clock')
  // two more jobs from the dashboard's presets come in later. With a day to wait, the planner sends both to the same hour.
  const more = phone.matches || reduced ? [] : [['pytest -q', 6], ['ffmpeg', 8]].map(([name, hour], i) => {
    const el = Object.assign(document.createElement('p'), { className: 'hero__job', textContent: name }); el.ariaHidden = 'true'; el.style.opacity = 0
    light.insertBefore(el, job); return { el, hour, row: i + 1, p: 0, in: 0 }
  })
  // lead 0..1: the headline scrolls off, its shaft keeps pouring from the o, and light and chip settle into the film's first frame
  let lead = 0, fallen = reduced ? 1 : 0, p = reduced ? 1 : 0
  const mix = (a, b, k) => a + (b - a) * k
  const size = () => {
    const box = light.getBoundingClientRect(), t = title.getBoundingClientRect(), { width: W, height: H } = box
    params.a[3] = mix(phone.matches ? 0.38 : 0.56, (0.35 * W) / H, lead)
    const o = phone.matches ? 0.62 : (t.bottom - box.top - t.height * 0.06) / H                                // under the o's lower stroke
    params.b[3] = Math.max(0, phone.matches ? o - (box.top - root.getBoundingClientRect().top) / H : o)
    params.b[2] = fallen + (fallen === 1 ? lead : 0)
    axis.style.opacity = 1 - Math.min(1, lead * 3)
    // the job waits at midnight, then walks to the clean hour
    const h = job.offsetHeight, unit = W / 24, x1 = ((from + to) / 2) * W, floor = H - (phone.matches ? 78 : 88) + h / 2, w = job.offsetWidth
    const x0 = (phone.matches ? 14 : parseFloat(css.getPropertyValue('--pad')) || 60) + w / 2
    const cx = mix(x0, x1, p), cy = mix(floor, H - 1.08 * unit, lead)
    job.style.transform = `translate(${cx - w / 2}px, ${cy - h / 2}px) scale(${mix(1, (2.13 * unit) / w, lead)})`
    time.style.transform = `translate(${cx - time.offsetWidth / 2}px, ${floor - h / 2 - 30}px)`
    for (const m of more) {
      const gone = Math.min(1, lead * 3), up = Math.max(0, m.p - 0.55) / 0.45, y = floor - m.row * (h + 10) * up * up * (3 - 2 * up)
      m.el.style.transform = `translate(${mix(m.hour * unit, x1, m.p) - m.el.offsetWidth / 2}px, ${mix(y, cy, gone) - h / 2}px)`; m.el.style.opacity = m.in * (1 - gone)
    }
    gm.kick?.()
  }
  stage.lead = (next) => { if (next === lead && next === 1) return; lead = next; size() }
  size(); addEventListener('resize', size); document.fonts.ready.then(size)

  const ease = (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2)
  const tween = (ms, step, after) => {
    const t0 = performance.now()
    const frame = (now) => {
      const k = document.hidden ? 1 : Math.min(1, (now - t0) / ms)
      step(k); gm.kick?.()
      if (k < 1) requestAnimationFrame(frame); else after?.()
    }
    requestAnimationFrame(frame)
  }
  // the job's arrival opens the window: it walks first, then the o opens, then the light falls on it
  const head = actingHeadline(title, { still: reduced, sky })
  if (!reduced) {
    const after = (ms, go) => setTimeout(go, ms)
    tween(1200, (k) => { params.a[2] = 1 - (1 - k) ** 4 })
    after(400, () => { time.dataset.on = ''; tween(1250, (k) => { p = ease(k); time.textContent = clock(slots[Math.round(p * plan.from)].timestamp); size() }) })
    after(1480, head.open)
    after(1750, () => tween(480, (k) => { fallen = 1 - (1 - k) ** 2; size() }, () => after(300, head.drain)))
    after(3200, () => { delete time.dataset.on })
    const enter = (m, i) => () => {
      if (lead || asleep || motion.paused || document.hidden) return void after(2500, enter(m, i))
      tween(350, (k) => { m.in = k; size() }, () => after(500, () => tween(1250, (k) => { m.p = ease(k); size() }, () => { if (more[i + 1]) after(2400, enter(more[i + 1], i + 1)) })))
    }
    if (more.length) after(6000, enter(more[0], 0))
  }
  let asleep = false
  const run = () => { if (!gm.failed) (motion.paused || asleep ? gm.pause() : gm.play()); light.style.visibility = asleep ? 'hidden' : '' }
  stage.sleep = (on) => { if (on !== asleep) { asleep = on; run() } }                                        // behind the film
  motion.subscribe(run)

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
