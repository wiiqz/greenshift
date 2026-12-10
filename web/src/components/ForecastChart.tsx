import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { hour, time, when, whole } from '../format'
import type { ForecastSlot } from '../types'
import type { Plan } from '../window'
import { Co2e, still } from './ui'

/*
 * The landing hero's picture, with the numbers kept: each quarter hour is a slat, lit from below, and cleaner ones are
 * brighter. Bar height is still grams per kWh from zero. The day is drawn twice, once at night and once as ink on yellow,
 * and the yellow sheet is clipped to the chosen hour. So one shaft runs through every chart, and whatever it slides over
 * turns to ink, the deadline's track and label included.
 */

export interface Shown { sun: boolean; wind: boolean; table: boolean }
/** The quarter hour whose numbers are showing, or the hour a job started now would use. */
export type Readout = number | 'now' | null
export interface Slots { from: number; to: number }

const RAMP = [[0, 'night'], [0.2, 'base'], [0.44, 'slot-late'], [0.74, 'slot'], [1, 'on-base']] as const
function light(v: number) {
  const k = Math.max(1, RAMP.findIndex(([at]) => v <= at))
  const [a, low] = RAMP[k - 1]!, [b, high] = RAMP[k]!
  return `color-mix(in oklab, var(--color-${high}) ${Math.round(((v - a) / (b - a)) * 100)}%, var(--color-${low}))`
}

const LEVELS = 20
/** Light by level: how clean the hour is against the past year, so a dirty day never looks bright. */
const GRADIENTS = Array.from({ length: LEVELS + 1 }, (_, level) => {
  const clean = Math.min(1, level / LEVELS / 0.8)
  const base = 0.38 + 0.62 * clean
  return { top: light(base * 0.6), foot: light(base), shut: light(base * 0.3) }
})

const startNow = (plan: Plan) => plan.from === 0 || plan.percent < 1

function Headline({ plan }: { plan: Plan }) {
  // A screen reader hears the answer once the slider has been still for half a second, not at every step.
  const text = startNow(plan)
    ? 'Start it now. No hour before your deadline is cleaner.'
    : `Run it at ${when(plan.start)}. ${whole(plan.percent)}% less CO2e than starting now.`
  const first = useRef(text)
  const [spoken, setSpoken] = useState('')
  useEffect(() => {
    if (text === first.current) return
    first.current = ''
    const timer = setTimeout(() => setSpoken(text), 500)
    return () => clearTimeout(timer)
  }, [text])

  return (
    <>
      <h2 className="num font-display [grid-area:answer] text-answer font-semibold max-md:text-[2.177rem]">{startNow(plan) ? 'Start it now' : `Run it at ${when(plan.start)}`}</h2>
      <p className="num -mt-1 text-prose text-on-base-mute [grid-area:why] max-[33rem]:min-h-[3.125rem]">
        {startNow(plan) ? 'No hour before your deadline is cleaner.' : (
          <>
            <span className="font-semibold whitespace-nowrap text-on-base">{whole(plan.percent)}% less <Co2e /></span> than starting now:{' '}
            {whole(plan.then)} g per kWh instead of {whole(plan.now)}.
          </>
        )}
      </p>
      <p role="status" className="sr-only">{spoken}</p>
    </>
  )
}

