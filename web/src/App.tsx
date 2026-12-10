import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { apiFor, isLive, Unreachable, type Mode } from './api/client'
import { ForecastChart } from './components/ForecastChart'
import { ModeButton, PLACES, PlacePicker, Sidebar, type Place, type View } from './components/HeaderBar'
import { ImpactView } from './components/ImpactReceipts'
import { JobForm, JobTable } from './components/JobOrchestrator'
import { MethodView } from './components/MethodView'
import { Co2e, Roll, still } from './components/ui'
import { grams, when, whole } from './format'
import { markdown, sections } from './report'
import type { ForecastResponse, ImpactSummary, Job } from './types'
import { chooseWindow } from './window'

const POLL_MS = 3_000
const FORECAST_MS = 5 * 60_000
const TITLES: Record<View, string> = { schedule: 'Schedule', impact: 'Impact', method: 'Method' }

const viewFromHash = (): View => {
  const hash = location.hash.slice(1)
  return hash === 'impact' || hash === 'method' ? hash : 'schedule'
}

let viewChanges = 0
/** Runs a change of view inside a view transition, where there is one and motion is wanted. */
function changeView(update: () => void) {
  if (!document.startViewTransition || still()) return update()
  const root = document.documentElement, turn = ++viewChanges
  root.dataset.viewChange = ''
  const transition = document.startViewTransition(update)
  transition.ready.catch(() => {}) // skipped, because another view was opened or the tab is hidden
  void transition.finished.finally(() => { if (turn === viewChanges) delete root.dataset.viewChange })
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')

export function App() {
  const [view, setView] = useState(viewFromHash)
  const [mode, setMode] = useState<Mode | null>(null)
  const [checking, setChecking] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [place, setPlace] = useState<Place>(PLACES[0]!)
  const [deadlineHours, setDeadlineHours] = useState(8)
  const [forecast, setForecast] = useState<ForecastResponse | null>(null)
  const [forecastError, setForecastError] = useState('')
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [summary, setSummary] = useState<ImpactSummary | null>(null)
  const [jobsError, setJobsError] = useState('')
  const [toast, setToast] = useState<{ id: number; text: ReactNode } | null>(null)

  const modeRef = useRef(mode)
  modeRef.current = mode

  // Jobs that finished while the page was open. Their receipt rolls up the first time it is seen, and only then.
  const finished = useRef<Set<string> | null>(null)
  const fresh = useRef(new Set<string>())

  const switchTo = useCallback((next: Mode) => {
    setForecast(null)
    setJobs(null)
    setSummary(null)
    setForecastError('')
    setJobsError('')
    finished.current = null
    setMode(next)
    setAttempt((n) => n + 1) // reconnecting in the same mode has to load again too
  }, [])

  const connect = useCallback(async () => {
    setChecking(true)
    const live = await isLive()
    setChecking(false)
    if (live) switchTo('live')
    else if (modeRef.current !== 'sample') switchTo('sample')
    else setToast({ id: Date.now(), text: 'Still no answer from the API on port 8000.' })
  }, [switchTo])

  useEffect(() => { void connect() }, [connect])

  useEffect(() => {
    const onHash = () => changeView(() => { flushSync(() => setView(viewFromHash())); scrollTo(0, 0) })
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    document.title = view === 'schedule' ? 'WattWindow' : `${TITLES[view]} · WattWindow`
  }, [view])

  const loadForecast = useCallback(async (signal: { stale: boolean }) => {
    if (!mode) return
    try {
      const next = await apiFor(mode).forecast(place.lat, place.lon)
      if (signal.stale) return
      setForecast(next)
      setForecastError('')
    } catch (e) {
      if (signal.stale) return
      setForecast(null)
      setForecastError(e instanceof Unreachable ? 'The API stopped answering.' : message(e))
    }
  }, [mode, place, attempt])

  useEffect(() => {
    const signal = { stale: false }
    void loadForecast(signal)
    const timer = setInterval(() => void loadForecast(signal), FORECAST_MS)
    return () => { signal.stale = true; clearInterval(timer) }
  }, [loadForecast])

  const loadJobs = useCallback(async () => {
    if (!mode) return
    try {
      const [nextJobs, nextSummary] = await Promise.all([apiFor(mode).jobs(), apiFor(mode).summary()])
      if (modeRef.current !== mode) return
      const done = nextJobs.filter((j) => j.status === 'COMPLETED').map((j) => j.id)
      if (finished.current) for (const id of done) if (!finished.current.has(id)) fresh.current.add(id)
      finished.current = new Set(done)
      setJobs(nextJobs)
      setSummary(nextSummary)
      setJobsError('')
    } catch (e) {
      if (modeRef.current === mode) setJobsError(message(e))
    }
  }, [mode])

  useEffect(() => {
    void loadJobs()
    const timer = setInterval(() => { if (!document.hidden) void loadJobs() }, POLL_MS)
    return () => clearInterval(timer)
  }, [loadJobs])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 6_000)
    return () => clearTimeout(timer)
  }, [toast])

  async function createJob(command: string, fastForward: boolean) {
    if (!mode) return
    const pending = apiFor(mode).createJob({ command, deadline_hours: deadlineHours, fast_forward: fastForward, lat: place.lat, lon: place.lon })
    setTimeout(() => void loadJobs(), 400)
    const job = await pending
    await loadJobs()
    setToast({
      id: Date.now(),
      text: job.status === 'COMPLETED' ? <>Job done. Projected saving: {grams(job.saved_gco2_total).join(' ')} <Co2e />.</>
        : job.status === 'FAILED' ? 'The job failed. Open it in the list to see its output.'
        : `Scheduled for ${when(job.scheduled_start_iso)}.`,
    })
  }

  const plan = useMemo(() => (forecast ? chooseWindow(forecast.slots, deadlineHours) : null), [forecast, deadlineHours])
  const recent = useMemo(() => [...new Set(jobs?.map((j) => j.command))], [jobs])
  const best = useMemo(() => (forecast ? chooseWindow(forecast.slots, 24) : null), [forecast])

  const unavailable = forecastError ? (
    <div role="alert" className="panel max-w-[60ch] p-5">
      <p className="text-title font-semibold">No forecast for {place.name}</p>
      <p className="mt-1 text-prose text-mute">{forecastError}</p>
      <button type="button" className="btn-quiet mt-4" onClick={() => void connect()}>Try again</button>
    </div>
  ) : null

  return (
    <div className="md:flex">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:m-2 focus:rounded-control focus:bg-surface focus:p-3">Skip to content</a>
      <Sidebar view={view} mode={mode} checking={checking} forecast={forecast} onToggleMode={() => (mode === 'live' ? switchTo('sample') : void connect())} />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[90rem] min-w-0 flex-1 px-4 py-5 outline-none md:px-8 md:py-6">
        {mode === 'sample' && (
          <p role="status" className="mb-5 rounded-control border border-control px-3 py-2">
            <b className="font-semibold">Sample data.</b> The forecast is a recording from Dec 10, 2026, and jobs are simulated. Start the API on port 8000 to use live data.
          </p>
        )}
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h1 className="font-display text-display font-semibold tracking-[-0.025em]">{TITLES[view]}</h1>
          {view === 'schedule' && <PlacePicker place={place} onChange={(p) => { setForecastError(''); setPlace(p) }} />}
        </div>

        <div className="mt-5">
          {view === 'schedule' && (
            <>
              {unavailable ?? (forecast && plan && best ? (
                <>
                  <Kpis forecast={forecast} bestStart={best.start} bestValue={best.then} now={plan.now} summary={summary} jobs={jobs} />
                  <div className="split mt-5">
                    <ForecastChart slots={forecast.slots} plan={plan} deadlineHours={deadlineHours} place={place.name} />
                    <JobForm recent={recent} plan={plan} best={best} deadlineHours={deadlineHours} onDeadline={setDeadlineHours} onSubmit={createJob} sample={mode === 'sample'} />
                  </div>
                </>
              ) : <ScheduleSkeleton />)}
              <div className="mt-5"><JobTable jobs={jobs} error={jobsError} /></div>
            </>
          )}
          {view === 'impact' && (unavailable ?? (forecast ? (
            <ImpactView jobs={jobs} fresh={fresh.current} validation={forecast.meta.validation} onSchedule={() => { location.hash = 'schedule' }} />
          ) : <div aria-busy="true" aria-label="Loading" className="h-96 rounded-panel bg-sunken" />))}
          {view === 'method' && (unavailable ?? (forecast && mode ? (
            <MethodView sections={sections(forecast)} report={() => markdown(forecast, summary, jobs ?? [], mode)} />
          ) : <div aria-busy="true" aria-label="Loading" className="h-96 rounded-panel bg-sunken" />))}
        </div>
        <div className="mt-8 md:hidden"><ModeButton mode={mode} checking={checking} onToggle={() => (mode === 'live' ? switchTo('sample') : void connect())} /></div>
      </main>
      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-4 z-10 flex justify-center md:inset-x-auto md:right-6 md:bottom-6">
        {toast && <p key={toast.id} className="num fade-in rounded-control bg-ink px-4 py-3 font-medium text-on-base shadow-[0_4px_16px_rgb(11_46_58/0.28)]">{toast.text}</p>}
      </div>
    </div>
  )
}

