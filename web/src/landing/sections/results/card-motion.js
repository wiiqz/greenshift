// From studio-web templates/card-motion, `formations` (I4-V2, MIT): one deck re-forms into arrangements, each card going from
// where it is right now to its new pose, so a change can be interrupted at any point. 900 ms, 18 ms apart.
// Ours: arrange(box) returns a pose per card { x, y (px from the floor's left end), r (deg), z, pile }. Only cards that
// change pile take a turn in the stagger and lift off the page; the rest of a pile closes up under them.

const DURATION = 900, STAGGER = 18, LIFT = 60, RATIO = 104 / 74
const clamp = (v) => Math.min(1, Math.max(0, v)), lerp = (a, b, t) => a + (b - a) * t
const rest = { lift: 0, lean: 0 }

// cubic-bezier(x1, y1, x2, y2) as a function of progress, by bisection
function bezier(x1, y1, x2, y2) {
  const on = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3
  return (x) => {
    if (x <= 0 || x >= 1) return clamp(x)
    let a = 0, b = 1; for (let i = 0; i < 20; i++) { const t = (a + b) / 2; if (on(x1, x2, t) < x) a = t; else b = t }
    return on(y1, y2, (a + b) / 2)
  }
}
const ease = bezier(0.77, 0, 0.175, 1)

/** onTurn(i): card i is halfway, so its face can change. */
export function formations(scene, cards, { arrange, widest, onTurn, onRest }) {
  let box = null, from = null, to = null, delay = [], turned = [], t0 = 0, raf = 0
  const now = cards.map(() => ({ ...rest }))

  function measure() {
    const W = scene.clientWidth, H = scene.clientHeight, cw = Math.round(Math.min(W * widest, (H * 0.224) / RATIO)), ch = Math.round(cw * RATIO)
    scene.style.setProperty('--cw', `${cw}px`); scene.style.setProperty('--ch', `${ch}px`)
    box = { W, H, cw, ch }
  }
  const paint = (i) => {
    const p = now[i], el = cards[i]
    el.style.transform = `perspective(1600px) translate3d(${p.x.toFixed(2)}px, ${(-p.y).toFixed(2)}px, ${(p.lift * LIFT).toFixed(1)}px) rotateY(${p.lean.toFixed(2)}deg) rotate(${p.r.toFixed(2)}deg)`
    el.style.zIndex = p.z
  }
  function land() {
    cancelAnimationFrame(raf); raf = 0
    cards.forEach((_, i) => { Object.assign(now[i], to[i], rest); if (!turned[i]) onTurn(i); turned[i] = true; paint(i) })
    onRest()
  }
  function frame(time) {
    const t = time - t0; raf = 0
    cards.forEach((_, i) => {
      const x = clamp((t - delay[i]) / DURATION), k = ease(x), a = from[i], b = to[i], p = now[i], flies = a.pile !== b.pile
      p.x = lerp(a.x, b.x, k); p.y = lerp(a.y, b.y, k); p.r = lerp(a.r, b.r, k)
      p.lift = lerp(a.lift, 0, k) + (flies ? Math.sin(Math.PI * k) : 0)
      p.lean = lerp(a.lean, 0, k) + (flies ? Math.sin(Math.PI * k) * Math.sign(b.x - a.x) * 10 : 0)
      // over every pile it crosses, but out of and into its own piles at its own depth
      const clear = Math.min(Math.abs(p.x - a.x), Math.abs(p.x - b.x)) > box.cw
      p.z = clear ? 200 + i : k < 0.5 ? a.z : b.z
      p.pile = k < 0.5 ? a.pile : b.pile
      if (k >= 0.5 && !turned[i]) { turned[i] = true; onTurn(i) }
      paint(i)
    })
    if (t < Math.max(...delay) + DURATION) raf = requestAnimationFrame(frame); else land()
  }

  /** Returns how long the move takes, in ms. */
  function go(jump) {
    to = arrange(box); turned = cards.map(() => false)
    if (jump || !from) { from = to; land(); return 0 }
    from = now.map((p) => ({ ...p }))
    // the slips with the farthest to go leave first, so their paths don't cross
    const flying = cards.map((_, i) => i).filter((i) => from[i].pile !== to[i].pile).sort((a, b) => Math.abs(to[b].x - from[b].x) - Math.abs(to[a].x - from[a].x) || from[b].y - from[a].y)
    delay = cards.map((_, i) => Math.max(0, flying.indexOf(i)) * STAGGER)
    t0 = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame)
    return Math.max(...delay) + DURATION
  }

  measure()
  new ResizeObserver(() => { const { W, H } = box; measure(); if (from && (W !== box.W || H !== box.H)) go(true) }).observe(scene)
  return { go, get box() { return box }, get moving() { return raf !== 0 } }
}
