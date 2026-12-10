import { ChevronRight } from 'lucide-react'
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react'
import { grams, percent, whole } from '../format'
import type { ForecastResponse, ForecastSlot, ImpactSummary, Job } from '../types'
import { chooseWindow } from '../window'
import { ForecastChart, type Readout, type Shown, type Slots } from './ForecastChart'
import { JobCard } from './jobs/JobCard'
import { JobsTile } from './jobs/JobsTile'
import { NewJob } from './jobs/NewJob'
import type { JobFlow } from './jobs/useJobFlow'
import { Co2e, Roll, still } from './ui'

/** Six tiles that answer each other: every small one does something to the forecast or to the job card. */
export function Schedule({ flow, jobs, jobsError, summary, sample, forecast, place, stale, failure, onRetry, onHome, deadlineHours, onDeadline, shown, onShown, allJobs, onAllJobs, onReceipts, onAllReceipts }: {
  flow: JobFlow
  jobs: Job[] | null
  jobsError: string
  summary: ImpactSummary | null
  sample: boolean
  /** The forecast on screen, which can still be the last place's. */
  forecast: { data: ForecastResponse; place: string } | null
  place: string
  stale: boolean
  /** Why there is no forecast for `place`. */
  failure: string
  onRetry: () => void
  /** Only for a place that was typed in. */
  onHome?: () => void
  deadlineHours: number
  onDeadline: (hours: number) => void
  shown: Shown
  onShown: (shown: Shown) => void
  allJobs: boolean
  onAllJobs: (open: boolean) => void
  onReceipts: () => void
  onAllReceipts: () => void
}) {
  const [readout, setReadout] = useState<Readout>(null)
  const [peek, setPeek] = useState<Slots | null>(null)
  const slots = forecast?.data.slots
  const plan = useMemo(() => (slots ? chooseWindow(slots, deadlineHours) : null), [slots, deadlineHours])
  const best = useMemo(() => (slots ? chooseWindow(slots, 24) : null), [slots])
  const recent = useMemo(() => [...new Set(jobs?.map((j) => j.command))], [jobs])

  if (!failure && !(slots && plan && best)) return <Frames />

  function readNow() {
    if (shown.table) onShown({ ...shown, table: false })
    setReadout(readout === 'now' ? null : 'now')
    document.querySelector('[data-tile="forecast"]')?.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' })
  }

  return (
    <div className="bento" data-all-jobs={allJobs || undefined}>
      {slots && plan && best && !failure ? (
        <>
          <ForecastChart slots={slots} plan={plan} best={best} deadlineHours={deadlineHours} onDeadline={onDeadline} place={forecast.place} stale={stale}
            shown={shown} onShown={onShown} readout={readout} onReadout={setReadout} peek={peek} />
          <NewJob flow={flow} plan={plan} recent={recent} sample={sample} />
        </>
      ) : (
        <>
          <section data-tile="forecast" role="alert" className="tile hero on-base pb-5">
            <h2 className="font-display text-answer font-semibold wrap-anywhere max-md:text-[2.177rem]">No forecast for {place}</h2>
            <p className="mt-2 max-w-[52ch] text-prose text-on-base-mute">{failure}</p>
            <div className="mt-4 flex gap-1.5">
              <button type="button" className="hero-btn" onClick={onRetry}>Try again</button>
              {onHome && <button type="button" className="hero-btn" onClick={onHome}>Go back to Houston</button>}
            </div>
          </section>
          <section data-tile="new" className="tile p-5 max-md:p-4">
            <h2 className="font-semibold">New job</h2>
            <p className="mt-1 max-w-[36ch] text-mute">A job needs a forecast to find its clean hour.</p>
          </section>
        </>
      )}
      {plan && <JobCard flow={flow} plan={plan} jobs={jobs} onAllReceipts={onAllReceipts} />}
      <GridNow now={failure ? null : plan!.now} score={slots?.[0]?.renewable_score ?? 0} reading={readout === 'now'} onPoint={setPeek} onRead={readNow} />
      <Avoided summary={summary} jobs={jobs} backtest={forecast?.data.meta.validation?.backtest['24h'].percent_saved} onOpen={onReceipts} />
      {slots || jobs?.length
        ? <JobsTile flow={flow} jobs={jobs} error={jobsError} slots={slots ?? UNKNOWN} deadlineHours={deadlineHours} onDeadline={onDeadline} onPeek={setPeek} expanded={allJobs} onExpand={onAllJobs} />
        : (
          <section data-tile="jobs" className="tile p-4">
            <h2 className="font-semibold">Jobs</h2>
            {jobsError ? <p className="mt-1 text-danger">Jobs could not be loaded. {jobsError} Trying again every few seconds.</p> : jobs && <p className="mt-1 text-mute">Nothing scheduled yet.</p>}
          </section>
        )}
    </div>
  )
}

