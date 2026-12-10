import replay from '../../data/replay.json'
import { validation } from '../../lib/forecast.js'
import { loop, motion } from '../../lib/motion.js'
import { arrowList } from './arrow-list.js'
import { formations } from './card-motion.js'

const { test, backtest } = validation, { jobs } = replay
const DEADLINES = ['4h', '8h', '12h', '24h'], START = -1, LAST = DEADLINES.length - 1
const FROM = -20, TO = 50, PILE = 10                        // the axis, in percent less, and how many points one pile covers
const FIRST_HOLD = 0.8, HOLD = 1                            // seconds

const pct = (n) => `${n.toFixed(1)}%`
// the test period's boundaries are set in UTC; the jobs' times are already Central, so they are only formatted
const format = (options) => { const f = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }); return (t) => f.format(new Date(t)) }
const longDay = format({ month: 'long', day: 'numeric' }), longDate = format({ month: 'long', day: 'numeric', year: 'numeric' })
const shortDay = format({ month: 'short', day: 'numeric' }), day = (t) => shortDay(`${t}Z`)
const hourOf = (t) => +t.slice(11, 13), hour = (t) => { const h = hourOf(t); return h === 0 ? 'midnight' : h === 12 ? 'noon' : `${h % 12} ${h < 12 ? 'AM' : 'PM'}` }
const when = (t) => `${day(t)}, ${hour(t)}`.replaceAll(' ', '\u00a0')

// before any deadline every job starts right away, which is what the others are compared with
const plan = (job, step) => (step === START ? { ran: job.submitted, grams: job.grams, less: 0 } : job.plans[DEADLINES[step]])
const pileOf = (less) => Math.floor((less - FROM) / PILE)
const size = (less) => (Math.abs(less) < 1 ? '<1%' : `${Math.round(Math.abs(less))}%`)   // rounding alone would print 0% more
const outcome = (less) => (less === 0 ? 'the same' : `${size(less)} ${less < 0 ? 'more' : 'less'}`)

// Until the visitor picks another, the slip to follow is the one that changes pile most often.
const steps = [START, ...DEADLINES.keys()]
const turns = jobs.map((job) => steps.slice(1).filter((s) => pileOf(plan(job, s).less) !== pileOf(plan(job, s - 1).less)).length)
const LEAD = turns.indexOf(Math.max(...turns))

/** Who lies where: for each pile, its slips from the floor up. The followed slip lies in front, so it runs along the axis. */
function sort(step, followed) {
  const less = (i) => plan(jobs[i], step).less, piles = Array.from({ length: (TO - FROM) / PILE }, () => [])
  for (const i of [...jobs.keys()].sort((a, b) => (b === followed) - (a === followed) || less(a) - less(b))) piles[pileOf(less(i))].push(i)
  return piles
}

