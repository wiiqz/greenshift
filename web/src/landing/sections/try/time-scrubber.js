/* Time scrubber · Handfeel (studio-web templates/handfeel)
   Ported from Bencho's "Time scrubber" by Lorenzo Cabra (github.com/cabralorenzo/bencho, MIT, © 2026 Lorenzo Cabra;
   licence text in ./LICENSE-bencho.txt), rewritten and changed.

   A time over a ruler. Drag the ruler under the fixed mark and the time runs with it. On release the landing is decided
   at once: project() says where the hand's speed would carry the ruler, nearest() rounds that to a step, and one spring
   carries it there starting from the hand's own velocity, so a flick coasts and a slow release just settles.
   Changed here: no sound, no day tag on this clock, the page sets the scale and the mark (so the forecast can stand on
   the ruler), and the digits roll to the nearest quarter hour, so a hand that pauses always reads a time it can have. */
import { spring, velocityTracker, project, nearest } from './physics.js'
import { motion } from '../../lib/motion.js'

const DAY = 1440, STEP = 15
const FLICK = 1800, REACH = 1440   // px/s a flick is capped at, px it may coast
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
export const wrapDay = (m) => ((m % DAY) + DAY) % DAY

export function clock(m) {
  const t = wrapDay(Math.round(m)), h = Math.floor(t / 60)
  return `${h % 12 || 12}:${String(t % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** Four digit columns and AM/PM. `live` minutes are an odometer; otherwise every digit rolls once per change. */
export function digits(host, live) {
  const slot = (k, ds, on) => `<span class="hf-ts-col" data-slot="${k}"><span class="hf-ts-strip"${on ? ' data-live' : ''}>${[...ds].map((d) => `<span>${d}</span>`).join('')}</span></span>`
  host.innerHTML = `<span class="hf-ts-time">${slot('h1', '01')}${slot('h2', '0123456789')}<span class="hf-ts-colon">:</span>${slot('m1', '0123450', live)}${slot('m2', '01234567890', live)}</span><span class="hf-ts-mer"><span></span><span class="hf-ts-day"></span></span>`
  const cols = {}
  host.querySelectorAll('.hf-ts-col').forEach((el) => { cols[el.dataset.slot] = { el, strip: el.firstElementChild, d: -1, flip: false } })
  const [mer, day] = host.querySelector('.hf-ts-mer').children
  const set = (c, d) => {
    if (d === c.d) return
    c.d = d; c.flip = !c.flip
    c.strip.style.transform = `translateY(${-d * 1.3}em)`
    if (!motion.paused) c.strip.dataset.flip = c.flip ? 'a' : 'b'   // a short smear, restarted on every change
  }
  return (minutes, tag = '') => {
    const t = wrapDay(minutes), mm = t % 60, hr = Math.floor((t + 0.5) / 60) % 24, h12 = hr % 12 || 12   // the hour turns as 59 does
    cols.h1.el.toggleAttribute('data-off', h12 < 10)
    set(cols.h1, 1)
    set(cols.h2, h12 % 10)
    const m2 = mm % 10, m1 = Math.floor(mm / 10) + Math.max(0, m2 - 9)   // the tens carry only in the ones' last tenth
    if (live) {
      cols.m1.strip.style.transform = `translateY(${(-m1 * 1.3).toFixed(4)}em)`
      cols.m2.strip.style.transform = `translateY(${(-m2 * 1.3).toFixed(4)}em)`
    } else { set(cols.m1, m1); set(cols.m2, m2) }
    mer.textContent = hr < 12 ? 'AM' : 'PM'
    day.textContent = tag
  }
}

/** Hour names that slide with the time: `place(pos)` after `build(width, px, mark, every)`. */
export function hourLabels(host) {
  let els = [], px = 1, mark = 0, gap = 60
  return {
    build(width, scale, at, every) {
      px = scale; mark = at; gap = every * 60
      host.innerHTML = '<span class="hf-ts-hour"></span>'.repeat(Math.ceil(width / px / gap) + 2)
      els = [...host.children].map((el) => ({ el, text: '' }))
    },
    place(pos) {
      const first = Math.ceil((pos - mark / px) / gap - 0.5) * gap
      els.forEach((h, i) => {
        const m = first + i * gap, hr = wrapDay(m) / 60
        const text = hr === 0 ? 'Midnight' : hr === 12 ? 'Noon' : `${hr % 12} ${hr < 12 ? 'AM' : 'PM'}`
        if (text !== h.text) { h.text = text; h.el.textContent = text }
        h.el.style.transform = `translateX(${(mark + (m - pos) * px).toFixed(2)}px) translateX(-50%)`
      })
    },
  }
}

/**
 * ruler: the slider element. grips: other elements that may be dragged, when `shared` is on.
 * scale(): { width, px (per minute), mark (px from the left), minor (minutes per tick), every (hours per label), shared }.
 * onPaint(pos) runs on every frame it moves, onSettle() once when it lands.
 */
export function mount({ ruler, grips = [], readout, value, scale, onPaint, onSettle }) {
  ruler.innerHTML = '<div class="hf-ts-track" aria-hidden="true"><div></div><div></div></div><span class="hf-ts-mark"></span>'
  const [tickHost, hourHost] = ruler.firstElementChild.children
  const mark = ruler.lastElementChild
  const show = digits(readout, true), hours = hourLabels(hourHost)
  readout.setAttribute('aria-hidden', 'true')   // ten digits a column: the slider's value says the time instead
  let pos = value, goal = value, s = scale(), ticks = []

  // one spring carries every landing: a fling's coast, a key's step, a release's settle
  const sp = spring({ value: pos, dampingRatio: 0.92, response: 0.5, onUpdate: (x) => { pos = x; paint() }, onRest: () => settled() })

  // the digits follow in quarter hours: one way in a fling, whole and readable whenever the hand pauses
  const roll = spring({ value, dampingRatio: 1, response: 0.24, onUpdate: (m) => show(m) })
  let told = value
  show(value)

  function build() {
    s = scale()
    tickHost.innerHTML = '<span class="hf-ts-tick"></span>'.repeat(Math.ceil(s.width / s.px / s.minor) + 3)
    ticks = [...tickHost.children].map((el) => ({ el, kind: '' }))
    mark.style.left = `${s.mark}px`
    hours.build(s.width, s.px, s.mark, s.every)
    paint()
  }

  function paint() {
    const { px, minor } = s, reach = Math.max(s.mark, s.width - s.mark)
    const first = Math.ceil((pos - s.mark / px) / minor - 1) * minor
    ticks.forEach((t, i) => {
      const m = first + i * minor, x = (m - pos) * px, f = clamp(1 - (Math.abs(x) / reach) ** 2, 0, 1), w = wrapDay(m)
      const kind = w % 60 === 0 ? 'hour' : w % (minor === 5 ? 15 : 30) === 0 ? 'quarter' : 'five'
      if (kind !== t.kind) { t.kind = kind; t.el.dataset.kind = kind }
      t.el.style.transform = `translateX(${(s.mark + x).toFixed(2)}px) scaleY(${(0.5 + 0.5 * f).toFixed(3)})`
      t.el.style.opacity = (0.3 + 0.7 * f).toFixed(3)
    })
    hours.place(pos)
    const near = Math.round(pos / STEP) * STEP
    if (near !== told) {
      told = near
      const behind = near - roll.value
      if (motion.paused) roll.set(near)
      else { if (Math.abs(behind) > STEP) roll.set(near - Math.sign(behind) * STEP); roll.to(near) }   // never more than one step behind
    }
    onPaint(pos)
  }

  // the slider's value is the landing, not every frame on the way there
  function name(m) {
    ruler.setAttribute('aria-valuenow', wrapDay(Math.round(m)))
    ruler.setAttribute('aria-valuetext', clock(m))
  }
  const moving = (on) => ruler.parentElement.toggleAttribute('data-moving', on)

  function settled() { moving(false); name(pos); onSettle() }

  function goTo(to, velocity) {
    goal = to; name(to)
    if (motion.paused || (to === pos && !velocity)) { sp.set(to); settled(); return }
    moving(true)
    sp.to(to, velocity == null ? {} : { velocity })
  }
  const snap = (aim) => nearest(aim, [Math.floor(aim / STEP) * STEP, Math.ceil(aim / STEP) * STEP])

  /* the drag: the ruler runs under a fixed mark (left is later) */
  const vt = velocityTracker(100)
  let drag = null
  function onDown(e) {
    if (e.button !== 0 || drag || (e.currentTarget !== ruler && !s.shared)) return
    sp.stop()   // grabbed mid-flight: it stays exactly where the spring had got to
    drag = { id: e.pointerId, el: e.currentTarget, x: e.clientX, sx: e.clientX, sy: e.clientY, t: performance.now(), decided: e.pointerType !== 'touch' }
    vt.reset(); vt.add(e.clientX)
    try { drag.el.setPointerCapture(e.pointerId) } catch { /* scripted pointer */ }
    moving(true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return
    if (!drag.decided) {   // touch: a vertical swipe is the page's, a sideways one is ours
      const dx = Math.abs(e.clientX - drag.sx), dy = Math.abs(e.clientY - drag.sy)
      if (dx + dy < 6) return
      if (dy > dx) { onUp(e, true); return }
      drag.decided = true; drag.x = e.clientX
    }
    pos -= (e.clientX - drag.x) / s.px
    drag.x = e.clientX; drag.t = performance.now()
    vt.add(e.clientX)
    paint()
  }
  function onUp(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return
    const g = drag; drag = null
    try { g.el.releasePointerCapture(g.id) } catch { /* never captured */ }
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    // a hand that stopped before letting go threw nothing
    const vPx = performance.now() - g.t > 80 || cancelled === true || e.type === 'pointercancel' ? 0 : vt.get()
    const v = clamp(-vPx, -FLICK, FLICK) / s.px
    sp.set(pos)
    goTo(snap(pos + clamp(project(v, 0.994), -REACH / s.px, REACH / s.px)), v)
  }

  /* a trackpad's sideways swipe moves it too; vertical scrolling is never caught */
  let idle = 0
  function onWheel(e) {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || (e.currentTarget !== ruler && !s.shared)) return
    e.preventDefault()
    if (drag) return
    sp.stop(); moving(true)
    pos += e.deltaX / s.px; paint()
    clearTimeout(idle)
    idle = setTimeout(() => { if (!drag) { sp.set(pos); goTo(snap(pos), 0) } }, 120)
  }

  /* keys: a quarter hour, PageUp/Down an hour, Home/End the day's ends */
  function onKey(e) {
    if (drag) return
    const base = Math.round((sp.moving ? goal : pos) / STEP) * STEP, day = Math.floor(base / DAY) * DAY
    const to = { ArrowRight: base + STEP, ArrowUp: base + STEP, ArrowLeft: base - STEP, ArrowDown: base - STEP, PageUp: base + 60, PageDown: base - 60, Home: day, End: day + DAY - STEP }[e.key]
    if (to === undefined) return
    e.preventDefault()
    goTo(to)
  }

  for (const el of [ruler, ...grips]) {
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('wheel', onWheel, { passive: false })
  }
  ruler.addEventListener('keydown', onKey)
  build()

  return { build, goTo, jump(to) { sp.set(to); goal = to }, get busy() { return !!drag || sp.moving } }
}