export function ForecastChart({ slots, plan, best, deadlineHours, onDeadline, place, stale, shown, onShown, readout, onReadout, peek }: {
  slots: ForecastSlot[]
  plan: Plan
  /** The cleanest hour of the whole day, for the offer to wait longer. */
  best: Plan
  deadlineHours: number
  onDeadline: (hours: number) => void
  place: string
  /** Another place was picked and its readings are on their way. */
  stale: boolean
  shown: Shown
  onShown: (shown: Shown) => void
  readout: Readout
  onReadout: (readout: Readout) => void
  /** An hour that another tile is pointing at. */
  peek: Slots | null
}) {
  const worthWaiting = best.percent - plan.percent >= 3
  return (
    <section data-tile="forecast" data-element="forecast-strip" aria-label="24-hour carbon forecast" className="tile hero on-base">
      <svg aria-hidden className="absolute size-0">
        <defs>
          {GRADIENTS.map(({ top, foot }, level) => (
            <linearGradient key={level} id={`light-${level}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: top }} />
              <stop offset="0.9" style={{ stopColor: foot }} />
            </linearGradient>
          ))}
        </defs>
      </svg>
      <div className="hero-head">
        <Headline plan={plan} />
        <div className="flex flex-wrap gap-1.5 justify-self-end [grid-area:views] md:self-start">
          {(['sun', 'wind', 'table'] as const).map((key) => (
            <button key={key} type="button" className="hero-btn capitalize" aria-pressed={shown[key]} disabled={shown.table && key !== 'table'}
              aria-keyshortcuts={key === 'table' ? 'T' : undefined} onClick={() => onShown({ ...shown, [key]: !shown[key] })}>{key}</button>
          ))}
        </div>
        <div className="num flex flex-wrap items-center gap-x-5 text-label text-on-base-mute [grid-area:unit]">
          <p>g <Co2e /> per kWh</p>
          <p className="flex items-center gap-1.5 max-md:hidden"><i className="h-3 w-2 bg-clean" />Cleanest hour, {time(plan.start)} to {time(plan.end)}</p>
        </div>
        <div className="num text-label text-on-base-mute [grid-area:offer] md:justify-self-end">
          {worthWaiting
            ? <button type="button" className="hero-btn fade-in" onClick={() => onDeadline(Math.ceil(best.to / 4))}>Wait until {when(best.end)} and cut {whole(best.percent)}%</button>
            : best.from === plan.from ? 'No hour in the next day is cleaner.' : 'Waiting longer adds little.'}
        </div>
      </div>
      {shown.table ? <HourTable slots={slots} plan={plan} late={deadlineHours * 4} /> : (
        <div className="strip-box num" data-stale={stale || undefined} style={{ '--lowers': Number(shown.sun) + Number(shown.wind) } as CSSProperties}>
          <Strip slots={slots} plan={plan} deadlineHours={deadlineHours} sun={shown.sun} wind={shown.wind} place={place} readout={readout} onReadout={onReadout} peek={peek} />
          <Deadline slots={slots} hours={deadlineHours} onChange={onDeadline} onGrab={() => onReadout(null)} />
        </div>
      )}
    </section>
  )
}

const deadlineAt = (slots: ForecastSlot[], hours: number) => when(new Date(Date.parse(slots[0]!.timestamp) + hours * 3_600_000))
const inHours = (hours: number) => (hours === 1 ? '1 hour' : `${hours} hours`)

/**
 * Only the thumb: its track and label are drawn in `Day`, so that the yellow hour can pass over them. The deadline is a whole
 * hour, but the thumb stays under the pointer and settles on that hour when it is let go. An hour set by another tile is
 * glided to, at the yellow hour's pace. Arrow keys just move it.
 */
function Deadline({ slots, hours, onChange, onGrab }: { slots: ForecastSlot[]; hours: number; onChange: (hours: number) => void; onGrab: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const at = useRef(hours)
  const held = useRef(false)
  const frame = useRef(0)

  function stand(h: number) {
    const el = input.current!
    at.current = h
    if (el.valueAsNumber !== h) el.value = String(h)
    el.parentElement!.style.setProperty('--thumb', `${(h / 24) * 100}%`)
  }
  function settle(to: number, ms: number) {
    const from = at.current, start = performance.now()
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(function step(now) {
      const t = still() ? 1 : Math.min(1, Math.max(0, now - start) / ms)
      stand(from + (to - from) * (1 - (1 - t) ** 4))
      if (t < 1) frame.current = requestAnimationFrame(step)
      else input.current!.step = '1'
    })
  }
  useLayoutEffect(() => {
    if (held.current || at.current === hours) return
    input.current!.step = 'any'
    settle(hours, 350)
  }, [hours])
  useLayoutEffect(() => {
    stand(hours)
    return () => cancelAnimationFrame(frame.current)
  }, [])

  function grab() {
    onGrab()
    held.current = true
    cancelAnimationFrame(frame.current)
    input.current!.step = 'any'
    const drop = () => {
      removeEventListener('pointerup', drop)
      removeEventListener('pointercancel', drop)
      held.current = false
      if (input.current) settle(Math.round(at.current), 160)
    }
    addEventListener('pointerup', drop)
    addEventListener('pointercancel', drop)
  }
  return (
    <input ref={input} type="range" data-element="deadline-slider" className="deadline" aria-label="Finish by" aria-valuetext={`${deadlineAt(slots, hours)}, ${inHours(hours)}`}
      min={0} max={24} step={1} defaultValue={hours} onPointerDown={grab}
      onKeyDown={() => { cancelAnimationFrame(frame.current); input.current!.step = '1'; stand(hours) }}
      onChange={(e) => { stand(Math.max(1, e.target.valueAsNumber)); onChange(Math.round(at.current)) }} />
  )
}

function HourTable({ slots, plan, late }: { slots: ForecastSlot[]; plan: Plan; late: number }) {
  return (
    <div role="region" aria-label="Hourly forecast" tabIndex={0} className="min-h-0 flex-1 overflow-auto pb-4">
      <table className="num w-full text-right">
        <thead className="sticky top-0 bg-night text-label text-on-base-mute">
          <tr>
            <th scope="col" className="py-2 pl-4 text-left font-medium">Time</th>
            <th scope="col" className="font-medium">g <Co2e />/kWh</th>
            <th scope="col" className="font-medium">Sun, W/m²</th>
            <th scope="col" className="font-medium">Wind, m/s</th>
            <th scope="col" className="pr-2 font-medium">Temp, °C</th>
          </tr>
        </thead>
        <tbody>
          {slots.map((s, i) => s.timestamp.slice(14, 16) === '00' && (
            <tr key={s.timestamp} className={`border-t border-slot-late/60 ${i >= late ? 'text-on-base-mute' : ''}`}>
              <th scope="row" className="relative py-1.5 pl-4 text-left font-medium">
                {i >= plan.from && i < plan.to && <i className="absolute inset-y-1 left-0 w-2 bg-clean" />}
                {when(s.timestamp)}
                {i >= plan.from && i < plan.to && <span className="ml-2 font-normal text-on-base-mute max-md:sr-only">in the cleanest hour</span>}
              </th>
              <td>{whole(s.predicted_gco2_kwh)}</td>
              <td>{whole(s.global_rad_w)}</td>
              <td>{s.wind_speed_100m_ms.toFixed(1)}</td>
              <td className="pr-2">{whole(s.temp_2m_c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const MOVE = { duration: 600, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
const QUARTER_MS = 15 * 60_000
const clip = (from: number, to: number, n: number) => `inset(0 ${100 - (to / n) * 100}% 0 ${(from / n) * 100}%)`

/** When a refresh moves the day on by a quarter hour or a few, the strip slides left by that much instead of jumping. */
function useSlide(strip: { current: HTMLDivElement | null }, slots: ForecastSlot[], plan: Plan) {
  const last = useRef({ slots, plan })
  useLayoutEffect(() => {
    const before = last.current
    last.current = { slots, plan }
    if (before.slots === slots || still()) return
    const moved = (Date.parse(slots[0]!.timestamp) - Date.parse(before.slots[0]!.timestamp)) / QUARTER_MS
    if (!(moved >= 1 && moved <= 4)) return
    const n = slots.length
    for (const el of strip.current!.querySelectorAll('.strip-run')) el.animate({ transform: [`translateX(${(moved / n) * 100}%)`, 'none'] }, MOVE)
    if (before.plan.from - moved === plan.from)
      strip.current!.querySelector('.strip-lit')!.animate({ clipPath: [clip(before.plan.from, before.plan.to, n), clip(plan.from, plan.to, n)] }, MOVE)
  }, [strip, slots, plan])
}

/** The three charts on one time axis, the shaft, and the readout under the pointer or the arrow keys. */
function Strip({ slots, plan, deadlineHours, sun, wind, place, readout, onReadout, peek }: {
  slots: ForecastSlot[]; plan: Plan; deadlineHours: number; sun: boolean; wind: boolean; place: string
  readout: Readout; onReadout: (readout: Readout) => void; peek: Slots | null
}) {
  const root = useRef<HTMLDivElement>(null)
  useSlide(root, slots, plan)
  const n = slots.length
  const now = readout === 'now'
  const at = Math.min(now ? 0 : readout ?? plan.from, n - 1)
  const slot = slots[at]!
  const middle = now ? 2 : at + 0.5 // "now" is the hour a job started now would use
  // The readout goes on the side away from the shaft, if there is room for it.
  const toLeft = at / n > 0.66 || (at / n > 0.34 && at < plan.to)
  const scale = useMemo(() => scales(slots), [slots])
  const pointed = useRef<Slots>({ from: 0, to: 4 }) // the outline fades out where it last was
  if (peek) pointed.current = peek

  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    onReadout(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - box.left) / box.width) * n))))
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && readout !== null) { e.preventDefault(); return onReadout(null) }
    const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, PageUp: at + 4, PageDown: at - 4, Home: 0, End: n - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    onReadout(Math.max(0, Math.min(n - 1, to)))
  }

  const day = <Day slots={slots} deadlineHours={deadlineHours} sun={sun} wind={wind} place={place} />
  return (
    <div
      ref={root} role="slider" tabIndex={0} aria-label="Forecast by quarter hour" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={at}
      aria-valuetext={`${when(slot.timestamp)}, ${whole(slot.predicted_gco2_kwh)} g CO2e per kWh`}
      data-active={readout !== null || undefined}
      className="strip"
      style={{
        '--x': `${(middle / n) * 100}%`,
        '--sun': `${100 - (slot.global_rad_w / scale.sun) * 100}%`,
        '--wind': `${100 - (slot.wind_speed_100m_ms / scale.wind) * 100}%`,
      } as CSSProperties}
      onPointerDown={point} onPointerMove={point} onPointerCancel={() => onReadout(null)}
      onPointerLeave={(e) => { if (e.pointerType !== 'touch') onReadout(null) }}
      onKeyDown={key} onBlur={() => onReadout(null)} onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) onReadout(plan.from) }}
    >
      {day}
      <div data-shaft aria-hidden className="strip-lit" style={{ clipPath: clip(plan.from, plan.to, n) }}>{day}</div>
      <i className="strip-peek" data-on={peek !== null || undefined}
        style={{ left: `${(pointed.current.from / n) * 100}%`, width: `${((pointed.current.to - pointed.current.from) / n) * 100}%` }} />
      {readout !== null && (
        <div className={`strip-tip ${toLeft ? 'md:-translate-x-[calc(100%+16px)]' : now ? 'md:translate-x-7' : 'md:translate-x-4'}`}>
          <p className="font-semibold">{now ? `Now, until ${time(slots[4]!.timestamp)}` : when(slot.timestamp)}</p>
          <p className="mt-1 text-body"><b className="font-semibold">{whole(now ? plan.now : slot.predicted_gco2_kwh)}</b> g <Co2e /> per kWh</p>
          <p className="text-mute">Cleaner than {whole(slot.renewable_score)}% of the past year</p>
          <p className="mt-1 text-mute">
            Sun {whole(slot.global_rad_w)} W/m², wind {slot.wind_speed_100m_ms.toFixed(1)} m/s, {whole(slot.temp_2m_c)}°C
          </p>
        </div>
      )}
    </div>
  )
}

const ceil = (step: number, values: number[]) => Math.ceil(Math.max(...values) / step) * step
const scales = (slots: ForecastSlot[]) => ({
  grid: ceil(100, slots.map((s) => s.predicted_gco2_kwh)),
  sun: Math.max(1000, ceil(100, slots.map((s) => s.global_rad_w))),
  wind: Math.max(15, ceil(5, slots.map((s) => s.wind_speed_100m_ms))),
})

const BAR = 0.86

const Day = memo(function Day({ slots, deadlineHours, sun: showSun, wind: showWind, place }: {
  slots: ForecastSlot[]; deadlineHours: number; sun: boolean; wind: boolean; place: string
}) {
  const n = slots.length
  const late = Math.min(n, deadlineHours * 4)
  const { grid, sun, wind } = scales(slots)
  const ticks = slots.flatMap((s, i) => {
    const label = hour(s.timestamp)
    // Leave out ticks too close to an edge for their label.
    return s.timestamp.slice(14, 16) === '00' && parseInt(label) % 3 === 0 && i > 1 && i < n - 3 ? [{ i, label }] : []
  })
  const curve = (max: number, value: (s: ForecastSlot) => number) =>
    slots.map((s, i) => `${i ? 'L' : 'M'}${i + 0.5} ${(max - value(s)).toFixed(2)}`).join('')
  const sunLine = curve(sun, (s) => s.global_rad_w)
  const by = deadlineAt(slots, deadlineHours)

  return (
    <div className="strip-day">
      {/* 48 slats, as in the hero. They run past the plot to the edges of the panel. */}
      <svg aria-hidden viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" className="absolute inset-0 -z-10 size-full overflow-visible">
        <path className="strip-gap" d={Array.from({ length: n / 2 + 33 }, (_, k) => `M${k * 2 - 16} -4V2`).join('')} />
      </svg>
      <Plot n={n} top={grid} ticks={Array.from({ length: grid / 100 + 1 }, (_, i) => i * 100)} className="min-h-20 flex-1"
        fixed={late < n && <path className="strip-deadline" d={`M${late} 0V${grid}`} />}
        over={<i className="strip-breath" style={{ clipPath: `inset(0 ${100 - (late / n) * 100}% 0 0)` }} />}>
        {slots.map((s, i) => {
          const level = Math.round((s.renewable_score / 100) * LEVELS)
          const box = { x: i + (1 - BAR) / 2, y: grid - s.predicted_gco2_kwh, width: BAR, height: s.predicted_gco2_kwh }
          return (
            <g key={i}>
              <rect className="strip-bar" data-slot={i} {...box} fill={GRADIENTS[level]!.shut} />
              {/* Past the deadline the slat is shut. */}
              <rect className="strip-light" data-late={i >= late || undefined} {...box} fill={`url(#light-${level})`} />
            </g>
          )
        })}
        {/* A bright edge on every slat carries its value, also where the light is low. */}
        <path className="strip-edge" d={slots.map((s, i) => `M${i + (1 - BAR) / 2} ${grid - s.predicted_gco2_kwh}h${BAR}`).join('')} />
      </Plot>
      <div className="strip-run relative mt-2 h-[1.125rem] shrink-0 text-label">
        {ticks.map(({ i, label }) => (
          <span key={i} className={`absolute -translate-x-1/2 whitespace-nowrap ${parseInt(label) % 6 ? 'max-md:hidden' : ''}`} style={{ left: `${(i / n) * 100}%` }}>{label}</span>
        ))}
      </div>
      <div className="strip-track">
        {/* It stands right of the thumb, and left of it when the end of the day is too near. */}
        <span className="strip-by" data-flip={deadlineHours > 14 ? 'always' : deadlineHours > 11 ? 'narrow' : undefined}>
          <span className="max-md:hidden">Finish by {by}, {inHours(deadlineHours)}</span>
          <span className="md:hidden">By {by}<span className="max-[23rem]:hidden">, {deadlineHours} h</span></span>
        </span>
      </div>
      {showSun && (
        <Plot n={n} top={sun} ticks={[0, sun]} label={`Sun in ${place}, W/m²`} dot="var(--sun)" className="flex-1">
          <path className="strip-area" d={`${sunLine}V${sun}H0.5Z`} />
          <path className="strip-line" d={sunLine} />
        </Plot>
      )}
      {showWind && (
        <Plot n={n} top={wind} ticks={[0, wind]} label={`Wind at 100 m in ${place}, m/s`} dot="var(--wind)" className="flex-1">
          <path className="strip-line" d={curve(wind, (s) => s.wind_speed_100m_ms)} />
        </Plot>
      )}
      <i className="strip-cursor" />
    </div>
  )
})

