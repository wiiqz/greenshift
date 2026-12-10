// I3-23 A picture made of the records (studio-web templates/record-mosaic, after Fifty Thousand Names by Leo Scarin).
// Same parts: one canvas cell per record, hit-testing by arithmetic over an Int32Array, a ring, a card, keys that walk it.
// Ours is a fixed grid instead of a sorted sweep: one line per day, one step per hour. Lines run left to right, or top to
// bottom when turned() is true. A new order moves whole lines. The line being read is drawn wider, over its neighbours.
//
//   const m = initMosaic(fig, { items, lines, steps, order, colour(it), peak(it), empty, describe(it) → html, card, turned() })
//   items: { line, step, ... }; order: line numbers in the order to show them; peak: true for one item per line
//   m.open(ms, then)   draws the lines in, first to last
//   m.set(order, ms)   moves the lines to a new order
//   m.focus(k)         reads items[k] in the card, at once
//   m.travel(k)        → step(t): the reading glides from its cell to items[k], over the lines between; at t = 1 the card opens
//   m.shows(k)         is that record on the screen?
//   m.finish()         jumps to the end of whatever is moving

const SPREAD = 46        // lines that are opening at the same time while the picture draws in
const LINE = 14          // px: width of the line being read
const PEAK = 0.8         // lines a peak reaches over its neighbours on each side, so the peaks read as one band
const SAFE_TOP = 88      // px: the card stays below the page's bar
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const inOut = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2)