export function mount(root) {
  const $ = (s) => root.querySelector(s), chart = $('.results__chart'), scene = $('.cm-f-scene'), deck = $('.cm-f-deck'), count = $('.results__count')
  const say = (values) => { for (const [k, v] of Object.entries(values)) root.querySelector(`[data-v="${k}"]`).textContent = v }
  const utc = (t) => t.replace(' ', 'T')
  say({ hours: test.hours.toLocaleString('en-US'), from: longDay(utc(test.from)), to: longDate(utc(test.to)), slips: jobs.length, every: replay.every, first: replay.first })
  for (const b of root.querySelectorAll('[data-deadline]')) b.querySelector('.al-n').textContent = pct(backtest[b.dataset.deadline].percent_saved)

  deck.innerHTML = jobs.map(({ submitted }) => `<li class="cm-f-card slip" role="option" tabindex="-1" style="--in: ${hourOf(submitted)}">
    <div class="slip__paper"><p class="slip__n"></p><p class="slip__on">${day(submitted)}</p><p class="slip__at">${hour(submitted)}</p><i class="slip__day"><i></i><i></i></i></div></li>`).join('')
  const slips = [...deck.children], faces = slips.map((el) => el.querySelector('.slip__n'))

  let step = LAST, piles = [], pinned = LEAD, hovered = null, shown = LEAD

  const pitch = (n, { H, ch }) => Math.min(ch / 2, (H - ch) / Math.max(1, n - 1))
  // which lines of a slip fit above the slip in front of it (the sizes are in card-motion.css)
  const parts = (n, box) => { const { cw } = box, free = pitch(n, box); return free > cw * 0.385 + Math.max(11, cw * 0.15) * 1.15 ? 'day' : free > cw * 0.36 ? 'figure' : 'edge' }
  const floor = formations(scene, slips, {
    widest: 0.86 / ((TO - FROM) / PILE),
    arrange(box) {
      const poses = [], wide = box.W / piles.length
      piles.forEach((pile, p) => pile.forEach((i, n) => {
        poses[i] = { pile: p, x: (p + 0.5) * wide - box.cw / 2, y: n * pitch(pile.length, box), r: (((i * 5) % 7) - 3) * 0.6, z: 100 - n }
      }))
      return poses
    },
    onTurn(i) {
      const { ran, less } = plan(jobs[i], step), pile = piles[pileOf(less)], el = slips[i]
      faces[i].innerHTML = less === 0 ? 'Same' : `${size(less)}${less < 0 ? '<small>more</small>' : ''}`
      el.style.setProperty('--ran', hourOf(ran))
      el.toggleAttribute('data-undecided', step === START)
      el.toggleAttribute('data-dirtier', less < 0)
      el.dataset.shows = pile[0] === i ? 'all' : parts(pile.length, floor.box)
      el.ariaLabel = `Submitted ${when(jobs[i].submitted)}. ${ran === jobs[i].submitted ? 'Ran right away' : `Ran ${when(ran)}`}. CO2e: ${outcome(less)}.`
      if (i === shown) read(i)
    },
    onRest() {
      const same = piles[pileOf(0)]
      // a pile too tight to count says how many it holds
      count.textContent = `${same.length} jobs`; count.toggleAttribute('data-on', parts(same.length, floor.box) === 'edge')
    },
  })

  const readout = $('.results__read')
  function read(i) {
    shown = i
    slips.forEach((el, j) => { el.toggleAttribute('data-read', j === i); el.ariaSelected = String(j === i) })
    const job = jobs[i], { ran, grams, less } = plan(job, step), away = ran === job.submitted
    readout.innerHTML = `The outlined job was submitted <b><i></i>${when(job.submitted)}</b> and ran `
      + (away ? '<b>right away</b>.' : `<b><i class="results__ran"></i>${when(ran)}</b>: <b>${outcome(less)} CO<sub>2</sub>e</b>, from ${job.grams} to ${grams}&nbsp;g per kWh.`)
  }

  const words = arrowList($('.al'), { onPick: (i) => {
    const b = backtest[DEADLINES[i]]
    if (i !== step) show(i)
    $('[data-status]').textContent = `${parseInt(DEADLINES[i])} hours: ${pct(b.percent_saved)} less CO2e on average. Best possible ${pct(b.percent_saved_with_perfect_foresight)}.`
  } })

  /** Returns how long the move takes, in ms. */
  function show(s, jump = motion.paused) {
    const key = DEADLINES[Math.max(s, 0)], b = backtest[key]
    step = s; piles = sort(s, pinned); words.go(s, jump)
    chart.toggleAttribute('data-jump', jump)
    say({ wait: `${parseInt(key)} hours`, dirtier: pct(b.percent_of_jobs_made_dirtier), best: pct(b.percent_saved_with_perfect_foresight) })
    chart.toggleAttribute('data-undecided', s === START)
    chart.style.setProperty('--v', s === START ? 0 : b.percent_saved)
    chart.style.setProperty('--b', s === START ? 0 : b.percent_saved_with_perfect_foresight)
    count.removeAttribute('data-on')
    return floor.go(jump)
  }

  // Reading one slip. The place under the pointer decides, not the slip on top, so moving along a pile leafs through it.
  function slipAt(e) {
    const r = scene.getBoundingClientRect(), pile = piles[Math.floor(((e.clientX - r.left) / r.width) * piles.length)]
    if (!pile?.length) return null
    const up = r.bottom - e.clientY - floor.box.ch, n = up <= 0 ? 0 : Math.ceil(up / pitch(pile.length, floor.box))
    return pile[n] ?? null
  }
  const look = () => { const i = hovered ?? pinned; if (i !== shown) read(i) }
  const pin = (i) => { pinned = i; slips.forEach((el, j) => { el.tabIndex = j === i ? 0 : -1 }); look() }
  scene.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' && !auto && !floor.moving) { hovered = slipAt(e); look() } })
  scene.addEventListener('pointerleave', () => { hovered = null; look() })
  scene.addEventListener('click', (e) => { const i = slipAt(e); if (i !== null) pin(i) })
  deck.addEventListener('focusin', (e) => { hovered = null; pin(slips.indexOf(e.target)) })
  deck.addEventListener('keydown', (e) => {
    const all = piles.filter((p) => p.length), p = all.findIndex((pile) => pile.includes(pinned)), n = all[p].indexOf(pinned)
    const to = { ArrowUp: [p, n + 1], ArrowDown: [p, n - 1], ArrowRight: [p + 1, n], ArrowLeft: [p - 1, n], Home: [0, 0], End: [all.length - 1, 0] }[e.key]
    if (!to) return
    e.preventDefault()
    const pile = all[to[0]]; if (!pile || to[1] < 0) return
    slips[pile[Math.min(to[1], pile.length - 1)]].focus({ preventScroll: true })
  })

  // Plays once, from "everything starts right away" to 24 hours, and belongs to the visitor from the first press.
  let waiting = null, auto = null
  const end = () => { waiting?.disconnect(); auto?.stop(); waiting = auto = null }
  if (motion.paused) show(LAST, true)
  else {
    show(START, true)
    // the jobs land on the floor, so it waits until the floor is on screen with most of what stands on it
    waiting = new IntersectionObserver((seen) => {
      const { boundingClientRect: r, intersectionRect: part } = seen.at(-1)
      if (r.bottom > innerHeight + 1 || part.height < Math.min(r.height, innerHeight) * 0.6) return
      waiting.disconnect()
      let next = 0, at = FIRST_HOLD   // in the loop's own time, which stands still off screen and in a hidden tab
      // the loop asks for its next frame after draw(), so it can only be stopped once draw() has returned
      auto = loop(chart, (t) => { if (t >= at) { if (next > LAST) queueMicrotask(end); else at = t + show(next) / 1000 + (next++ < LAST ? HOLD : 0) } })
    }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) })
    waiting.observe(scene)
  }
  pin(LEAD)
  motion.subscribe((paused) => { if (paused && waiting) { end(); show(LAST, true) } })
  const take = (e) => {
    if (!waiting || (e.type === 'pointerdown' && e.pointerType === 'touch')) return   // a finger that only scrolls past is not a press
    end(); if (step === START) show(LAST)
  }
  for (const type of ['pointerdown', 'click', 'keydown', 'focusin']) root.addEventListener(type, take, true)
}
