import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { grams, percent, utcDate, whole } from '../../format'
import type { Backtest, Deadline, Job, Validation } from '../../types'
import { Co2e, Range, still } from '../ui'
import { BlankReceipt, Receipt } from './Receipt'
import './impact.css'

/** EPA, "Greenhouse Gas Emissions from a Typical Passenger Vehicle". CO2 only. */
const CAR_G_PER_MILE = 400
/** The same lab as `wattwindow report` and the landing page. Those two fix the wait at 8 hours; here the backtest row sets it. */
const CAMPUS = { machines: 500, hours: 15, watts: 77 }
const DEADLINES: Deadline[] = ['4h', '8h', '12h', '24h']
const BAR_SCALE = 30
const LATEST = 12
const SETTLE_MS = 240
const DEAL_MS = 420
const DEAL_APART_MS = 20

const month = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long' })
const wait = (d: Deadline) => (d === '24h' ? 'a day' : `${parseInt(d)}\u00a0hours`)

export function ImpactView({ jobs, fresh, validation, onSchedule, dealFrom }: {
  jobs: Job[] | null
  /** Ids of jobs that finished since the page opened and whose receipt hasn't been seen yet. */
  fresh: Set<string>
  validation: Validation | undefined
  onSchedule: () => void
  /** Where the stack of receipts stood on Schedule. Set after the page has scrolled to the receipts; they deal out from there. */
  dealFrom: DOMRect | null
}) {
  return (
    <div className="impact">
      <div className="impact-grid">
        {validation ? <Evidence v={validation} /> : (
          <section data-tile="backtest" className="tile offline p-5">
            <h2 className="font-semibold">Backtest</h2>
            <p className="mt-1 max-w-[68ch] text-prose text-mute">
              The backtest belongs to the model trained on real grid data, and that model isn't in use right now because its
              weather service can't be reached. It comes back on its own when the service does.
            </p>
          </section>
        )}
        <Receipts jobs={jobs} fresh={fresh} onSchedule={onSchedule} dealFrom={dealFrom} />
      </div>
    </div>
  )
}

/** One deadline, picked in the backtest, and the two tiles that answer to it. */
function Evidence({ v }: { v: Validation }) {
  const [deadline, setDeadline] = useState<Deadline>('8h') // the case the landing page and `wattwindow report` use
  const b = useSettled(v.backtest[deadline])
  return (
    <>
      <BacktestTile v={v} deadline={deadline} onPick={setDeadline} saved={b.percent_saved} />
      <CampusTile v={v} deadline={deadline} gPerKwh={b.run_now_gco2_kwh - b.scheduled_gco2_kwh} />
      <ModelTile v={v} />
    </>
  )
}

/** The figures on their way from the last pick to this one. Both tiles read them, so they always agree. */
function useSettled(to: Backtest): Backtest {
  const [shown, setShown] = useState(to)
  const latest = useRef(shown)
  latest.current = shown
  useLayoutEffect(() => {
    const from = latest.current
    if (from === to) return
    if (still()) return setShown(to)
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, now - start) / SETTLE_MS)
      const k = 1 - (1 - t) ** 3
      const mix = (key: keyof Backtest) => from[key] + (to[key] - from[key]) * k
      setShown(t === 1 ? to : {
        ...to,
        percent_saved: mix('percent_saved'), run_now_gco2_kwh: mix('run_now_gco2_kwh'), scheduled_gco2_kwh: mix('scheduled_gco2_kwh'),
      })
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [to])
  return shown
}

