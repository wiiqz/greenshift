import { useState } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, Rectangle, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { hour, time, when, whole } from '../format'
import type { ForecastSlot } from '../types'
import type { Plan } from '../window'
import { Co2e } from './ui'

interface Row extends ForecastSlot { i: number }

const MARGIN = { top: 8, right: 4, bottom: 0, left: 0 }
const AXIS = { width: 36, tickLine: false, axisLine: false, tick: { fill: '#b5dbe4', fontSize: 12 } } as const
const CURSOR = { stroke: '#f3f9f6', strokeWidth: 1 }

function SlotTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Row }[] }) {
  const slot = payload?.[0]?.payload
  if (!active || !slot) return null
  return (
    <div className="num rounded-control bg-surface px-3 py-2 text-label text-ink shadow-[0_4px_16px_rgb(11_46_58/0.28)]">
      <p className="font-semibold">{when(slot.timestamp)}</p>
      <p className="mt-1 text-body"><b className="font-semibold">{whole(slot.predicted_gco2_kwh)}</b> g <Co2e /> per kWh</p>
      <p className="text-mute">Cleaner than {whole(slot.renewable_score)}% of the past year</p>
      <p className="mt-1 text-mute">
        Sun {whole(slot.global_rad_w)} W/m², wind {slot.wind_speed_100m_ms.toFixed(1)} m/s, {whole(slot.temp_2m_c)}°C
      </p>
    </div>
  )
}

