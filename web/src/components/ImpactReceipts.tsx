import { useEffect, useRef, useState, type ReactNode } from 'react'
import { utcDate, grams, percent, time, wattHours, when, whole } from '../format'
import type { Deadline, Job, Validation } from '../types'
import { Co2e, Range, Roll } from './ui'

/** EPA, "Greenhouse Gas Emissions from a Typical Passenger Vehicle". */
const CAR_G_PER_MILE = 400
/** Same starting point as `wattwindow report`, so both show the same estimate. */
const CAMPUS = { machines: 500, hours: 15, watts: 77, deadline: '8h' as Deadline }
const DEADLINES: Deadline[] = ['4h', '8h', '12h', '24h']

export function ImpactView({ jobs, fresh, validation, onSchedule }: {
  jobs: Job[] | null
  /** Ids of jobs that finished since the page opened and whose receipt hasn't been seen yet. */
  fresh: Set<string>
  validation: Validation | undefined
  onSchedule: () => void
}) {
  return (
    <div className="space-y-10">
      {validation ? (
        <>
          <BacktestPanel v={validation} />
          <ScaleSimulator v={validation} />
        </>
      ) : (
        <p className="panel max-w-[60ch] p-5">
          The backtest belongs to the model trained on real grid data, and that model isn't in use right now because its
          weather service can't be reached. It comes back on its own when the service does.
        </p>
      )}
      <Receipts jobs={jobs} fresh={fresh} onSchedule={onSchedule} />
    </div>
  )
}