function BacktestTile({ v, deadline, onPick, saved }: { v: Validation; deadline: Deadline; onPick: (d: Deadline) => void; saved: number }) {
  return (
    <section data-tile="backtest" aria-labelledby="backtest" className="tile backtest on-base num bg-night text-on-base">
      <h2 id="backtest" className="font-display text-answer font-semibold max-md:text-[2.175rem]">
        Jobs that could wait {wait(deadline)} <span className="md:block">caused {percent(saved)} less <Co2e /></span>
      </h2>
      <p className="mt-3 max-w-[76ch] text-on-base-mute lg:text-prose">
        We replayed {utcDate(v.test.from)} to {utcDate(v.test.to)}, months the model never trained on. A one-hour job was
        submitted every hour, the model picked its start from day-ahead weather forecasts, and we scored that pick with the
        power plants that actually ran.
      </p>
      <div role="radiogroup" aria-label="How long jobs could wait" className="backtest-rows">
        <div aria-hidden className="backtest-head">
          <span>Could wait</span>
          <span />
          <span><i className="h-2.5 w-3 rounded-r-[2px] bg-slot" />Cut</span>
          <span><i className="h-3 w-0.5 translate-y-0.5 bg-on-base" />Best possible</span>
          <span>Fixed timetable</span>
          <span>Made dirtier</span>
        </div>
        {DEADLINES.map((d) => {
          const b = v.backtest[d]
          const x = (n: number) => `${(n / BAR_SCALE) * 100}%`
          return (
            <label key={d} className="backtest-row">
              <input type="radio" name="deadline" value={d} checked={d === deadline} onChange={() => onPick(d)} className="sr-only" />
              <span className="backtest-name">{parseInt(d)} hours</span>
              <span aria-hidden className="backtest-bar"><i style={{ width: x(b.percent_saved) }} /><i style={{ left: x(b.percent_saved_with_perfect_foresight) }} /></span>
              <Cell name="cut" value={b.percent_saved} strong />
              <Cell name="best possible" value={b.percent_saved_with_perfect_foresight} />
              <Cell name="fixed timetable" value={v.backtest_fixed_timetable[d].percent_saved} />
              <Cell name="made dirtier" value={b.percent_of_jobs_made_dirtier} />
            </label>
          )
        })}
      </div>
      <p className="mt-3 max-w-[80ch] text-on-base-mute">
        The fixed timetable always picks the hour that is usually cleanest for that month. It gets close, so most of the cut
        comes from being willing to wait, and the forecast adds the rest.
      </p>
    </section>
  )
}

const Cell = ({ name, value, strong }: { name: string; value: number; strong?: boolean }) => (
  <span className={strong ? 'font-semibold text-on-base' : ''}><span className="sr-only">, {name} </span>{value.toFixed(1)}%</span>
)

function CampusTile({ v, deadline, gPerKwh }: { v: Validation; deadline: Deadline; gPerKwh: number }) {
  const [machines, setMachines] = useState(CAMPUS.machines)
  const [hours, setHours] = useState(CAMPUS.hours)
  const [watts, setWatts] = useState(CAMPUS.watts)
  const kwh = machines * hours * 52 * (watts / 1000)
  const saved = kwh * gPerKwh
  const [value, unit] = grams(saved)
  const spoken = useStill(`${value} ${unit} avoided a year`)
  return (
    <section data-tile="campus" aria-labelledby="campus" className="tile campus num flex flex-col p-5 max-md:p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="campus" className="font-semibold">What a campus could avoid</h2>
        <span className="text-label text-mute">Estimate</span>
      </div>
      <p className="mt-1 font-display text-display font-semibold tracking-[-0.02em] whitespace-nowrap">
        {value} <span className="font-sans text-body font-medium tracking-normal text-mute">{unit} <Co2e /> a year</span>
      </p>
      <p className="text-mute">About {whole(saved / CAR_G_PER_MILE)} miles in an average car.</p>
      <p role="status" className="sr-only">{spoken}</p>

      <div className="flex flex-1 flex-col justify-evenly gap-3 py-4">
        <Range id="machines" label="Machines" value={machines} min={1} max={2000} shown={whole(machines)} onChange={setMachines} />
        <Range id="hours" label="Flexible compute per machine" value={hours} min={1} max={80} shown={`${hours} h a week`} onChange={setHours} />
        <Range id="watts" label="Power per machine" value={watts} min={20} max={600} shown={`${watts} W`} onChange={setWatts}>
          <p className="text-label text-mute">77 W is what we assume for a processor at full load. Set it higher for machines with a GPU.</p>
        </Range>
      </div>

      <div className="border-t border-rule pt-3 text-label text-mute">
        <p className="sum">
          <span>{whole(machines)} × {hours} h × 52 weeks × {watts} W</span><span>{whole(kwh)} kWh</span>
          <span>× {gPerKwh.toFixed(1)} g per kWh cut by waiting {wait(deadline)}</span><span>{value} {unit}</span>
        </p>
        <p className="mt-2">
          The backtest covers {month.format(new Date(v.test.from))} to {month.format(new Date(v.test.to))}, so a full year may
          differ. Car figure: EPA, 400 g CO<sub>2</sub> per mile.
        </p>
      </div>
    </section>
  )
}

/** The text once it has stopped changing for half a second, so a drag isn't read out step by step. */
function useStill(text: string) {
  const [settled, setSettled] = useState('')
  const first = useRef(text)
  useEffect(() => {
    if (text === first.current) return
    first.current = ''
    const timer = setTimeout(() => setSettled(text), 500)
    return () => clearTimeout(timer)
  }, [text])
  return settled
}

