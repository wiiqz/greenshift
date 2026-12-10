import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { apiFor, isLive, Unreachable, type Mode } from './api/client'
import type { Shown } from './components/ForecastChart'
import { FOOT, PLACES, PlacePicker, Shortcuts, Sidebar, Sources, Toolbar, VIEWS, type Place, type View } from './components/HeaderBar'
import { ImpactView } from './components/impact/ImpactView'
import { useJobFlow } from './components/jobs/useJobFlow'
import { MethodView } from './components/MethodView'
import { Schedule } from './components/Schedule'
import { Co2e, still } from './components/ui'
import { grams, time } from './format'
import { markdown, sections } from './report'
import type { ForecastResponse, ImpactSummary, Job } from './types'

const POLL_MS = 3_000
const FORECAST_MS = 5 * 60_000
/** A forecast that can't be refreshed stays on screen this long after its first slot. */
const KEEP_MS = 45 * 60_000

interface Route { view: View; allJobs: boolean }
const routeFromHash = (): Route => {
  const hash = location.hash.slice(1)
  return { view: hash === 'impact' || hash === 'method' ? hash : 'schedule', allJobs: hash === 'jobs' }
}

/** How the next change of address should look. */
interface Trip { instant?: boolean; to?: string; deal?: DOMRect }

let viewChanges = 0
/** Runs a change of view inside a view transition, where there is one and motion is wanted. `stays` names the panels both views have. */
function changeView(update: () => void, stays: string) {
  if (!document.startViewTransition || still()) return update()
  const root = document.documentElement, turn = ++viewChanges
  root.dataset.viewChange = stays
  const transition = document.startViewTransition(update)
  transition.ready.catch(() => {}) // skipped, because another view was opened or the tab is hidden
  void transition.finished.finally(() => { if (turn === viewChanges) delete root.dataset.viewChange })
}

const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')
const isOver = (status: Job['status'] | undefined) => status === 'COMPLETED' || status === 'FAILED'
/** The one-screen layout; narrower, the tiles stack and the page scrolls. */
const isWide = () => matchMedia('(width >= 68.75rem)').matches

const KEYS = 'wattwindow:keys'
const MOTION = 'wattwindow:motion' // the landing page's switch for everything that moves by itself
function store(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private window: it lasts until the page closes */ }
}