function BacktestPanel({ v }: { v: Validation }) {
  const day = v.backtest['24h']
  const scale = 30
  return (
    <section aria-labelledby="backtest">
      <h2 id="backtest" className="max-w-[26ch] font-display text-answer font-semibold">
        Jobs that could wait a day caused {percent(day.percent_saved)} less <Co2e />
      </h2>
      <p className="num mt-3 max-w-[68ch] text-prose text-mute">
        We replayed {utcDate(v.test.from)} to {utcDate(v.test.to)}, months the model never trained on. A one-hour job was
        submitted every hour, the model picked its start from day-ahead weather forecasts, and we scored that pick with
        the power plants that actually ran.
      </p>
      <div role="region" aria-labelledby="backtest" tabIndex={0} className="panel relative mt-5 overflow-x-auto">
        <table className="num w-full">
          <thead className="border-b border-rule text-left text-label text-mute">
            <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:font-medium [&>th:first-child]:pl-5 [&>th:last-child]:pr-5">
              <th scope="col">Deadline</th>
              <th scope="col" className="w-1/2 max-md:hidden">
                <span className="flex flex-wrap items-center gap-x-4">
                  <span className="flex items-center gap-1.5"><i className="h-2.5 w-4 rounded-[2px] bg-base" /><span><Co2e /> cut</span></span>
                  <span className="flex items-center gap-1.5"><i className="h-3.5 w-0.5 bg-ink" />Best possible</span>
                </span>
              </th>
              <th scope="col" className="text-right">Cut</th>
              <th scope="col" className="text-right">Best possible</th>
              <th scope="col" className="text-right max-sm:hidden">Fixed timetable</th>
              <th scope="col" className="text-right">Made dirtier</th>
            </tr>
          </thead>
          <tbody>
            {DEADLINES.map((d) => {
              const b = v.backtest[d]
              return (
                <tr key={d} className="border-b border-rule last:border-0 [&>*]:px-3 [&>*]:py-2.5 [&>*:first-child]:pl-5 [&>*:last-child]:pr-5">
                  <th scope="row" className="text-left font-medium whitespace-nowrap">{parseInt(d)} hours</th>
                  <td className="max-md:hidden" aria-hidden>
                    <div className="relative h-4">
                      <div className="absolute inset-y-0 left-0 rounded-r-[3px] bg-base" style={{ width: `${(b.percent_saved / scale) * 100}%` }} />
                      <div className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${(b.percent_saved_with_perfect_foresight / scale) * 100}%` }} />
                    </div>
                  </td>
                  <td className="text-right font-semibold">{b.percent_saved.toFixed(1)}%</td>
                  <td className="text-right">{b.percent_saved_with_perfect_foresight.toFixed(1)}%</td>
                  <td className="text-right max-sm:hidden">{v.backtest_fixed_timetable[d].percent_saved.toFixed(1)}%</td>
                  <td className="text-right">{b.percent_of_jobs_made_dirtier.toFixed(1)}%</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-[68ch] text-mute">
        The fixed timetable always picks the hour that is usually cleanest for that month. It gets close, so most of the cut comes
        from being willing to wait, and the forecast adds the rest.
      </p>
    </section>
  )
}

function ScaleSimulator({ v }: { v: Validation }) {
  const [machines, setMachines] = useState(CAMPUS.machines)
  const [hours, setHours] = useState(CAMPUS.hours)
  const [watts, setWatts] = useState(CAMPUS.watts)
  const [deadline, setDeadline] = useState(CAMPUS.deadline)
  const b = v.backtest[deadline]
  const kwh = machines * hours * 52 * (watts / 1000)
  const saved = kwh * (b.run_now_gco2_kwh - b.scheduled_gco2_kwh)
  const [value, unit] = grams(saved)
  return (
    <section aria-labelledby="scale" className="panel grid grid-cols-1 lg:grid-cols-2">
      <div className="space-y-5 p-5 max-md:p-4">
        <h2 id="scale" className="text-title font-semibold">What a campus could save in a year</h2>
        <Range id="machines" label="Machines" value={machines} min={1} max={500} shown={whole(machines)} onChange={setMachines} />
        <Range id="hours" label="Flexible compute per machine" value={hours} min={1} max={80} shown={`${hours} h a week`} onChange={setHours} />
        <Range id="watts" label="Power per machine" value={watts} min={20} max={600} shown={`${watts} W`} onChange={setWatts}>
          <p className="text-label text-mute">77 W is what we assume for a processor at full load. Set it higher for machines with a GPU.</p>
        </Range>
        <fieldset>
          <legend className="font-medium">Jobs can wait up to</legend>
          <div className="mt-2 grid grid-cols-4 overflow-hidden rounded-control border border-control">
            {DEADLINES.map((d) => (
              <label key={d} className="border-r border-control last:border-0">
                <input type="radio" name="scale-deadline" className="peer sr-only" checked={deadline === d} onChange={() => setDeadline(d)} />
                <span className="num flex min-h-9 cursor-pointer items-center justify-center font-medium transition-colors peer-checked:bg-base peer-checked:text-on-base peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-4 peer-focus-visible:outline-control hover:bg-sunken peer-checked:hover:bg-base max-md:min-h-11">{parseInt(d)} h</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="num flex flex-col justify-center border-rule p-5 max-lg:border-t max-md:p-4 lg:border-l">
        <p className="font-display text-display font-semibold wrap-anywhere">{value} {unit} <Co2e /></p>
        <p className="mt-1 text-prose">
          avoided a year, about the same as {whole(saved / CAR_G_PER_MILE)} miles in an average car.
        </p>
        <p className="mt-4 max-w-[56ch] text-label text-mute">
          {whole(kwh)} kWh a year, times the {whole(b.run_now_gco2_kwh - b.scheduled_gco2_kwh)} g per kWh that a{' '}
          {parseInt(deadline)}-hour deadline saved in the backtest. The backtest covers June to December, so a full year may
          differ. Car figure: EPA, 400 g <Co2e /> per mile.
        </p>
      </div>
    </section>
  )
}

function Receipts({ jobs, fresh, onSchedule }: { jobs: Job[] | null; fresh: Set<string>; onSchedule: () => void }) {
  const done = (jobs ?? []).filter((j) => j.status === 'COMPLETED')
  return (
    <section aria-labelledby="receipts">
      <h2 id="receipts" className="text-title font-semibold">Receipts</h2>
      {done.length === 0 ? (
        <div className="mt-2">
          <p className="max-w-[56ch] text-mute">Each finished job gets a receipt comparing its <Co2e /> with what it would have caused if it had started right away.</p>
          <button type="button" className="btn-quiet mt-3" onClick={onSchedule}>Schedule a job</button>
        </div>
      ) : (
        <ul className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {done.slice(0, 12).map((job) => <Receipt key={job.id} job={job} fresh={fresh} />)}
        </ul>
      )}
      {done.length > 12 && <p className="mt-3 text-mute">Showing the latest 12 of {done.length}.</p>}
    </section>
  )
}

function Receipt({ job, fresh }: { job: Job; fresh: Set<string> }) {
  const ref = useRef<HTMLLIElement>(null)
  const [play, setPlay] = useState(false)
  useEffect(() => {
    if (!fresh.has(job.id)) return
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      fresh.delete(job.id)
      setPlay(true)
      seen.disconnect()
    }, { threshold: 0.5 })
    seen.observe(ref.current!)
    return () => seen.disconnect()
  }, [fresh, job.id])
  const share = job.baseline_gco2_total ? (job.actual_gco2_total / job.baseline_gco2_total) * 100 : 100
  return (
    <li ref={ref} className="panel num p-5 max-md:p-4">
      <p className="truncate font-mono text-label" title={job.command}>{job.command}</p>
      <p className="text-label text-mute">{job.completed_at && `Finished ${when(job.completed_at)}`}</p>
      <div className="mt-4 space-y-3">
        <Bar label={job.fast_forward ? 'Started now' : 'Started right away'} play={play} value={job.baseline_gco2_total} width={100} className="bg-control" />
        <Bar label={`In the ${time(job.scheduled_start_iso)} clean hour`} play={play} value={job.actual_gco2_total} width={share} className="bg-clean ring-1 ring-ink/40 ring-inset" />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 border-t border-rule pt-3">
        <div>
          <dt className="text-label text-mute">{job.fast_forward ? 'Projected saving' : 'Saving'}</dt>
          <dd className="text-title font-semibold"><Roll play={play} value={grams(job.saved_gco2_total).join(' ')} /> <span className="font-normal text-mute">(<Roll play={play} value={percent(job.percent_reduction)} />)</span></dd>
        </div>
        <div>
          <dt className="text-label text-mute">Energy, {job.energy_method ?? 'estimated'}</dt>
          <dd className="text-title font-semibold"><Roll play={play} value={wattHours(job.actual_wh)} /></dd>
        </div>
      </dl>
      {job.fast_forward && <p className="mt-3 text-label text-mute">Demo run: it ran right away, so the saving is what waiting would have achieved.</p>}
    </li>
  )
}

function Bar({ label, value, width, play, className }: { label: ReactNode; value: number; width: number; play: boolean; className: string }) {
  return (
    <div>
      <div className="flex justify-between gap-3"><span>{label}</span><span className="font-medium whitespace-nowrap"><Roll play={play} value={grams(value).join(' ')} /> <Co2e /></span></div>
      <div className={`mt-1 h-3 rounded-r-[3px] ${className} ${play ? 'grow-in' : ''}`} style={{ width: `${width}%` }} />
    </div>
  )
}