/** One chart: a viewBox in slots by units, stretched to the box, with its scale in the gutter on the left. */
function Plot({ n, top, ticks, label, dot, className, fixed, over, children }: {
  n: number; top: number; ticks: number[]; label?: string; dot?: string; className: string
  /** Marks that stay put when the day slides, and what lies over the chart. */
  fixed?: ReactNode; over?: ReactNode
  children: ReactNode
}) {
  // Three drawings, because a moving group inside one stretched drawing turns blurred on its way.
  const draw = (marks: ReactNode, name = '') => (
    <svg aria-hidden viewBox={`0 0 ${n} ${top}`} preserveAspectRatio="none" className={`absolute inset-0 size-full overflow-visible ${name}`}>{marks}</svg>
  )
  const plot = (
    <div className={`relative ${className}`}>
      {draw(<path className="strip-grid" d={ticks.map((t) => `M0 ${top - t}H${n}`).join('')} />)}
      {draw(children, 'strip-run')}
      {fixed && draw(fixed)}
      {over}
      {ticks.map((t) => (
        <span key={t} className="absolute right-full mr-2 -translate-y-1/2 text-label" style={{ top: `${100 - (t / top) * 100}%` }}>{t}</span>
      ))}
      {dot && <i className="strip-dot" style={{ top: dot }} />}
    </div>
  )
  return label ? <div className="strip-lower"><p className="mb-2 -ml-10 truncate text-label">{label}</p>{plot}</div> : plot
}