function Kpis({ forecast, bestStart, bestValue, now, summary, jobs }: {
  forecast: ForecastResponse; bestStart: Date; bestValue: number; now: number; summary: ImpactSummary | null; jobs: Job[] | null
}) {
  const waiting = jobs?.filter((j) => j.status === 'QUEUED').length ?? 0
  const projected = jobs?.some((j) => j.status === 'COMPLETED' && j.fast_forward)
  const [saved, unit] = grams(summary?.saved_gco2_total ?? 0)
  const items: [label: ReactNode, value: string, unit: ReactNode, note: ReactNode][] = [
    ['Grid now', whole(now), 'g/kWh', `Cleaner than ${whole(forecast.slots[0]!.renewable_score)}% of the past year`],
    ['Cleanest hour ahead', whole(bestValue), 'g/kWh', when(bestStart)],
    [<><Co2e /> avoided</>, saved, unit, projected ? 'Includes projected demo savings' : 'Across finished jobs'],
    ['Jobs finished', whole(summary?.completed_jobs ?? 0), '', waiting ? `${waiting} waiting for a clean hour` : 'None waiting'],
  ]
  return (
    <dl className="num grid grid-cols-2 gap-y-4 border-y border-rule py-4 lg:grid-cols-4">
      {items.map(([label, value, u, note], i) => (
        <div key={i} className="border-rule px-4 first:pl-0 max-lg:odd:pl-0 lg:not-first:border-l lg:not-first:pl-5 max-lg:even:border-l">
          <dt className="text-mute">{label}</dt>
          <dd className="mt-0.5 font-display text-display font-semibold"><Roll value={value} /> <span className="font-sans text-body font-medium text-mute">{u}</span></dd>
          <dd className="text-label text-mute">{note}</dd>
        </div>
      ))}
    </dl>
  )
}

function ScheduleSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the forecast">
      <div className="h-[6.8125rem] border-y border-rule max-lg:h-[14.75rem]" />
      <div className="split mt-5">
        <div className="h-[36.25rem] rounded-panel bg-sunken max-md:h-[43.5rem]" />
        <div className="h-[36.25rem] rounded-panel bg-sunken" />
      </div>
    </div>
  )
}