/** Jobs can be listed before any forecast has arrived. With no time in it, no job finds its hour on the strip. */
const UNKNOWN: ForecastSlot[] = [{ timestamp: '', global_rad_w: 0, wind_speed_100m_ms: 0, temp_2m_c: 0, predicted_gco2_kwh: 0, renewable_score: 0 }]

const TILES = ['forecast', 'new', 'card', 'now', 'avoided', 'jobs']

function Frames() {
  return (
    <div className="bento" aria-busy="true" aria-label="Loading the forecast">
      {TILES.map((name) => <div key={name} data-tile={name} className="tile tile-empty" />)}
    </div>
  )
}

const HOUR: Slots = { from: 0, to: 4 }

function GridNow({ now, score, reading, onPoint, onRead }: {
  now: number | null; score: number; reading: boolean; onPoint: (slots: Slots | null) => void; onRead: () => void
}) {
  return (
    <button type="button" data-tile="now" className="tile tile-press num" disabled={now === null} aria-pressed={reading} title="Show this hour on the forecast" onClick={onRead}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') onPoint(HOUR) }} onPointerLeave={() => onPoint(null)}
      onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) onPoint(HOUR) }} onBlur={() => onPoint(null)}>
      <span className="tile-name">Grid now</span>
      {now !== null && <span className="tile-note">Cleaner than {whole(score)}% of the year</span>}
      <span className="tile-figure">{now === null ? '–' : <><Roll value={whole(now)} /> <small>g/kWh</small></>}</span>
      {/* From the past year's dirtiest hour to its cleanest. */}
      {now !== null && <span aria-hidden className="scale" style={{ '--at': `${score}%` } as CSSProperties}><i /></span>}
    </button>
  )
}

/** A finished receipt takes this long to roll. The total follows it, so you see where it came from. */
const RECEIPT_MS = 1_200

function Avoided({ summary, jobs, backtest, onOpen }: { summary: ImpactSummary | null; jobs: Job[] | null; backtest: number | undefined; onOpen: () => void }) {
  const done = jobs?.filter((j) => j.status === 'COMPLETED') ?? []
  const demos = done.filter((j) => j.fast_forward).length
  const next = summary && { saved: summary.saved_gco2_total, count: summary.completed_jobs, demos, all: done.length }
  const id = next && `${next.saved} ${next.count} ${next.demos}`
  const [total, setTotal] = useState({ id, next })
  useEffect(() => {
    if (total.id === id) return
    const timer = setTimeout(() => setTotal({ id, next }), total.id && id && !still() ? RECEIPT_MS : 0)
    return () => clearTimeout(timer)
  }, [id]) // polls bring new objects with the same numbers

  const t = total.next
  const [value, unit] = grams(t?.saved ?? 0)
  const note = !t ? '' : t.count === 0 ? 'No finished jobs yet' : t.count === 1 ? '1 job finished' : `${whole(t.count)} jobs finished`
  const honest = !t ? '' : t.count === 0 ? (backtest === undefined ? '' : `Backtest: ${percent(backtest)} less if jobs can wait a day`)
    : t.demos === 0 ? '' : t.demos === t.all ? 'Projected: every run was a demo' : 'Includes projected demo savings'
  const open = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return
    e.preventDefault()
    onOpen()
  }
  return (
    <a href="#impact" data-tile="avoided" data-none={t?.count === 0 || undefined} className="tile tile-press num" title="Show the receipts" onClick={open}>
      <span className="tile-name"><Co2e /> avoided</span>
      <span className="tile-note">{note}</span>
      <span className="tile-figure">{t ? <><Roll value={value} /> <small>{unit}</small></> : '–'}</span>
      <ChevronRight aria-hidden className="size-4 self-center justify-self-end text-mute [grid-area:figure]" />
      <span className="tile-foot">{honest}</span>
    </a>
  )
}
