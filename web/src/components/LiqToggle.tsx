/**
 * Liquid toggle (studio-web handfeel `liq-toggle`), a port of Bencho's "Liquid toggle" by Lorenzo Cabra
 * (github.com/cabralorenzo/bencho, MIT, (c) 2026 Lorenzo Cabra). Changed: typed, no sound, markup drawn by React.
 *
 * The droplet lengthens along its travel by its speed (area kept: scaleY = 1 / scaleX), and its shape has its own
 * underdamped spring, so it rounds out as it lands. Tap it, press its label, use Space or Enter, or drag it across.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { still } from './ui'

const TRACK = 92, THUMB = 36, PAD = 5
const SHUT = PAD, OPEN = TRACK - THUMB - PAD, MID = (SHUT + OPEN) / 2
const TAU = 2 * Math.PI
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

interface Grip { id: number; sx: number; sy: number; grab: number | null; moved: boolean; t: number; decided: boolean }

function attach(sw: HTMLButtonElement, thumb: HTMLElement, start: boolean, flipped: (on: boolean) => void) {
  let on = start, x = on ? OPEN : SHUT, vx = 0, s = 1, vs = 0, swell = 1, vsw = 0
  let raf = 0, grip: Grip | null = null, hot = false, draggedAt = -1e9

  const render = () => {
    thumb.style.transform = `translate(${x.toFixed(2)}px, -50%) scale(${(s * swell).toFixed(4)}, ${(swell / s).toFixed(4)})`
  }
  const flip = (next: boolean) => {
    if (next === on) return
    on = next
    flipped(on)
  }

  // One loop, three springs, explicit dt: position (damping 0.87), shape (0.45: it rounds out), hover swell.
  function loop() {
    if (raf) return
    let prev = performance.now()
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000), goal = on ? OPEN : SHUT
      prev = now
      if (still()) {
        if (!grip) x = goal
        vx = vs = vsw = 0
        s = swell = 1
        render()
        raf = grip ? requestAnimationFrame(step) : 0
        return
      }
      const pk = (TAU / 0.44) ** 2, pc = (2 * TAU * 0.87) / 0.44
      const sk = (TAU / 0.24) ** 2, sc = (2 * TAU * 0.45) / 0.24
      const wk = (TAU / 0.22) ** 2, wc = (2 * TAU) / 0.22
      const full = hot || grip ? 1.04 : 1
      for (let i = 0, n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n; i < n; i++) {
        if (grip) vx *= Math.exp(-10 * h) // a held droplet only moves when the hand does
        else { vx += (-pk * (x - goal) - pc * vx) * h; x += vx * h }
        const length = 1 + Math.min(0.45, Math.abs(vx) / 520) * 0.5
        vs += (-sk * (s - length) - sc * vs) * h; s += vs * h
        vsw += (-wk * (swell - full) - wc * vsw) * h; swell += vsw * h
      }
      const rest = !grip && Math.abs(x - goal) < 0.05 && Math.abs(vx) < 0.5 && Math.abs(s - 1) < 0.0005 && Math.abs(vs) < 0.005
        && Math.abs(swell - full) < 0.0005 && Math.abs(vsw) < 0.005
      if (rest) { x = goal; vx = vs = vsw = 0; s = 1; swell = full }
      render()
      raf = rest ? 0 : requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return
    grip = { id: e.pointerId, sx: e.clientX, sy: e.clientY, grab: null, moved: false, t: performance.now(), decided: e.pointerType !== 'touch' }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
    loop()
  }
  function move(e: PointerEvent) {
    const g = grip
    if (!g || g.id !== e.pointerId) return
    if (!g.decided) { // touch: a vertical swipe is the page's
      const dx = Math.abs(e.clientX - g.sx), dy = Math.abs(e.clientY - g.sy)
      if (dx + dy < 6) return
      if (dy > dx) return up(e)
      g.decided = true
    }
    const box = sw.getBoundingClientRect(), at = (e.clientX - box.left) * (TRACK / box.width), now = performance.now()
    if (g.grab === null) { g.grab = at - x; g.t = now; return } // taken at the first move, so a press never makes it jump
    const next = clamp(at - g.grab, SHUT, OPEN)
    if (Math.abs(next - x) > 0.4) g.moved = true
    vx = vx * 0.5 + ((next - x) / Math.max(0.008, (now - g.t) / 1000)) * 0.5
    g.t = now
    x = next
    render()
    flip(x > MID) // it flips as it passes the middle, not on release
    loop()
  }
  function up(e: PointerEvent) {
    const g = grip
    if (!g || e.pointerId !== g.id) return
    release()
    if (g.moved) draggedAt = performance.now() // the click that follows a drag is the drag, not a second toggle
    if (performance.now() - g.t > 90) vx = 0 // a hand that stopped before letting go threw nothing
    loop()
  }
  function release() {
    grip = null
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', up)
    removeEventListener('pointercancel', up)
  }
  // Space and Enter arrive here too: a button turns them into a click.
  function click() {
    if (performance.now() - draggedAt < 400) return
    flip(!on)
    loop()
  }
  const enter = (e: PointerEvent) => { if (e.pointerType !== 'touch') { hot = true; loop() } }
  const leave = () => { hot = false; loop() }

  sw.addEventListener('pointerdown', down)
  sw.addEventListener('pointerenter', enter)
  sw.addEventListener('pointerleave', leave)
  sw.addEventListener('click', click)
  render()

  return {
    set(next: boolean) { if (next !== on) { on = next; loop() } },
    destroy() {
      cancelAnimationFrame(raf)
      release()
      sw.removeEventListener('pointerdown', down)
      sw.removeEventListener('pointerenter', enter)
      sw.removeEventListener('pointerleave', leave)
      sw.removeEventListener('click', click)
    },
  }
}

export function LiqToggle({ on, onChange, label, children }: {
  on: boolean
  onChange: (on: boolean) => void
  label: string
  /** What the current state does. */
  children: ReactNode
}) {
  const id = useId()
  const sw = useRef<HTMLButtonElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)
  const control = useRef<ReturnType<typeof attach> | null>(null)
  const latest = useRef({ on, onChange })
  latest.current = { on, onChange }

  useEffect(() => {
    control.current = attach(sw.current!, thumb.current!, latest.current.on, (next) => latest.current.onChange(next))
    return () => { control.current?.destroy(); control.current = null }
  }, [])
  useEffect(() => control.current?.set(on), [on])

  return (
    <div data-element="liq-toggle" className="hf-lq">
      <label htmlFor={id} className="hf-lq-text">
        <span id={`${id}-name`} className="font-medium">{label}</span>
        <span id={`${id}-sub`} className="num text-label text-mute">{children}</span>
      </label>
      <button ref={sw} id={id} type="button" role="switch" aria-checked={on} aria-labelledby={`${id}-name`} aria-describedby={`${id}-sub`} className="hf-lq-sw">
        <span ref={thumb} aria-hidden className="hf-lq-thumb" />
      </button>
    </div>
  )
}
