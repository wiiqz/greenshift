import { baton, hold, travel, tween } from '../../lib/baton.js'
import { chooseWindow, grams, slotsFrom } from '../../lib/forecast.js'
import { clock, digits, hourLabels, mount as scrubber, wrapDay } from './time-scrubber.js'

const START = 21 * 60                                        // 9:00 PM
const TOP = Math.ceil(Math.max(...grams) / 100) * 100        // the strip's height, in g per kWh
const at = (slot) => wrapDay(slot * 15) / 15                 // a quarter hour on the endless ruler → one of the recorded 96

export function mount(root) {
  const $ = (s) => root.querySelector(s)
  const tool = $('.try__tool'), ruler = $('.hf-ts-ruler'), strip = $('.try__strip'), bars = $('.try__bars')
  const due = $('.try__due'), read = $('.try__read'), live = $('[data-speak]')
  const wide = matchMedia('(min-width: 900px)')
  const showStart = digits($('[data-start]'), false), axis = hourLabels($('.try__axis'))
  $('[data-top]').textContent = TOP

  let pad = 20, pitch = 10, spare = 0, pool = []             // the strip: px before the first bar, px per bar, bars past each end
  let slot = null, hours = 24, plan = null, pos = START, reading = null, lit = null, answer = '', said = ''

  const measure = () => {
    const width = tool.clientWidth
    pad = parseFloat(getComputedStyle(tool).paddingLeft)
    pitch = (width - 2 * pad) / 96
    // Wide: the bars stand on the ruler, on one time axis, so both move with the hand pixel for pixel.
    // Narrow: 24 hours across a phone is too fine for a thumb, so the ruler keeps the template's 2 px per minute.
    const px = pitch / 15
    return wide.matches
      ? { width, px, mark: pad, minor: 15, every: px * 120 > 88 ? 2 : 3, shared: true }
      : { width, px: 2, mark: width / 2, minor: 5, every: 1, shared: false }
  }

  /** 96 bars plus a few past each end, reused as they slide out. Each bar keeps its own quarter hour while it is on screen. */
  function buildStrip() {
    spare = Math.ceil(pad / pitch) + 1
    bars.innerHTML = '<i></i>'.repeat(96 + 2 * spare)
    pool = [...bars.children].map((el) => ({ el, slot: null, state: null }))
    tool.style.setProperty('--pitch', `${pitch}px`)
    axis.build(tool.clientWidth, pitch / 15, pad, 6)
    slot = null
  }

  function paintBars() {
    for (let s = slot - spare; s < slot + 96 + spare; s++) {
      const bar = pool[((s % pool.length) + pool.length) % pool.length], i = s - slot
      const state = i >= plan.from && i < plan.to ? 'clean' : i < 0 || i >= hours * 4 ? 'late' : 'open'
      if (bar.slot !== s) {
        bar.slot = s
        bar.el.style.transform = `translate(${(s * pitch).toFixed(2)}px, ${(100 - (grams[at(s)] / TOP) * 100).toFixed(2)}%)`
      }
      if (bar.state !== state) { bar.state = state; bar.el.dataset.state = state }
    }
  }

  function decide() {
    plan = chooseWindow(slotsFrom(wrapDay(slot * 15)), hours)
    if (plan.percent < 1) plan = { ...plan, from: 0, to: 4 }                       // not worth a wait: it starts now
    const now = plan.from === 0, start = (slot + plan.from) * 15
    const tag = Math.floor(start / 1440) > Math.floor(slot * 15 / 1440) ? 'tomorrow' : ''
    const percent = `${Math.round(plan.percent)}%`
    tool.toggleAttribute('data-now', now)
    $('[data-start-label]').textContent = now ? 'Starts' : 'Starts at'
    if (!now) { showStart(start, tag); $('[data-percent]').textContent = percent }
    const when = now ? 'Starts right away' : `Starts at ${clock(start)}${tag && ` ${tag}`}`
    answer = `${when}. ${now ? $('[data-best]').textContent : `${percent} less CO2e than starting right away.`}`
    $('[data-said]').textContent = when
    due.style.transform = `translateX(${pad + hours * 4 * pitch}px)`
    paintBars()
  }

  /** Every frame the ruler moves: the strip slides with it, and the answer changes as soon as the nearest quarter hour does. */
  function onPaint(p) {
    pos = p
    bars.style.transform = `translateX(${(pad - (p / 15) * pitch).toFixed(2)}px)`
    axis.place(p)
    const next = Math.round(p / 15)
    if (next !== slot) { slot = next; decide() }
    if (reading !== null) point(null)
  }

  const speak = () => { if (answer !== said) { said = answer; live.textContent = answer } }

  /** Reads one bar, counted from the pressed time. */
  function point(i) {
    lit?.removeAttribute('data-on')
    reading = i; lit = null
    read.toggleAttribute('data-on', i !== null)
    if (i === null) return
    const s = slot + i, g = grams[at(s)]
    lit = pool.find((b) => b.slot === s).el
    lit.setAttribute('data-on', '')
    read.firstElementChild.textContent = clock(s * 15)
    read.lastElementChild.textContent = `${Math.round(g)} g per kWh`
    const w = read.offsetWidth, x = pad + (i + 0.5) * pitch - w / 2
    read.style.transform = `translate(${Math.max(pad, Math.min(x, tool.clientWidth - pad - w))}px, ${$('.try__plot').offsetTop + $('.try__plot').offsetHeight * (1 - g / TOP) - read.offsetHeight - 8}px)`
    strip.setAttribute('aria-valuenow', i)
    strip.setAttribute('aria-valuetext', `${clock(s * 15)}, ${Math.round(g)} g CO2e per kWh`)
  }

  measure(); buildStrip()
  const dial = scrubber({ ruler, grips: [strip], readout: $('[data-press]'), value: START, scale: measure, onPaint, onSettle: speak })
  said = answer
  tool.setAttribute('data-ready', '')

  let width = tool.clientWidth
  new ResizeObserver(() => {
    if (tool.clientWidth === width) return
    width = tool.clientWidth
    point(null); measure(); buildStrip(); dial.build()
  }).observe(tool)

  root.addEventListener('change', (e) => {
    hours = Number(e.target.value)
    decide()
    if (!dial.busy) speak()
  })

  // the strip: a pointer, a finger or the arrow keys read one bar
  const under = (e) => {
    if (tool.closest('[data-moving], [data-playing]')) return
    const i = Math.floor((e.clientX - strip.getBoundingClientRect().left - pad) / pitch)
    point(i >= 0 && i < 96 ? i : null)
  }
  strip.addEventListener('pointermove', under)
  strip.addEventListener('pointerdown', under)
  strip.addEventListener('click', under)                     // a tap: the reading stays after the finger lifts
  strip.addEventListener('pointerleave', () => point(null))
  strip.addEventListener('focus', () => { if (strip.matches(':focus-visible')) point(plan.from) })
  strip.addEventListener('blur', () => point(null))
  strip.addEventListener('keydown', (e) => {
    const i = reading ?? plan.from
    const to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, PageUp: i + 4, PageDown: i - 4, Home: 0, End: 95 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    point(Math.max(0, Math.min(95, to)))
  })

  // The clock turns back three hours and returns, once: the start stays where it is and the saving changes. A hand takes over
  // wherever the clock has got to.
  const turn = baton.join(root, {
    view: [$('.try__press'), $('.try__answer')], hover: tool,
    async play(signal) {
      signal.addEventListener('abort', () => (signal.reason === 'touch' ? dial.goTo(Math.round(pos / 15) * 15) : dial.jump(START)))
      const wind = (a, b) => tween(1400, (t) => dial.jump(a + (b - a) * travel(t)), signal)
      await wind(START, START - 180)
      await hold(2000, signal)
      await wind(START - 180, START)
    },
  })
  tool.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) turn.stop() }, { capture: true, passive: true })   // a sideways swipe turns the clock
}
