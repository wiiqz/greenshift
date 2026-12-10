// One queue for everything that plays by itself, so two pieces never move at once. The baton is from studio-web's
// templates/story-loops, page-wide; ours plays each piece through once instead of looping.
//
//   const turn = baton.join(root, { wait: 2400, play: async (signal) => {
//     await tween(900, (t) => draw(travel(t)), signal)     // t runs 0 → 1; freezes in a hidden tab
//     await hold(3600, signal)
//   } })
//
// root     its section. The piece starts after `wait` ms with half of it on screen (or it filling half the screen),
//          no scrolling, no other piece playing, and 0.9 s after the last one.
// play     resolves when the piece is finished. It must end on the same still it started from.
// signal   aborts with signal.reason 'touch' | 'paused' | 'away'; tween and hold then reject, so nothing after them runs.
//          On 'touch' leave things where the visitor can take over. On the other two go back to the still, at once.
// Ends for good: a finished piece, or one whose section was clicked, dragged, typed or focused in. A finger that only scrolls
// past is not a touch. Cut short by Pause or by leaving, it waits and plays again from the start.
//
// Optional
//   view   the part that has to be half on screen instead of root, or a list if it takes several
//   hover  an element where a moving mouse counts as a touch too (let its own hover wait while the section has data-playing)
//   ready  false, then turn.ready(true) once the section's own entrance is over; turn.ready(false) sends the piece away again
// turn.stop() ends it for good.
// For tests and CSS: the section has data-playing while its piece plays; baton.playing is that section or null.
import { motion } from './motion.js'

const GAP = 900, QUIET = 250                                 // ms after the last piece, ms after the last scroll
const turns = new Set()
let playing = null, free = 0, scrolled = 0, timer = 0

const can = (t) => t.seen && t.open && !t.finger && !motion.paused

/** Call after anything that may let a piece start or make it leave. */
function update() {
  clearTimeout(timer)
  const now = performance.now()
  for (const t of turns) if (!can(t) || document.hidden) t.due = 0; else t.due ||= now + t.wait      // a hidden tab: start the wait again
  if (playing && !can(playing)) return cut(playing, motion.paused ? 'paused' : 'away')
  const next = [...turns].filter((t) => t.due).sort((a, b) => a.due - b.due)[0]
  if (playing || !next) return
  const at = Math.max(next.due, free, scrolled + QUIET)
  if (at > now) timer = setTimeout(update, at - now + 1); else start(next)
}

async function start(t) {
  const run = new AbortController()
  playing = t; t.run = run; t.root.dataset.playing = ''
  try { await t.play(run.signal) } catch (error) { if (!run.signal.aborted) console.error('A piece failed to play', error) }
  if (!run.signal.aborted) { turns.delete(t); t.end(); over(t) }
}

function over(t) {
  playing = null; t.run = null; t.due = 0; free = performance.now() + GAP
  delete t.root.dataset.playing
  update()
}

function cut(t, reason) { const { run } = t; run.abort(reason); over(t) }

function join(root, { wait = 2400, play, view = root, hover = null, ready = true }) {
  const t = { root, wait, play, open: ready, seen: false, finger: false, due: 0, run: null }
  const stop = () => { if (!turns.delete(t)) return; t.end(); if (t.run) cut(t, 'touch'); else update() }

  // capture, so a piece has let go before the control under the hand takes over
  const listen = { capture: true, passive: true }
  let far = 0, last = 0
  const stir = (e) => {                                      // a hand resting on the mouse while the page scrolls is not a visit
    if (e.pointerType !== 'mouse') return
    if (e.timeStamp - last > 400) far = 0
    last = e.timeStamp; far += Math.abs(e.movementX) + Math.abs(e.movementY)
    if (far > 24) stop()
  }
  const on = [
    [root, 'pointerdown', (e) => { if (e.pointerType === 'mouse' || t.run) stop(); else { t.finger = true; update() } }],
    [root, 'pointerup', () => { if (t.finger) stop() }],
    [root, 'pointercancel', () => { t.finger = false; update() }],   // the browser took the finger: it is scrolling
    [root, 'keydown', stop], [root, 'focusin', stop], [root, 'click', stop],
    ...(hover ? [[hover, 'pointermove', stir]] : []),
  ]
  for (const [el, type, fn] of on) el.addEventListener(type, fn, listen)
  const views = [view].flat(), shown = new Set()
  const io = new IntersectionObserver((list) => {
    for (const { target, intersectionRect: part, boundingClientRect: box, rootBounds } of list) {
      const enough = part.height > 0 && part.height >= 0.5 * Math.min(box.height, rootBounds?.height ?? innerHeight)
      if (enough) shown.add(target); else shown.delete(target)
    }
    t.seen = shown.size === views.length
    update()
  }, { threshold: Array.from({ length: 41 }, (_, i) => i / 40), rootMargin: '-64px 0px 0px' })                        // below the page's bar
  for (const el of views) io.observe(el)
  t.end = () => { io.disconnect(); for (const [el, type, fn] of on) el.removeEventListener(type, fn, listen) }

  turns.add(t)
  return { stop, ready(on) { if (t.open !== on) { t.open = on; update() } } }
}

addEventListener('scroll', () => { scrolled = performance.now() }, { passive: true })
document.addEventListener('visibilitychange', update)
motion.subscribe(update)

export const baton = { join, get playing() { return playing?.root ?? null } }

// ---------------------------------------------------------------- a piece's clock
/** A CSS cubic-bezier as a function (story-loops). */
export function bezier(x1, y1, x2, y2) {
  const at = (a, b, t) => ((1 - 3 * b + 3 * a) * t + 3 * b - 6 * a) * t * t + 3 * a * t
  return (x) => {
    if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1
    let lo = 0, hi = 1
    for (let i = 0; i < 20; i++) { const t = (lo + hi) / 2; if (at(x1, x2, t) < x) lo = t; else hi = t }
    return at(y1, y2, lo)
  }
}
export const travel = bezier(0.45, 0, 0.1, 1)                // something that crosses: leaves softly, settles for long

/** step(t) on every frame, t from 0 to 1. Time that passes in a hidden tab or a stall is not counted. */
export function tween(ms, step, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    let raf = 0, last = 0, spent = 0
    const frame = (now) => {
      if (last) spent += Math.min(now - last, 64)
      last = now
      step(Math.min(1, spent / ms))
      if (signal.aborted) return
      if (spent >= ms) { signal.removeEventListener('abort', off); resolve() } else raf = requestAnimationFrame(frame)
    }
    const off = () => { cancelAnimationFrame(raf); reject(signal.reason) }
    signal.addEventListener('abort', off, { once: true })
    raf = requestAnimationFrame(frame)
  })
}
export const hold = (ms, signal) => tween(ms, () => {}, signal)
