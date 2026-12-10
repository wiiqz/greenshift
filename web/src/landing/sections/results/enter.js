// From studio-web templates/enter-kinds/enter.js (I4-S2, MIT): a section assembles itself by role, in reading order.
// Boxes are [data-enter-box]. Inside a box, [data-enter] parts start in phases (data-phase, or the role's own), 30-80 ms
// apart, with each phase's spread capped at 0.36 s. A box plays once, when enough of it is in view. Boxes already on the
// first screen at load are left finished. Kept: up, left, line, fade. finish() is ours: it ends everything for the Pause switch.

const PHASE = { up: 1, left: 1, line: 2, fade: 4 }
const readingOrder = (a, b) => { const r = a.getBoundingClientRect(), s = b.getBoundingClientRect(); return Math.abs(r.top - s.top) > 16 ? r.top - s.top : r.left - s.left }

export function enterKinds(root, opts = {}) {
  const o = { threshold: 0.3, container: 0.085, item: 0.05, spread: 0.36, phaseGap: 0.05, ...opts }
  const boxes = [...root.querySelectorAll('[data-enter-box]')]
  const members = (box) => [...box.querySelectorAll('[data-enter]')]
  const show = (els) => els.forEach((el) => el.classList.add('in'))

  function place(box, t0) {
    const phases = new Map()
    for (const el of members(box)) {
      const ph = +(el.dataset.phase ?? PHASE[el.dataset.enter])
      if (!phases.has(ph)) phases.set(ph, [])
      phases.get(ph).push(el)
    }
    let t = t0
    for (const ph of [...phases.keys()].sort((a, b) => a - b)) {
      const list = phases.get(ph).sort(readingOrder), n = list.length
      const step = n > 1 ? Math.min(o.item, o.spread / (n - 1)) : 0
      list.forEach((el, i) => el.style.setProperty('--d', (t + i * step).toFixed(3) + 's'))
      t += (n - 1) * step + o.phaseGap
    }
    return members(box)
  }

  const vh = innerHeight, done = new Set()
  for (const box of boxes) {
    const r = box.getBoundingClientRect()
    if (r.top < vh * 0.9 && r.bottom > 0) { done.add(box); members(box).forEach((el) => el.removeAttribute('data-enter')) }
  }
  root.classList.add('ek')

  const seen = (e) => e.isIntersecting && (e.intersectionRatio >= o.threshold || e.intersectionRect.height >= innerHeight * o.threshold)
  const io = new IntersectionObserver((entries) => {
    const batch = entries.filter((e) => seen(e) && !done.has(e.target)).map((e) => e.target)
    batch.forEach((box) => { done.add(box); io.unobserve(box) })
    batch.sort(readingOrder).forEach((box, k) => show(place(box, k * o.container)))
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) })
  boxes.forEach((box) => { if (!done.has(box)) io.observe(box) })

  return {
    finish() { io.disconnect(); root.querySelectorAll('[data-enter]').forEach((el) => el.removeAttribute('data-enter')) },
  }
}
