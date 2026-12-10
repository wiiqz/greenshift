import { memo, useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { hour, time, when, whole } from '../format'
import type { ForecastSlot } from '../types'
import type { Plan } from '../window'
import { Co2e } from './ui'

/*
 * The landing hero's picture, with the numbers kept: each quarter hour is a slat, lit from below, and cleaner ones are
 * brighter. Bar height is still grams per kWh from zero. The day is drawn twice, once at night and once as ink on yellow,
 * and the yellow sheet is clipped to the chosen hour. So one shaft runs through every chart, and whatever it slides over
 * turns to ink.
 */

type Layers = { sun: boolean; wind: boolean }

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

function Headline({ plan }: { plan: Plan }) {
  if (plan.from === 0 || plan.percent < 1)
    return (
      <>
        <h2 className="font-display text-answer font-semibold">Start it now</h2>
        <p className="mt-2 text-prose text-on-base-mute">No hour before your deadline is cleaner.</p>
      </>
    )
  return (
    <>
      <h2 className="num font-display text-answer font-semibold">Run it at {when(plan.start)}</h2>
      <p className="num mt-2 text-prose text-on-base-mute">
        <span className="font-semibold text-on-base">{whole(plan.percent)}% less <Co2e /></span> than starting now:{' '}
        {whole(plan.then)} g per kWh instead of {whole(plan.now)}.
      </p>
    </>
  )
}

export function ForecastChart({ slots, plan, deadlineHours, place }: {
  slots: ForecastSlot[]
  plan: Plan
  deadlineHours: number
  place: string
}) {
  const [layers, setLayers] = useState<Layers>({ sun: true, wind: true })
  const [asTable, setAsTable] = useState(false)
  const late = deadlineHours * 4
  const toggle = 'min-h-8 rounded-control border border-slot/50 px-2.5 text-label font-medium text-on-base transition-colors hover:border-on-base aria-pressed:border-on-base aria-pressed:bg-on-base aria-pressed:text-base max-md:min-h-11'

  return (
    <section data-element="forecast-strip" aria-label="24-hour carbon forecast"
      className="on-base relative isolate flex min-w-0 flex-col overflow-hidden rounded-panel bg-night px-5 pt-5 text-on-base max-md:px-4 max-md:pt-4">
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
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div aria-live="polite"><Headline plan={plan} /></div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={toggle} aria-pressed={layers.sun} onClick={() => setLayers((l) => ({ ...l, sun: !l.sun }))}>Sun</button>
          <button type="button" className={toggle} aria-pressed={layers.wind} onClick={() => setLayers((l) => ({ ...l, wind: !l.wind }))}>Wind</button>
          <button type="button" className={toggle} aria-pressed={asTable} onClick={() => setAsTable((t) => !t)}>Table</button>
        </div>
      </div>
      {asTable ? <HourTable slots={slots} /> : (
        <>
          <div className="num mt-5 mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-label text-on-base-mute">
            <p className="mr-auto">Texas grid, g <Co2e /> per kWh</p>
            <span className="flex items-center gap-1.5"><i className="h-3 w-2 bg-clean" />Cleanest hour, {time(plan.start)} to {time(plan.end)}</span>
            {late < slots.length && <span className="flex items-center gap-1.5"><i className="h-3 w-2 border-t-2 border-slot bg-base" />After your deadline</span>}
          </div>
          <Strip slots={slots} plan={plan} late={late} layers={layers} place={place} />
        </>
      )}
    </section>
  )
}

function HourTable({ slots }: { slots: ForecastSlot[] }) {
  return (
    <div role="region" aria-label="Hourly forecast" tabIndex={0} className="my-5 h-[25rem] overflow-auto">
      <table className="num w-full text-right">
        <thead className="sticky top-0 bg-night text-label text-on-base-mute">
          <tr>
            <th scope="col" className="py-2 text-left font-medium">Time</th>
            <th scope="col" className="font-medium">g <Co2e />/kWh</th>
            <th scope="col" className="font-medium">Sun, W/m²</th>
            <th scope="col" className="font-medium">Wind, m/s</th>
            <th scope="col" className="pr-2 font-medium">Temp, °C</th>
          </tr>
        </thead>
        <tbody>
          {slots.filter((s) => s.timestamp.slice(14, 16) === '00').map((s) => (
            <tr key={s.timestamp} className="border-t border-slot-late">
              <th scope="row" className="py-2 text-left font-medium">{when(s.timestamp)}</th>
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

/** The three charts on one time axis, the shaft, and the readout under the pointer or the arrow keys. */
function Strip({ slots, plan, late, layers, place }: { slots: ForecastSlot[]; plan: Plan; late: number; layers: Layers; place: string }) {
  const [active, setActive] = useState<number | null>(null)
  const n = slots.length
  const at = Math.min(active ?? plan.from, n - 1)
  const slot = slots[at]!
  // The readout goes on the side away from the shaft, if there is room for it.
  const toLeft = at / n > 0.66 || (at / n > 0.34 && at < plan.to)
  const scale = useMemo(() => scales(slots), [slots])

  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setActive(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - box.left) / box.width) * n))))
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') return setActive(null)
    const to = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, PageUp: at + 4, PageDown: at - 4, Home: 0, End: n - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    setActive(Math.max(0, Math.min(n - 1, to)))
  }

  const day = <Day slots={slots} late={late} layers={layers} place={place} />
  return (
    <div
      role="slider" tabIndex={0} aria-label="Forecast by quarter hour" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={at}
      aria-valuetext={`${when(slot.timestamp)}, ${whole(slot.predicted_gco2_kwh)} g CO2e per kWh`}
      data-active={active !== null || undefined}
      className="strip num relative ml-9 flex-1"
      style={{
        '--x': `${((at + 0.5) / n) * 100}%`,
        '--sun': `${100 - (slot.global_rad_w / scale.sun) * 100}%`,
        '--wind': `${100 - (slot.wind_speed_100m_ms / scale.wind) * 100}%`,
      } as CSSProperties}
      onPointerDown={point} onPointerMove={point} onPointerCancel={() => setActive(null)}
      onPointerLeave={(e) => { if (e.pointerType !== 'touch') setActive(null) }}
      onKeyDown={key} onBlur={() => setActive(null)} onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setActive(plan.from) }}
    >
      {day}
      <div data-shaft aria-hidden className="strip-lit" style={{ clipPath: `inset(0 ${100 - (plan.to / n) * 100}% 0 ${(plan.from / n) * 100}%)` }}>{day}</div>
      {active !== null && (
        <div className={`strip-tip ${toLeft ? 'md:-translate-x-[calc(100%+16px)]' : 'md:translate-x-4'}`}>
          <p className="font-semibold">{when(slot.timestamp)}</p>
          <p className="mt-1 text-body"><b className="font-semibold">{whole(slot.predicted_gco2_kwh)}</b> g <Co2e /> per kWh</p>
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

const Day = memo(function Day({ slots, late, layers, place }: { slots: ForecastSlot[]; late: number; layers: Layers; place: string }) {
  const n = slots.length
  const { grid, sun, wind } = scales(slots)
  const ticks = slots.flatMap((s, i) => {
    const label = hour(s.timestamp)
    // Leave out ticks too close to an edge for their label.
    return s.timestamp.slice(14, 16) === '00' && parseInt(label) % 3 === 0 && i > 1 && i < n - 3 ? [{ i, label }] : []
  })
  const curve = (max: number, value: (s: ForecastSlot) => number) =>
    slots.map((s, i) => `${i ? 'L' : 'M'}${i + 0.5} ${(max - value(s)).toFixed(2)}`).join('')
  const sunLine = curve(sun, (s) => s.global_rad_w)

  return (
    <div className="flex h-full flex-col pb-5 max-md:pb-4">
      {/* 48 slats, as in the hero. They run past the plot to the edges of the panel. */}
      <svg aria-hidden viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" className="absolute inset-0 -z-10 size-full overflow-visible">
        <path className="strip-gap" d={Array.from({ length: n / 2 + 33 }, (_, k) => `M${k * 2 - 16} -4V2`).join('')} />
      </svg>
      <Plot n={n} top={grid} ticks={Array.from({ length: grid / 100 + 1 }, (_, i) => i * 100)} className="min-h-52 flex-1">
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
        {late < n && <path className="strip-deadline" d={`M${late} 0V${grid}`} />}
      </Plot>
      <div className="relative mt-2 h-[1.125rem] text-label">
        {ticks.map(({ i, label }) => (
          <span key={i} className={`absolute -translate-x-1/2 whitespace-nowrap ${parseInt(label) % 6 ? 'max-sm:hidden' : ''}`} style={{ left: `${(i / n) * 100}%` }}>{label}</span>
        ))}
      </div>
      {layers.sun && (
        <Plot n={n} top={sun} ticks={[0, sun]} label={`Sun in ${place}, W/m²`} dot="var(--sun)" className="h-12">
          <path className="strip-area" d={`${sunLine}V${sun}H0.5Z`} />
          <path className="strip-line" d={sunLine} />
        </Plot>
      )}
      {layers.wind && (
        <Plot n={n} top={wind} ticks={[0, wind]} label={`Wind at 100 m in ${place}, m/s`} dot="var(--wind)" className="h-12">
          <path className="strip-line" d={curve(wind, (s) => s.wind_speed_100m_ms)} />
        </Plot>
      )}
      <i className="strip-cursor" />
    </div>
  )
})

/** One chart: a viewBox in slots by units, stretched to the box, with its scale in the gutter on the left. */
function Plot({ n, top, ticks, label, dot, className, children }: {
  n: number; top: number; ticks: number[]; label?: string; dot?: string; className: string; children: ReactNode
}) {
  return (
    <>
      {label && <p className="mt-3 mb-2.5 -ml-9 text-label">{label}</p>}
      <div className={`relative ${className}`}>
        <svg aria-hidden viewBox={`0 0 ${n} ${top}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <path className="strip-grid" d={ticks.map((t) => `M0 ${top - t}H${n}`).join('')} />
          {children}
        </svg>
        {ticks.map((t) => (
          <span key={t} className="absolute right-full mr-2 -translate-y-1/2 text-label" style={{ top: `${100 - (t / top) * 100}%` }}>{t}</span>
        ))}
        {dot && <i className="strip-dot" style={{ top: dot }} />}
      </div>
    </>
  )
}