function Headline({ plan }: { plan: Plan }) {
  if (plan.from === 0 || plan.percent < 1)
    return (
      <>
        <h2 className="text-display font-semibold">Start it now</h2>
        <p className="mt-1 text-prose text-on-base-mute">No hour before your deadline is cleaner.</p>
      </>
    )
  return (
    <>
      <h2 className="num text-display font-semibold">Run it at {when(plan.start)}</h2>
      <p className="num mt-1 text-prose text-on-base-mute">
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
  const [layers, setLayers] = useState({ sun: true, wind: true })
  const [asTable, setAsTable] = useState(false)
  const rows: Row[] = slots.map((s, i) => ({ ...s, i }))
  const late = deadlineHours * 4
  const onTheHour = rows.filter((r) => r.timestamp.slice(14, 16) === '00')
  // Leave out ticks too close to the right edge for their label.
  const ticks = onTheHour.filter((r) => Number(r.timestamp.slice(11, 13)) % 3 === 0 && r.i < 93).map((r) => r.i)
  const top = Math.ceil(Math.max(...slots.map((s) => s.predicted_gco2_kwh)) / 100) * 100
  const xAxis = { dataKey: 'i', ticks, interval: 0, tickLine: false, axisLine: { stroke: '#2f7188' } } as const

  const bar = (props: { x?: number; y?: number; width?: number; height?: number; index?: number }) => {
    const i = props.index ?? 0
    const fill = i >= plan.from && i < plan.to ? 'var(--color-clean)' : i < late ? 'var(--color-slot)' : 'var(--color-slot-late)'
    const { x = 0, y = 0, width = 0, height = 0 } = props
    return (
      <g>
        <Rectangle x={x} y={y} width={width} height={height} fill={fill} radius={[1.5, 1.5, 0, 0]} />
        {/* The dim bars alone are 1.6:1 on the panel, so a bright top edge carries their shape. */}
        {i >= late && <rect x={x} y={y} width={width} height={2} fill="var(--color-slot)" />}
      </g>
    )
  }

  const toggle = 'min-h-8 rounded-control border border-slot/50 px-2.5 text-label font-medium text-on-base transition-colors hover:border-on-base aria-pressed:border-on-base aria-pressed:bg-on-base aria-pressed:text-base max-md:min-h-11'

  return (
    <section data-element="forecast-strip" aria-label="24-hour carbon forecast" className="on-base min-w-0 rounded-panel bg-base p-5 text-on-base max-md:p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div aria-live="polite"><Headline plan={plan} /></div>
        <div className="flex gap-1.5">
          <button type="button" className={toggle} aria-pressed={layers.sun} onClick={() => setLayers((l) => ({ ...l, sun: !l.sun }))}>Sun</button>
          <button type="button" className={toggle} aria-pressed={layers.wind} onClick={() => setLayers((l) => ({ ...l, wind: !l.wind }))}>Wind</button>
          <button type="button" className={toggle} aria-pressed={asTable} onClick={() => setAsTable((t) => !t)}>Table</button>
        </div>
      </div>

      {asTable ? (
        <div role="region" aria-label="Hourly forecast" tabIndex={0} className="mt-5 h-[25rem] overflow-auto">
          <table className="num w-full text-right">
            <thead className="sticky top-0 bg-base text-label text-on-base-mute">
              <tr>
                <th scope="col" className="py-2 text-left font-medium">Time</th>
                <th scope="col" className="font-medium">g <Co2e />/kWh</th>
                <th scope="col" className="font-medium">Sun, W/m²</th>
                <th scope="col" className="font-medium">Wind, m/s</th>
                <th scope="col" className="pr-2 font-medium">Temp, °C</th>
              </tr>
            </thead>
            <tbody>
              {onTheHour.map((r) => (
                <tr key={r.i} className="border-t border-slot-late">
                  <th scope="row" className="py-2 text-left font-medium">{when(r.timestamp)}</th>
                  <td>{whole(r.predicted_gco2_kwh)}</td>
                  <td>{whole(r.global_rad_w)}</td>
                  <td>{r.wind_speed_100m_ms.toFixed(1)}</td>
                  <td className="pr-2">{whole(r.temp_2m_c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="num mt-5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-label text-on-base-mute">
            <p className="mr-auto">Texas grid, g <Co2e /> per kWh</p>
            <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-clean" />Cleanest hour, {time(plan.start)} to {time(plan.end)}</span>
            {late < slots.length && <span className="flex items-center gap-1.5"><i className="size-2.5 border-t-2 border-slot bg-slot-late" />After your deadline</span>}
          </div>
          <div className="mt-1 h-60 max-md:h-52">
            <ResponsiveContainer>
              <BarChart data={rows} margin={MARGIN} barCategoryGap="14%" syncId="day">
                <CartesianGrid vertical={false} stroke="#1f6880" />
                <XAxis {...xAxis} tick={{ fill: '#b5dbe4', fontSize: 12 }} tickFormatter={(i: number) => hour(slots[i]!.timestamp)} minTickGap={0} />
                <YAxis {...AXIS} domain={[0, top]} ticks={Array.from({ length: top / 100 + 1 }, (_, i) => i * 100)} />
                {late < slots.length && <ReferenceLine x={late} stroke="#f3f9f6" strokeDasharray="3 3" />}
                <Tooltip content={SlotTooltip} cursor={{ fill: 'rgb(243 249 246 / 0.16)', stroke: 'none' }} offset={16} isAnimationActive={false} />
                <Bar dataKey="predicted_gco2_kwh" shape={bar} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {layers.sun && (
            <Strip label={`Sun in ${place}, W/m²`}>
              <AreaChart data={rows} margin={MARGIN} syncId="day">
                <XAxis {...xAxis} tick={false} height={1} />
                <YAxis {...AXIS} domain={[0, 1000]} ticks={[0, 1000]} />
                <Tooltip content={() => null} cursor={CURSOR} />
                <Area dataKey="global_rad_w" stroke="#f3f9f6" strokeWidth={2} fill="#8cc5d4" fillOpacity={0.25} isAnimationActive={false} activeDot={{ r: 4, fill: '#f3f9f6', stroke: '#00506a' }} />
              </AreaChart>
            </Strip>
          )}
          {layers.wind && (
            <Strip label={`Wind at 100 m in ${place}, m/s`}>
              <LineChart data={rows} margin={MARGIN} syncId="day">
                <XAxis {...xAxis} tick={false} height={1} />
                <YAxis {...AXIS} domain={[0, (max: number) => Math.max(15, Math.ceil(max / 5) * 5)]} tickCount={2} />
                <Tooltip content={() => null} cursor={CURSOR} />
                <Line dataKey="wind_speed_100m_ms" stroke="#f3f9f6" strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, fill: '#f3f9f6', stroke: '#00506a' }} />
              </LineChart>
            </Strip>
          )}
        </div>
      )}
    </section>
  )
}

function Strip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <div className="mt-3">
      <p className="text-label text-on-base-mute">{label}</p>
      <div className="h-14"><ResponsiveContainer>{children}</ResponsiveContainer></div>
    </div>
  )
}