export function App() {
  const [route, setRoute] = useState(routeFromHash)
  const [dealFrom, setDealFrom] = useState<DOMRect | null>(null)
  const [mode, setMode] = useState<Mode | null>(null)
  const [checking, setChecking] = useState(false)
  const [noAnswer, setNoAnswer] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [place, setPlace] = useState<Place>(PLACES[0]!)
  const [deadlineHours, setDeadlineHours] = useState(8)
  const [forecast, setForecast] = useState<{ data: ForecastResponse; place: Place } | null>(null)
  const [forecastError, setForecastError] = useState<{ text: string; unreachable: boolean } | null>(null)
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [summary, setSummary] = useState<ImpactSummary | null>(null)
  const [jobsError, setJobsError] = useState('')
  const [toast, setToast] = useState<{ id: number; text: ReactNode } | null>(null)
  // On a low screen the main chart keeps its height, and sun and wind start switched off.
  const [shown, setShown] = useState<Shown>(() => {
    const room = !isWide() || innerHeight >= 840
    return { sun: room, wind: room, table: false }
  })
  const [help, setHelp] = useState(false)
  const [keysOn, setKeysOn] = useState(document.documentElement.dataset.keys !== 'off')
  const [lightMoves, setLightMoves] = useState(document.documentElement.dataset.motion !== 'paused')

  const { view, allJobs } = route
  const modeRef = useRef(mode)
  modeRef.current = mode
  const routeRef = useRef(route)
  routeRef.current = route

  // Each job's last known status. A job that ends while the page is open goes into `fresh`: its receipt rolls up the first
  // time it is seen, and only then.
  const known = useRef<Map<string, Job['status']> | null>(null)
  const fresh = useRef(new Set<string>())

  /* Connection and data */

  const switchTo = useCallback((next: Mode) => {
    setForecast(null)
    setJobs(null)
    setSummary(null)
    setForecastError(null)
    setJobsError('')
    setNoAnswer(false)
    known.current = null
    setMode(next)
    setAttempt((n) => n + 1) // reconnecting in the same mode has to load again too
  }, [])

  const connect = useCallback(async (asked = true) => {
    setChecking(true)
    setNoAnswer(false)
    const live = await isLive()
    setChecking(false)
    if (live) switchTo('live')
    else if (modeRef.current !== 'sample') switchTo('sample')
    else if (asked) setNoAnswer(true)
  }, [switchTo])

  useEffect(() => { void connect(false) }, [connect])

  const loadForecast = useCallback(async (signal: { stale: boolean }) => {
    if (!mode) return
    try {
      const data = await apiFor(mode).forecast(place.lat, place.lon)
      if (signal.stale) return
      setForecast({ data, place })
      setForecastError(null)
    } catch (e) {
      if (signal.stale) return
      const unreachable = e instanceof Unreachable
      setForecastError({ text: unreachable ? 'The API stopped answering.' : message(e), unreachable })
    }
  }, [mode, place, attempt])

  useEffect(() => {
    const signal = { stale: false }
    void loadForecast(signal)
    const timer = setInterval(() => void loadForecast(signal), FORECAST_MS)
    return () => { signal.stale = true; clearInterval(timer) }
  }, [loadForecast])

  function pickPlace(next: Place) {
    setForecastError(null)
    setPlace(next)
  }

  function retry() {
    if (forecastError?.unreachable) return void connect()
    setForecastError(null)
    setAttempt((n) => n + 1)
  }

  const loadJobs = useCallback(async () => {
    if (!mode) return
    try {
      const [nextJobs, nextSummary] = await Promise.all([apiFor(mode).jobs(), apiFor(mode).summary()])
      if (modeRef.current !== mode) return
      const before = known.current
      const ended = before ? nextJobs.filter((j) => isOver(j.status) && !isOver(before.get(j.id))) : []
      known.current = new Map(nextJobs.map((j) => [j.id, j.status]))
      for (const job of ended) if (job.status === 'COMPLETED') fresh.current.add(job.id)
      setJobs(nextJobs)
      setSummary(nextSummary)
      setJobsError('')
      // On Schedule the job card itself shows this.
      const job = ended[0]
      if (job && routeRef.current.view !== 'schedule')
        setToast({
          id: Date.now(),
          text: job.status === 'FAILED' ? 'A job failed. Its output is on Schedule.'
            : <>Job done. {job.fast_forward ? 'Projected saving' : 'Saving'}: {grams(job.saved_gco2_total).join(' ')} <Co2e />.</>,
        })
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

  const createJob = useCallback(async (command: string, fastForward: boolean) => {
    if (!mode) throw new Error('Still looking for the API. Try again in a moment.')
    const pending = apiFor(mode).createJob({ command, deadline_hours: deadlineHours, fast_forward: fastForward, lat: place.lat, lon: place.lon })
    setTimeout(() => void loadJobs(), 400) // a demo's answer only comes when its command has finished
    const job = await pending
    await loadJobs()
    return job
  }, [mode, deadlineHours, place, loadJobs])

  const flow = useJobFlow({ jobs, createJob, fresh: fresh.current })

  /* Addresses: #schedule, #jobs (Schedule with Jobs over the whole grid), #impact, #method */

  const trip = useRef<Trip>({})
  const hasPanels = useRef(false)
  const jobsTrip = useRef({ openedHere: false, closing: false, scroll: 0 })
  const go = useCallback((hash: string, how: Trip = {}) => {
    if (location.hash === `#${hash}`) return
    trip.current = how
    location.hash = hash
  }, [])

  useEffect(() => {
    const onHash = () => {
      const before = routeRef.current, next = routeFromHash(), how = trip.current, jobsView = jobsTrip.current
      trip.current = {}
      jobsView.closing = false
      if (!next.allJobs) jobsView.openedHere = false
      const turned = next.view !== before.view
      const update = () => {
        flushSync(() => { setRoute(next); setDealFrom(null) })
        if (turned) scrollTo(0, 0)
        else if (next.allJobs !== before.allJobs) {
          // The browser went to the heading called #jobs. And when the list closes, the other tiles are back a moment later.
          const place = () => scrollTo(0, next.allJobs && !isWide() ? 0 : jobsView.scroll)
          place()
          requestAnimationFrame(place)
        }
        if (how.to) document.querySelector(how.to)?.scrollIntoView()
        if (how.deal) flushSync(() => setDealFrom(how.deal!)) // after the scroll, so the receipts are measured where they stay
      }
      const samePlaces = hasPanels.current && scrollY < 8 && !before.allJobs && !next.allJobs
      if (turned && !how.instant && !how.deal) changeView(update, !samePlaces ? '' : before.view === 'method' || next.view === 'method' ? 'side' : 'panel side')
      else update()
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  const showAllJobs = useCallback((open: boolean) => {
    const jobsView = jobsTrip.current
    if (open === routeRef.current.allJobs || jobsView.closing) return
    if (open) {
      jobsView.openedHere = true
      jobsView.scroll = scrollY
      return go('jobs')
    }
    jobsView.closing = true
    if (jobsView.openedHere) history.back()
    else location.replace('#schedule')
  }, [go])

  const title = VIEWS.find((v) => v.id === view)!.label
  useEffect(() => { document.title = view === 'schedule' ? 'WattWindow' : `${title} · WattWindow` }, [view, title])

  const receipts = '[data-tile="receipts"]'
  const anyReceipt = jobs?.some((j) => j.status === 'COMPLETED')

  /* Keys. They do nothing while you type, and nothing they do is animated. */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') return showAllJobs(false)
      const typing = e.target instanceof HTMLElement && e.target.closest('textarea, select, [contenteditable], input:not([type=range], [type=radio], [type=checkbox])')
      if (typing || !keysOn || e.repeat) return
      const view = VIEWS[Number(e.key) - 1]
      if (view) go(view.id, { instant: true })
      else if (e.key === '?') setHelp(true)
      else if (e.key === 't' && routeRef.current.view === 'schedule') setShown((s) => ({ ...s, table: !s.table }))
      else if (e.key === 'n') {
        const write = () => document.querySelector<HTMLElement>('[data-tile="new"] textarea')?.focus()
        if (routeRef.current.view === 'schedule' && !routeRef.current.allJobs) write()
        else {
          addEventListener('hashchange', () => requestAnimationFrame(write), { once: true })
          go('schedule', { instant: true })
        }
      } else return
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [go, showAllJobs, keysOn])

  useEffect(() => {
    document.documentElement.dataset.keys = keysOn ? 'on' : 'off'
  }, [keysOn])

  /* The page */

  const data = forecast?.data
  const kept = forecast?.place === place && Date.now() - Date.parse(forecast.data.slots[0]!.timestamp) < KEEP_MS
  const failure = forecastError && !kept ? forecastError.text : ''
  hasPanels.current = Boolean(data?.meta.validation) && !failure
  const sources = (
    <Sources mode={mode} checking={checking} forecast={data} onToggle={() => (mode === 'live' ? switchTo('sample') : void connect())} lightMoves={lightMoves}
      onLight={(moves) => { setLightMoves(moves); store(MOTION, moves ? 'on' : 'paused'); document.documentElement.dataset.motion = moves ? 'on' : 'paused' }} />
  )
  const link = (text: string, onClick: () => void) => (
    <button type="button" disabled={checking} onClick={onClick}
      className="relative ml-1 font-semibold text-base underline underline-offset-2 transition-colors before:absolute before:-inset-x-2 before:-inset-y-3.5 hover:text-ink disabled:no-underline">
      {checking ? 'Connecting' : text}
    </button>
  )
  const strong = (text: string) => <b className="font-semibold text-ink">{text}</b>

  const notice = mode === 'sample' ? (
    <>{strong(noAnswer ? 'Still no answer on port 8000.' : 'Sample data.')} The forecast is a recording from Dec 10, 2026, and jobs are simulated. {link('Reconnect', () => void connect())}</>
  ) : forecastError && kept ? (
    <>{strong('This forecast could not be refreshed.')} {forecastError.text} {link('Try again', retry)}</>
  ) : data && !data.meta.validation ? (
    <>
      {strong('Backup model, trained on made-up data.')}{' '}
      {data.meta.data_source === 'cached_ercot_profile' ? 'The weather is a made-up typical day, because no weather service answers.' : 'The real one’s weather service isn’t answering.'}
    </>
  ) : view === 'schedule' && data && !failure ? (
    <>Texas grid.{data.meta.generated_at && ` Forecast made ${time(data.meta.generated_at)}`}</>
  ) : null

  const waiting = failure ? (
    <section role="alert" className="tile max-w-[60ch] p-5">
      <h2 className="text-title font-semibold">No forecast for {place.name}</h2>
      <p className="mt-1 text-prose text-mute">{failure}</p>
      <button type="button" className="btn-quiet mt-4" onClick={retry}>Try again</button>
    </section>
  ) : <div aria-busy="true" aria-label="Loading" className="tile tile-empty h-96" />

  return (
    <div className="md:flex">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}
        className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:m-2 focus:rounded-control focus:bg-surface focus:p-3">Skip to content</a>
      <Sidebar view={view}>
        {sources}
        <button type="button" className={`${FOOT} pointer-coarse:hidden`} onClick={() => setHelp(true)}>
          Keyboard shortcuts{keysOn && <kbd className="key">?</kbd>}
        </button>
      </Sidebar>
      <main id="main" tabIndex={-1} className={`page ${view === 'schedule' ? 'page-fit' : ''}`}>
        <Toolbar title={title} aside={view === 'schedule' && <PlacePicker place={place} onChange={pickPlace} />}>{notice}</Toolbar>
        {view === 'schedule' && (
          <Schedule flow={flow} jobs={jobs} jobsError={jobsError} summary={summary} sample={mode === 'sample'}
            forecast={forecast && { data: forecast.data, place: forecast.place.name }} place={place.name} stale={forecast?.place !== place} failure={failure} onRetry={retry}
            onHome={PLACES.includes(place) ? undefined : () => pickPlace(PLACES[0]!)}
            deadlineHours={deadlineHours} onDeadline={setDeadlineHours} shown={shown} onShown={setShown} allJobs={allJobs} onAllJobs={showAllJobs}
            onReceipts={() => go('impact', anyReceipt ? { to: receipts } : {})}
            onAllReceipts={() => go('impact', { to: receipts, deal: still() ? undefined : document.querySelector('[data-tile="card"]')?.getBoundingClientRect() })} />
        )}
        {view === 'impact' && (data
          ? <ImpactView jobs={jobs} fresh={fresh.current} validation={data.meta.validation} onSchedule={() => go('schedule')} dealFrom={dealFrom} />
          : waiting)}
        {view === 'method' && (data && mode
          ? <MethodView sections={sections(data)} report={() => markdown(data, summary, jobs ?? [], mode)} />
          : waiting)}
        <div className="mt-5 md:hidden">{sources}</div>
      </main>
      {/* Only for a job that ends while another view is open. Bottom left, clear of every button. */}
      <div role="status" className="pointer-events-none fixed bottom-4 left-4 z-20 md:bottom-5 md:left-[13.75rem]">
        {toast && view !== 'schedule' && <p key={toast.id} className="num fade-in rounded-control bg-ink px-4 py-3 font-medium text-on-base shadow-[0_4px_16px_rgb(11_46_58/0.28)]">{toast.text}</p>}
      </div>
      <Shortcuts open={help} onClose={() => setHelp(false)} keysOn={keysOn} onKeys={(on) => { setKeysOn(on); store(KEYS, on ? 'on' : 'off') }} />
    </div>
  )
}