export function initMosaic(fig, { items, lines, steps, order, colour, peak, empty, describe, card, turned }) {
  const cv = fig.querySelector('.mo-all'), ctx = cv.getContext('2d'), strip = fig.querySelector('.mo-line'), sctx = strip.getContext('2d'), ring = fig.querySelector('.mo-ring')
  const grid = new Int32Array(lines * steps).fill(-1), place = new Int32Array(items.length)   // slot → record, record → slot
  const fills = items.map(colour), byLine = Array.from({ length: lines }, () => []), peaks = new Int32Array(lines)
  items.forEach((it, k) => { byLine[it.line].push(k); if (peak(it)) peaks[it.line] = k })

  const slot = new Float64Array(lines); let from = null, to = null, shown = order                            // where each line is, in lines
  let opened = 0, raf = 0, job = null, cursor = -1, flip = false, dpr = 1, W = 0, H = 0, L = 0, S = 0

  function arrange(next) {
    shown = next; to = new Float64Array(lines); next.forEach((line, n) => { to[line] = n })
    grid.fill(-1); items.forEach((it, k) => { place[k] = to[it.line] * steps + it.step; grid[place[k]] = k })
  }

  function layout() {
    W = fig.clientWidth; H = fig.clientHeight; if (!W || !H) return
    flip = turned(); dpr = Math.min(devicePixelRatio || 1, 3)
    L = (flip ? H : W) / lines; S = (flip ? W : H) / steps
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr)
    draw()
  }

  // edges snap to device pixels; a hairline of ground stays between the hours
  const edge = (n, size) => Math.round(n * size * dpr)
  const rect = (c, a0, a1, s0, s1) => (flip ? c.fillRect(s0, a0, s1 - s0, a1 - a0) : c.fillRect(a0, s0, a1 - a0, s1 - s0))
  const hair = () => Math.max(1, Math.round(dpr * 0.75))

  function draw() {
    ctx.clearRect(0, 0, cv.width, cv.height)
    const gap = hair(), end = edge(lines, L), front = opened * (lines + SPREAD)
    ctx.fillStyle = empty
    for (let s = 0; s < steps; s++) rect(ctx, 0, end, edge(s, S), edge(s + 1, S) - gap)
    const reach = (line) => clamp((front - slot[line]) / SPREAD) * steps
    for (let line = 0; line < lines; line++) {
      const r = reach(line); if (!r) continue
      const a0 = edge(slot[line], L), a1 = edge(slot[line] + 1, L), top = items[peaks[line]].step
      for (const k of byLine[line]) {
        const { step } = items[k]; if (step === top || Math.abs(step - top) > r) continue
        ctx.fillStyle = fills[k]
        rect(ctx, a0, a1, edge(step, S), edge(step + 1, S) - gap)
      }
    }
    // the peaks go on last, so the band they make stays whole while lines pass each other
    for (let line = 0; line < lines; line++) {
      if (!reach(line)) continue
      const { step } = items[peaks[line]]
      ctx.fillStyle = fills[peaks[line]]
      rect(ctx, Math.max(0, edge(slot[line] - PEAK, L)), Math.min(end, edge(slot[line] + 1 + PEAK, L)), edge(step, S), edge(step + 1, S) - gap)
    }
    if (cursor > -1) mark(cursor)
  }

  // the line that is being read, wider, with the ring on one hour; `at` and `step` are fractions while it travels
  function strike(line, at, step) {
    const wide = Math.max(LINE, L * 3), a = clamp((at + 0.5) * L - wide / 2, 0, lines * L - wide)
    const gap = hair(), len = flip ? cv.width : cv.height, w = Math.round(wide * dpr)
    strip.width = flip ? len : w; strip.height = flip ? w : len
    strip.style.width = `${strip.width / dpr}px`; strip.style.height = `${strip.height / dpr}px`
    for (const n of byLine[line]) { sctx.fillStyle = fills[n]; rect(sctx, 0, w, edge(items[n].step, S), edge(items[n].step + 1, S) - gap) }
    strip.style.transform = flip ? `translate(0, ${a}px)` : `translate(${a}px, 0)`
    const s0 = edge(step, S) / dpr, s1 = (edge(step + 1, S) - gap) / dpr
    const box = flip ? [s0, a, s1 - s0, wide] : [a, s0, wide, s1 - s0]
    Object.assign(ring.style, { transform: `translate(${box[0] - 4}px, ${box[1] - 4}px)`, width: `${box[2] + 8}px`, height: `${box[3] + 8}px` })
    return { a, wide, mid: (s0 + s1) / 2 }
  }

  function mark(k) {
    const it = items[k], show = opened === 1
    ring.hidden = strip.hidden = card.hidden = !show; if (!show) return
    const { a, wide, mid } = strike(it.line, slot[it.line], it.step)
    // the card: beside the line, or above it when turned so a finger does not cover it
    const cw = card.offsetWidth, ch = card.offsetHeight
    let x, y
    if (flip) {
      x = Math.min(W - cw, Math.max(0, mid - cw / 2)); y = a - ch - 14
      if (y < 0 || y + fig.getBoundingClientRect().top < SAFE_TOP) y = a + wide + 14
    } else {
      x = a + wide + 16; if (x + cw > W) x = a - cw - 16
      y = clamp(mid - ch / 2, 0, H - ch)
    }
    card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  function focus(k, live = false) {
    if (k === cursor || k < 0) return
    cursor = k; card.setAttribute('aria-live', live ? 'polite' : 'off'); card.hidden = opened !== 1
    card.removeAttribute('data-away'); card.innerHTML = describe(items[k]); mark(k)
  }

  function travel(k) {
    const a = items[cursor], b = items[k], mix = (p, q, t) => p + (q - p) * t
    card.setAttribute('data-away', '')
    return (t) => {
      if (t === 1) { cursor = -1; return focus(k) }
      const at = mix(slot[a.line], slot[b.line], t)
      strike(shown[Math.round(at)], at, mix(a.step, b.step, t))
    }
  }

  // one clock for both moves
  function run(ms, step, then) {
    cancelAnimationFrame(raf); const t0 = performance.now()
    job = () => { step(1); job = null; draw(); then?.() }
    const frame = (now) => { const t = clamp((now - t0) / ms); if (t === 1) return job(); step(t); draw(); raf = requestAnimationFrame(frame) }
    raf = requestAnimationFrame(frame)
  }
  const finish = () => { cancelAnimationFrame(raf); job?.() }

  const at = (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top
    const n = Math.floor((flip ? y : x) / L), s = Math.floor((flip ? x : y) / S)
    return n < 0 || n >= lines || s < 0 || s >= steps ? -1 : grid[n * steps + s]
  }
  // a mouse reads as it moves; a finger reads on a tap or a sideways drag, and an up-and-down one scrolls the page
  let down = null, scrub = false
  cv.addEventListener('pointerdown', (e) => { down = e; scrub = false })
  cv.addEventListener('pointermove', (e) => {
    if (job || opened !== 1 || fig.closest('[data-playing]')) return
    if (e.pointerType === 'touch' && !scrub) {
      const dx = Math.abs(e.clientX - down.clientX), dy = Math.abs(e.clientY - down.clientY)
      if (dx < 8 || dx < dy) return
      scrub = true
    }
    focus(at(e))
  })
  cv.addEventListener('click', (e) => { finish(); focus(at(e)) })

  // arrows walk the picture cell by cell, Page keys 30 lines, Home and End the ends
  fig.addEventListener('keydown', (e) => {
    const line = flip ? { ArrowDown: 1, ArrowUp: -1 } : { ArrowRight: 1, ArrowLeft: -1 }, step = flip ? { ArrowRight: 1, ArrowLeft: -1 } : { ArrowDown: 1, ArrowUp: -1 }
    const dl = line[e.key] ?? { PageDown: 30, PageUp: -30, Home: -lines, End: lines }[e.key] ?? 0, ds = step[e.key] ?? 0
    if (!dl && !ds || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault(); finish()
    const g = cursor > -1 ? place[cursor] : 0
    let n = clamp(Math.floor(g / steps) + dl, 0, lines - 1), s = (g % steps) + ds
    if (s >= 0 && s < steps && grid[n * steps + s] < 0) { s += ds; n = clamp(n + Math.sign(dl), 0, lines - 1) }   // step over an empty cell
    if (s < 0 || s >= steps) return
    focus(grid[n * steps + s], true)
    ring.scrollIntoView({ block: 'nearest' })
  })

  arrange(order); slot.set(to)
  new ResizeObserver(layout).observe(fig)
  layout()

  return {
    finish, travel,
    focus(k) { cursor = -1; focus(k) },
    shows(k) {
      if (!flip) return true
      const y = fig.getBoundingClientRect().top + (slot[items[k].line] + 0.5) * L
      return y > SAFE_TOP && y < innerHeight - LINE
    },
    open(ms, then) { finish(); if (!ms) { opened = 1; draw(); return then?.() } run(ms, (t) => { opened = 1 - (1 - t) ** 1.5 }, then) },
    set(next, ms) {
      finish(); from = slot.slice(); arrange(next)
      const step = (t) => { const k = inOut(t); for (let i = 0; i < lines; i++) slot[i] = from[i] + (to[i] - from[i]) * k }
      if (ms) run(ms, step); else { step(1); draw() }
    },
  }
}
