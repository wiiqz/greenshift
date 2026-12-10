/* Wake slider, from studio-web templates/handfeel/elements/wake-slider.
   Ported from Bencho's "Wake slider" by Lorenzo Cabra (github.com/cabralorenzo/bencho, MIT, (c) 2026 Lorenzo Cabra; see
   web/public/LICENSE-bencho.txt). Thin bars, solid up to the value. When the value sweeps past a bar it takes energy from the speed of
   the hand, and every bar loses energy at the same rate, so the bars crossed longest ago have fallen furthest. That falloff
   is the wake; nothing draws it. Ours: any range, as many bars as fit, a value that rides the hand, a light wake under a
   passing pointer, the page's Pause switch, and no sound. */
import { motion } from '../../lib/motion.js'

const GAP = 7, RISE = 0.7, BIG = 50
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

export function wakeSlider(wrap, { min, max, value, label, describe, onInput }) {
  const track = wrap.querySelector('.hf-wk-track'), field = wrap.querySelector('.hf-wk-bars')
  let bars = [], energy = new Float32Array(0), v = value, raf = 0, drag = null, over = null

  const frac = () => (v - min) / (max - min)
  const index = (f) => clamp(Math.floor(f * bars.length), 0, bars.length - 1)

  function build() {
    const w = field.clientWidth, bar = parseFloat(getComputedStyle(wrap).getPropertyValue('--bar')) || 6
    const n = Math.max(12, Math.floor((w + GAP) / (bar + (bar < 6 ? 5 : GAP))))
    if (n === bars.length) return
    field.innerHTML = '<span class="hf-wk-bar"></span>'.repeat(n)
    bars = [...field.children]
    energy = new Float32Array(n)
    paint()
  }
  function paint() {
    const f = frac(), n = bars.length
    bars.forEach((b, i) => { b.toggleAttribute('data-on', i === 0 || (i + 0.5) / n <= f); b.style.setProperty('--i', Math.min(1, i / (n * f)).toFixed(3)) })
    wrap.style.setProperty('--at', f.toFixed(5))
    track.setAttribute('aria-valuenow', v)
    track.setAttribute('aria-valuetext', describe(v))
  }
  function paintEnergy() {
    for (let i = 0; i < bars.length; i++) {
      const e = energy[i]
      bars[i].style.transform = e ? `scaleY(${(1 + e * RISE).toFixed(3)})` : ''
      bars[i].style.setProperty('--e', e.toFixed(3))
    }
  }
  function loop() {
    if (raf) return
    let prev = performance.now()
    const run = (now) => {
      const dt = Math.min(0.05, (now - prev) / 1000); prev = now
      const fall = Math.exp(-dt * 6.5)   // every bar loses energy at one rate: that IS the wake
      let live = false
      for (let i = 0; i < energy.length; i++) {
        energy[i] *= fall
        if (energy[i] < 0.002) energy[i] = 0; else live = true
      }
      paintEnergy()
      raf = live ? requestAnimationFrame(run) : 0   // parks itself when everything has settled
    }
    raf = requestAnimationFrame(run)
  }
  function wake(a, b, push) {
    if (motion.paused || push <= 0) return
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) energy[i] = Math.max(energy[i], Math.min(1, push))
    loop()
  }
  const pushOf = (speed) => 1 - Math.exp(-speed / 900)   // saturates: a flick can't throw the bars into the words

  // move the value, waking every bar it passes; speed in px/s
  function to(next, speed) {
    const a = index(frac())
    v = clamp(Math.round(next), min, max)
    if (speed > 0) wake(a, index(frac()), pushOf(speed))
    paint(); onInput(v)
  }
  const at = (x) => { const r = field.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1) }
  const valueAt = (x) => min + at(x) * (max - min)

  // pointer: down on the track, move and up on window
  function onDown(e) {
    if (e.button !== 0 || drag) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), speed: 0, decided: e.pointerType === 'mouse' }
    over = null
    try { track.setPointerCapture(e.pointerId) } catch { /* scripted pointer */ }
    if (drag.decided) to(valueAt(e.clientX), 500)
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp)
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return
    // touch: decide once whether this is a horizontal drag (the slider) or a vertical one (the page scrolls)
    if (!drag.decided) {
      const dx = Math.abs(e.clientX - drag.x), dy = Math.abs(e.clientY - drag.y)
      if (dx + dy < 6) return
      if (dy > dx) { end(); return }
      drag.decided = true
    }
    const now = performance.now(), dt = Math.max(0.008, (now - drag.t) / 1000)
    drag.speed = drag.speed * 0.5 + (Math.abs(e.clientX - drag.x) / dt) * 0.5   // smoothed: one jittery frame can't fake a fling
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now
    to(valueAt(e.clientX), drag.speed)
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return
    if (e.type === 'pointerup' && !drag.decided) to(valueAt(e.clientX), 900)   // a tap sets the value
    end()
  }
  function end() {
    try { track.releasePointerCapture(drag.id) } catch { /* never captured */ }
    drag = null
    removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp)
  }
  // a mouse passing over the bars stirs them a little, so they answer before they are held
  function onPass(e) {
    if (drag || e.pointerType !== 'mouse') return
    const now = performance.now(), x = e.clientX
    if (over) wake(index(at(over.x)), index(at(x)), pushOf(Math.abs(x - over.x) / Math.max(0.008, (now - over.t) / 1000)) * 0.4)
    over = { x, t: now }
  }
  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const page = e.key === 'PageUp' || e.key === 'PageDown', step = e.shiftKey || page ? BIG : 1
    const next = { ArrowRight: v + step, ArrowUp: v + step, PageUp: v + step, ArrowLeft: v - step, ArrowDown: v - step, PageDown: v - step, Home: min, End: max }[e.key]
    if (next === undefined) return
    e.preventDefault()
    to(next, step === BIG || e.key === 'Home' || e.key === 'End' ? 1400 : 600)   // a key is a small, quick step: a little wake
  }

  for (const [k, val] of Object.entries({ role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max })) track.setAttribute(k, val)
  track.addEventListener('pointerdown', onDown)
  track.addEventListener('pointermove', onPass)
  track.addEventListener('pointerleave', () => { over = null })
  track.addEventListener('keydown', onKey)
  build(); onInput(v)
  new ResizeObserver(build).observe(field)
  motion.subscribe((paused) => { if (paused) { energy.fill(0); paintEnergy() } })

  // once, as the slider comes into view, a wake runs from the first bar to the value
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return
    io.disconnect()
    const t0 = performance.now(), last = index(frac())
    let from = 0
    const run = (now) => {
      if (drag || motion.paused) return
      const k = Math.min(1, (now - t0) / 650), i = Math.min(last, Math.round((1 - (1 - k) ** 2) * last))
      wake(Math.min(from, bars.length - 1), Math.min(i, bars.length - 1), 0.8); from = i
      if (k < 1) requestAnimationFrame(run)
    }
    requestAnimationFrame(run)
  }, { threshold: 0.6 })
  io.observe(track)
}