function ModelTile({ v }: { v: Validation }) {
  const rows: [string, number][] = [
    ['WattWindow', v.mae], ['Same hour yesterday', v.mae_same_hour_yesterday], ['Fixed timetable', v.mae_fixed_timetable],
  ]
  const most = Math.max(...rows.map(([, error]) => error))
  return (
    <section data-tile="model" aria-labelledby="model" className="tile model num flex flex-col p-5 max-md:p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="model" className="font-semibold">Model check</h2>
        <span className="text-label text-mute">Typical error, g per kWh</span>
      </div>
      <dl>
        {rows.map(([name, error], i) => (
          <div key={name}>
            <div className={`flex justify-between gap-3 ${i ? '' : 'font-semibold'}`}><dt>{name}</dt><dd>{whole(error)}</dd></div>
            <i aria-hidden className={i ? 'bg-control' : 'bg-base'} style={{ width: `${(error / most) * 100}%` }} />
          </div>
        ))}
      </dl>
      <p className="text-label text-mute">
        Shorter is better. Checked on {whole(v.test.hours)} hours the model never saw. On average it guesses {whole(Math.abs(v.bias))} g
        too {v.bias < 0 ? 'low' : 'high'}.
      </p>
    </section>
  )
}

function Receipts({ jobs, fresh, onSchedule, dealFrom }: { jobs: Job[] | null; fresh: Set<string>; onSchedule: () => void; dealFrom: DOMRect | null }) {
  const done = (jobs ?? []).filter((j) => j.status === 'COMPLETED')
  const list = useRef<HTMLUListElement>(null)
  useLayoutEffect(() => { if (dealFrom && !still()) return deal(list.current!, dealFrom) }, [dealFrom])
  return (
    <section id="receipts" data-tile="receipts" aria-labelledby="receipts-title" aria-busy={!jobs} className="receipts">
      <div className="num flex items-baseline justify-between gap-3 px-5 pt-5 pb-3 max-md:px-4 max-md:pt-3">
        <h2 id="receipts-title" className="font-semibold">Receipts</h2>
        <span className="text-label text-mute">{done.length > LATEST ? `Latest ${LATEST} of ${whole(done.length)}` : done.length > 0 && `${done.length} finished`}</span>
      </div>
      <ul ref={list} className="impact-list">
        {done.slice(0, LATEST).map((job) => <Unrolled key={job.id} job={job} fresh={fresh} />)}
        {jobs && done.length === 0 && <li aria-hidden className="max-md:hidden"><BlankReceipt><p className="receipt-when">No receipt yet</p></BlankReceipt></li>}
        {jobs && done.length < 2 && (
          <li className={`tile p-5 max-md:p-4 ${done.length ? 'self-start' : ''}`}>
            <p className="max-w-[44ch] text-mute">Each finished job gets a receipt comparing its <Co2e /> with what it would have caused if it had started right away.</p>
            <button type="button" className="btn-quiet mt-3" onClick={onSchedule}>Schedule a job</button>
          </li>
        )}
      </ul>
    </section>
  )
}

/**
 * Moves every receipt from the stack to its own place, the newest on top. Only position changes, so the print stays sharp.
 * On the way each has a shadow, or paper over paper would be one white shape; in the stack and at rest it has none.
 */
function deal(list: HTMLElement, from: DOMRect) {
  const cards = [...list.children]
  if (cards.length < 2) return
  const shade = (alpha: number) => ({ filter: `drop-shadow(0 4px 8px rgb(11 46 58 / ${alpha}))` })
  const moves = cards.map((card, i) => {
    const to = card.getBoundingClientRect()
    const zIndex = cards.length - i
    return card.animate(
      [
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`, zIndex, ...shade(0) },
        { ...shade(0.18), offset: 0.2 },
        { ...shade(0.18), offset: 0.8 },
        { transform: 'none', zIndex, ...shade(0) },
      ],
      { duration: DEAL_MS, delay: i * DEAL_APART_MS, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'backwards' },
    )
  })
  // Over the tiles they cross on the way.
  moves.push(list.parentElement!.animate({ zIndex: [1, 1] }, DEAL_MS + cards.length * DEAL_APART_MS))
  return () => moves.forEach((move) => move.cancel())
}

/** A receipt that prints the first time it is in view, if its job finished while the page was open. */
function Unrolled({ job, fresh }: { job: Job; fresh: Set<string> }) {
  const ref = useRef<HTMLLIElement>(null)
  const [unseen, setUnseen] = useState(() => fresh.has(job.id) && !still())
  const [roll, setRoll] = useState(false)
  useEffect(() => {
    if (!fresh.has(job.id)) return
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      seen.disconnect()
      fresh.delete(job.id)
      setUnseen(false)
      setRoll(true)
    }, { threshold: 0.5 })
    seen.observe(ref.current!)
    return () => seen.disconnect()
  }, [fresh, job.id])
  return <li ref={ref} className={unseen ? 'unseen' : ''}><Receipt job={job} roll={roll} /></li>
}
