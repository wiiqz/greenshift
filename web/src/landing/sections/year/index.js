import year from '../../data/year.json'
import { baton, hold, travel, tween } from '../../lib/baton.js'
import { motion } from '../../lib/motion.js'
import { buildRamp } from '../../lib/ramp.js'
import { initMosaic } from './mosaic.js'

const DAY = 86_400_000, start = Date.parse(`${year.from}T00:00Z`)
const utc = (options) => { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }); return (line) => f.format(start + line * DAY) }
const longDate = utc({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }), month = utc({ month: 'short' })
const sentence = (s) => s[0].toUpperCase() + s.slice(1)
const hour = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`)

// the hour the clocks skip in March is null: it has no record, so its cell stays empty
const items = year.days.flatMap((day, line) => day.flatMap((grams, step) => (grams === null ? [] : { line, step, grams })))
const days = year.days.map((day) => {
  const known = day.filter((g) => g !== null), min = Math.min(...known), max = Math.max(...known)
  return { min, max, ratio: max / min, best: day.indexOf(min), worst: day.indexOf(max) }
})
const byDate = days.map((_, line) => line)
const byRatio = byDate.toSorted((a, b) => days[b].ratio - days[a].ratio)
const share = days.filter((d) => d.best >= 8 && d.best <= 16).length / days.length

const sorted = items.map((it) => it.grams).sort((a, b) => a - b)
const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)]

function describe({ line, step, grams }) {
  const { min, max, best, worst } = days[line], cut = Math.round((1 - min / grams) * 100)
  const daylight = best >= 8 && best <= 16
  const note = grams === sorted[0] ? '<i></i>The cleanest hour of the year.'
    : grams === sorted.at(-1) ? 'The dirtiest hour of the year.'
    : step === best ? `<i></i>The cleanest hour of this day. ${daylight ? `${sentence(hour(worst))} was ${max}` : `Noon was ${year.days[line][12]}`} g.`
    : grams === min ? `As clean as the cleanest hour, ${hour(best)}.`
    : `The cleanest hour, ${hour(best)}, was ${cut || 'less than 1'}% cleaner.`
  return `<p class="mo-when">${longDate(line)}, ${hour(step)}</p><p class="mo-grams"><b>${grams}</b> g CO<sub>2</sub>e per kWh</p><p class="mo-note">${note}</p>`
}

// The days the chart opens by itself, in the order of the year: a day when waiting for noon would not have helped, the
// cleanest hour, a spring day whose evening was three times as dirty as its morning, and the dirtiest hour.
const STOPS = [['2026-01-24', 0], ['2026-03-14', 14], ['2026-05-02', 11], ['2026-10-31', 7]]
  .map(([day, step]) => { const line = (Date.parse(`${day}T00:00Z`) - start) / DAY; return items.findIndex((it) => it.line === line && it.step === step) })

// The film before this section ends on this chart: it needs the chart's place, and says when it has landed on it.
export const chart = { fig: null, near: () => {}, land: () => {} }

export function mount(root) {
  const $ = (s) => root.querySelector(s)
  const css = getComputedStyle(root), token = (n) => css.getPropertyValue(n).trim()
  $('[data-share]').textContent = Math.round(share * 100)
  $('#year-sum').textContent = `${items.length.toLocaleString('en-US')} hours, from ${sorted[0]} to ${sorted.at(-1)} grams per kilowatt-hour.`

  // one ramp, pale to night
  const stops = [[0, token('--color-sunken')], [0.3, token('--sky')], [0.62, token('--color-slot-late')], [0.82, token('--color-base')], [1, token('--night')]]
  const lut = buildRamp(stops), shade = (t) => { const i = Math.round(Math.max(0, Math.min(1, t)) * 255) * 4; return `rgb(${lut[i]} ${lut[i + 1]} ${lut[i + 2]})` }
  const tone = (t) => shade(0.2 + 0.8 * t), clean = token('--color-clean')
  $('[data-ramp]').style.background = `linear-gradient(to right, ${Array.from({ length: 12 }, (_, i) => tone(i / 11)).join()})`

  const phone = matchMedia('(max-width: 767px)')
  const mosaic = initMosaic($('.mo-fig'), {
    items, lines: days.length, steps: 24, order: byDate, card: $('.mo-card'), describe, turned: () => phone.matches,
    peak: (it) => it.step === days[it.line].best, empty: token('--color-sunken'),
    colour: (it) => (it.step === days[it.line].best ? clean : tone((it.grams - lo) / (hi - lo))),
  })

  // the labels along the days: months, or how many times dirtier the worst hour was
  const axis = $('.year__days')
  const label = (line, text) => `<span style="--at: ${line}">${text}</span>`
  const months = byDate.filter((line) => line === 0 || month(line) !== month(line - 1)).map((line) => label(line, month(line))).join('')
  const times = (n) => `${days[byRatio[n]].ratio.toFixed(1)}×`
  const ratios = label(0, `<span class="year__wide">Dirtiest hour </span>${times(0)}<span class="year__wide"> the cleanest</span>`) + [182, 364].map((n) => label(n, times(n))).join('')
  axis.innerHTML = months

  const buttons = [...root.querySelectorAll('[data-order]')]
  const thumb = () => { const b = buttons.find((x) => x.ariaPressed === 'true'); b.parentElement.style.setProperty('--x', `${b.offsetLeft}px`); b.parentElement.style.setProperty('--w', `${b.offsetWidth}px`) }
  for (const button of buttons) button.addEventListener('click', () => {
    if (button.ariaPressed === 'true') return
    for (const b of buttons) b.ariaPressed = String(b === button)
    const date = button.dataset.order === 'date'
    thumb(); axis.innerHTML = date ? months : ratios; axis.dataset.order = button.dataset.order
    mosaic.set(date ? byDate : byRatio, motion.paused ? 0 : 800)
  })
  new ResizeObserver(thumb).observe(buttons[0].parentElement)

  // the film hands the year over drawn; on a phone it draws in once, when it is well inside the screen.
  // Then the card opens on the day waiting helped most
  // (on a phone, the one in the first 120 days, so it is on the first screen of the picture)
  const line = byRatio.find((n) => !phone.matches || n < 120), home = items.findIndex((it) => it.line === line && it.step === days[line].worst)

  // Then the reading walks through the year by itself, once. A long way takes a little longer.
  const turn = baton.join(root, {
    ready: false, view: $('.mo-fig'), hover: $('.mo-fig'),
    async play(signal) {
      let from = home, to = home
      signal.addEventListener('abort', () => mosaic.focus(signal.reason === 'touch' ? to : home))
      for (const k of [...STOPS.filter(mosaic.shows), home]) {
        to = k
        const step = mosaic.travel(k), ms = 850 + 350 * Math.abs(items[k].line - items[from].line) / days.length
        await tween(ms, (t) => step(travel(t)), signal)
        if (k !== home) await hold(3600, signal)
        from = k
      }
    },
  })
  const rest = () => { mosaic.focus(home); turn.ready(true) }

  chart.fig = $('.mo-fig')
  root.dataset.away = ''; chart.near = (on) => root.toggleAttribute('data-away', !on)                          // the words around it
  if (!phone.matches) {
    root.dataset.await = ''; mosaic.open(0)
    let rested = false, timer = 0
    chart.land = (on) => {
      root.toggleAttribute('data-await', !on); clearTimeout(timer)
      if (rested || !on) turn.ready(on)
      else timer = setTimeout(() => { rested = true; rest() }, motion.paused ? 0 : 700)
    }
  } else {
    const io = new IntersectionObserver(([e]) => {
      const passed = e.boundingClientRect.bottom < 0
      if (!e.isIntersecting && !passed) return
      io.disconnect(); mosaic.open(motion.paused || passed ? 0 : 1600, rest)
    }, { rootMargin: '0px 0px -38% 0px' })
    if (motion.paused) mosaic.open(0, rest); else io.observe(chart.fig)
  }
  motion.subscribe((paused) => { if (paused) mosaic.finish() })
}
