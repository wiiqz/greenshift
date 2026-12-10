import { Check, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { grams, time, when, whole } from '../../format'
import type { Job } from '../../types'
import type { Plan } from '../../window'
import { BlankReceipt, Receipt } from '../impact/Receipt'
import { Swap, still } from '../ui'
import { Again, Elapsed, countdown, finishBy, isOver, statusOf, toEnd, useMinute } from './status'
import { depart, type Trip } from './travel'
import './jobs.css'
import type { JobFlow, Shown } from './useJobFlow'

/**
 * One job at a time, as one card: it comes from the form, waits, runs and turns into its receipt. A card on its way lies
 * over the one it replaces, so the tile is never empty and a refused card uncovers what was there.
 */
export function JobCard({ flow, plan, jobs, onAllReceipts, className = '' }: {
  flow: JobFlow
  plan: Plan
  jobs: Job[] | null
  onAllReceipts: () => void
  className?: string
}) {
  const { card, under } = flow
  const tile = useRef<HTMLElement>(null)
  const find = (shown: Shown) => jobs?.find((j) => j.id === shown.id)
  const receipts = jobs?.filter((j) => j.status === 'COMPLETED').length ?? 0
  const onTop = card && !card.trip && find(card)?.status === 'COMPLETED'

  // On a phone the tile can be below the fold when the button or a row further down is pressed.
  useEffect(() => {
    if (card && (card.trip === 'out' || card.slide)) tile.current!.scrollIntoView({ block: 'nearest', behavior: still() ? 'auto' : 'smooth' })
  }, [card?.key])

  return (
    <section ref={tile} data-tile="card" aria-label="Job card" data-flying={card?.trip ? '' : undefined} className={`jc ${className}`}>
      <Announce card={card} job={card ? find(card) : undefined} />
      {receipts > 1 && onTop && <i aria-hidden className="jc-edges" data-two={receipts > 2 || undefined} />}
      {!under && (!card || card.trip) && <Empty key="empty" covered={Boolean(card)} />}
      {[under, card].map((shown) => shown && (
        <Card key={shown.key} flow={flow} shown={shown} job={find(shown)} plan={plan} covered={shown !== card}
          onAllReceipts={receipts > 1 ? onAllReceipts : undefined} />
      ))}
    </section>
  )
}

/** Says what happens to the job in the card. A job picked from the list says nothing: its row was just read out. */
function Announce({ card, job }: { card: Shown | null; job: Job | undefined }) {
  const [text, say] = useState('')
  const last = useRef<string>()
  const status = job && statusOf(job)
  useEffect(() => {
    const same = last.current === card?.key
    last.current = card?.key
    if (!job || !(same || card!.pressedAt)) return
    say({
      QUEUED: `Scheduled for ${when(job.scheduled_start_iso)}.`,
      RUNNING: 'The job is running.',
      COMPLETED: `Job done. ${job.fast_forward ? 'Projected saving' : 'Saving'}: ${grams(job.saved_gco2_total).join(' ')} CO2e.`,
      FAILED: 'The job failed. Its output is in the job card.',
    }[status!])
  }, [card?.key, status])
  return <p role="status" className="sr-only">{text}</p>
}

function Empty({ covered }: { covered: boolean }) {
  return (
    <div className="jc-lift" aria-hidden={covered}>
      <div className="jc-card">
        <div className="jc-face jc-paper">
          <BlankReceipt>
            <h2 className="font-semibold text-ink">Receipt</h2>
            <p className="mt-1">Your job lands here and turns into its receipt.</p>
          </BlankReceipt>
        </div>
      </div>
    </div>
  )
}

function Card({ flow, shown, job, plan, covered, onAllReceipts }: {
  flow: JobFlow
  shown: Shown
  job: Job | undefined
  plan: Plan
  covered: boolean
  onAllReceipts: (() => void) | undefined
}) {
  const lift = useRef<HTMLDivElement>(null)
  const trip = useRef<Trip | null>(null)
  // What the form promised, kept while the job has no id, so moving the deadline now doesn't change a card already sent.
  const [promise] = useState(plan)
  const over = !shown.trip && isOver(job)
  const [wasOver] = useState(over)
  const [printed, setPrinted] = useState(over)
  const [unseen, setUnseen] = useState(false)

  useLayoutEffect(() => {
    if (shown.trip !== 'out') return
    if (still() || !flow.field.current) {
      lift.current!.animate({ opacity: [0, 1] }, 120)
      return flow.arrived()
    }
    trip.current = depart(lift.current!, flow.field.current, flow.arrived)
    return () => { trip.current?.end(); trip.current = null }
  }, []) // once, whatever happens to the job while it travels
  useLayoutEffect(() => {
    if (shown.trip === 'back') (trip.current ? trip.current.back() : flow.arrived())
    else if (!shown.trip) trip.current?.end()
  }, [shown.trip])

  useLayoutEffect(() => {
    if (over && !covered && flow.justFinished(job!.id)) setUnseen(true)
  }, [over, covered])

  return (
    <div ref={lift} className="jc-lift" {...(covered && { inert: '' })} data-slide={shown.slide ?? undefined}>
      <div className="jc-card">
        {!printed && <Live flow={flow} shown={shown} job={job} promise={promise} />}
        {over && (
          <div className={`jc-face jc-paper ${wasOver ? '' : 'jc-print'}`} onAnimationEnd={(e) => { if (e.target === e.currentTarget) setPrinted(true) }}>
            {job!.status === 'COMPLETED' ? (
              <Receipt job={job!} roll={wasOver ? unseen : true}
                head={<Head title="Receipt" tag={job!.fast_forward && 'Demo'} note={job!.completed_at && <><Check aria-hidden className="size-3.5" />Done {when(job!.completed_at)}</>} />}>
                <div className="jc-actions">
                  <Again flow={flow} command={job!.command} />
                  {onAllReceipts && <button type="button" className="chip" onClick={onAllReceipts}>All receipts</button>}
                </div>
              </Receipt>
            ) : <Failed flow={flow} job={job!} />}
          </div>
        )}
      </div>
    </div>
  )
}

/** The line over the command. It is as high in every state, so the command stays where it is when the state changes. */
function Head({ title, tag, note }: { title: ReactNode; tag?: ReactNode; note: ReactNode }) {
  return (
    <header data-part="detail" className="flex items-center gap-2">
      <h2 className="flex items-center gap-1.5 font-semibold">{title}</h2>
      {tag && <span className="jc-tag">{tag}</span>}
      <p className="jc-soft num ml-auto flex items-center gap-1 text-label whitespace-nowrap">{note}</p>
    </header>
  )
}

/** What the receipt will compare, in the receipt's order: the grid when the job was added against the hour it was given. */
function Grid({ now, then, added, start, cut, demo }: { now: number; then: number; added: number; start: string | Date; cut: number; demo: boolean }) {
  const most = Math.max(now, then, 1)
  const row = (label: string, g: number, clean?: boolean) => (
    <div>
      <dt>{label}</dt><dd>{whole(g)} <small>g/kWh</small></dd>
      <i aria-hidden data-clean={clean || undefined} style={{ width: `${(g / most) * 100}%` }} />
    </div>
  )
  return (
    <dl data-part="detail" className="jc-grid num">
      {row(`Grid at ${time(new Date(added))}`, now)}
      {row(`Grid at ${time(start)}`, then, true)}
      <div className="jc-cut"><dt>{demo ? 'Projected cut' : 'Expected cut'}</dt><dd>{whole(cut)}%</dd></div>
    </dl>
  )
}

function Live({ flow, shown, job, promise }: { flow: JobFlow; shown: Shown; job: Job | undefined; promise: Plan }) {
  const status = job ? statusOf(job) : shown.fastForward ? 'RUNNING' : 'QUEUED'
  // A finished job shows through here only while its receipt comes down over it: keep what was there.
  const last = useRef<'QUEUED' | 'RUNNING'>('RUNNING')
  if (status === 'QUEUED' || status === 'RUNNING') last.current = status
  const waiting = last.current === 'QUEUED'
  const start = job?.scheduled_start_iso ?? promise.start
  const now = job?.baseline_gco2_kwh ?? promise.now, then = job?.scheduled_gco2_kwh ?? promise.then
  const since = job ? flow.runningSince(job) : shown.pressedAt
  const added = job ? Date.parse(job.created_at) : shown.pressedAt
  const cut = now > 0 ? Math.max(0, (1 - then / now) * 100) : 0
  return (
    <div className="jc-face jc-live on-base">
      <Head title="Job" tag={shown.fastForward && 'Demo'} note={waiting ? `Added ${when(new Date(added))}` : `Started ${when(new Date(since))}`} />
      <p data-part="command" className="job-command" title={shown.command}>{shown.command}</p>
      <div data-part="detail" className="jc-body">
        <Swap id={String(waiting)} className="block">
          <p className="jc-headline num">{waiting ? `Starts at ${when(start)}` : <>Running for <Elapsed since={since} stopped={isOver(job)} /></>}</p>
          {waiting
            ? <Wait start={new Date(start).getTime()} from={added} to={job && finishBy(job).getTime()} />
            : <>
                <p className="jc-soft mt-1">{shown.fastForward && `Demo: it runs now instead of at ${when(start)}. `}Its output appears when it ends.</p>
                <i aria-hidden className="jc-light" data-off={isOver(job) || undefined} />
              </>}
        </Swap>
      </div>
      <Grid now={now} then={then} added={added} start={start} cut={cut} demo={shown.fastForward} />
    </div>
  )
}

/** The time left, and the job's own stretch of the day: from when it was added to its deadline, with the clean hour in yellow. */
function Wait({ start, from, to }: { start: number; from: number; to: number | undefined }) {
  const now = useMinute(start)
  const x = (t: number) => `${(Math.min(1, Math.max(0, (t - from) / (to! - from))) * 100).toFixed(2)}%`
  const left = countdown(start - now)
  return (
    <>
      <p className="jc-soft num mt-1">{left}</p>
      <div className="jc-track" data-known={to ? '' : undefined} aria-hidden style={to ? { '--now': x(now), '--from': x(start), '--to': x(start + 3_600_000), '--hour': `${360_000_000 / (to - from)}%` } as CSSProperties : undefined}>
        <i />
      </div>
      <p className="jc-soft num flex justify-between text-label"><span>{time(new Date(from))}</span><span className="jc-until" data-known={to ? '' : undefined}>{to && `Finish by ${when(new Date(to))}`}</span></p>
    </>
  )
}

function Failed({ flow, job }: { flow: JobFlow; job: Job }) {
  return (
    <>
      <Head title={<span className="flex items-center gap-1.5 text-danger"><X aria-hidden className="size-4" />Failed</span>} tag={job.fast_forward && 'Demo'} note={job.completed_at && `Stopped ${when(job.completed_at)}`} />
      <p className="job-command" title={job.command}>{job.command}</p>
      <pre ref={toEnd} tabIndex={0} aria-label="Output" className="jc-output">{job.stdout_tail.trim() || 'The command printed nothing.'}</pre>
      <div className="jc-actions"><Again flow={flow} command={job.command} /></div>
    </>
  )
}
