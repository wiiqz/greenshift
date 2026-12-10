import { ArrowLeft, Maximize2, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { energyMethod, grams, percent, wattHours, when, whole } from '../../format'
import type { ForecastSlot, Job } from '../../types'
import { chooseWindow } from '../../window'
import { Co2e, Roll, Swap, still } from '../ui'
import { Again, Elapsed, STATUS, finishBy, inOrder, isOver, statusOf, toEnd } from './status'
import './jobs.css'
import type { JobFlow } from './useJobFlow'

/** The small list shows as many rows as its tile has room for. Where the tiles stack, the tile is as high as its rows. */
const ROWS = 4
const ROW_PX = 40
const WAITS = [4, 8, 12, 24]
const QUARTER = 15 * 60_000

type Peek = (range: { from: number; to: number } | null) => void

export function JobsTile({ flow, jobs, error, slots, deadlineHours, onDeadline, onPeek, expanded, onExpand, className = '' }: {
  flow: JobFlow
  jobs: Job[] | null
  error: string
  slots: ForecastSlot[]
  deadlineHours: number
  onDeadline: (hours: number) => void
  /** Outlines these slots on the strip. */
  onPeek: Peek
  expanded: boolean
  onExpand: (open: boolean) => void
  className?: string
}) {
  const tile = useRef<HTMLElement>(null)
  const open = useGrow(tile, expanded)
  const ordered = inOrder(jobs ?? [])
  const count = (status: Job['status']) => ordered.filter((j) => statusOf(j) === status).length
  const counts = ([['RUNNING', 'running'], ['QUEUED', 'waiting'], ['COMPLETED', 'done'], ['FAILED', 'failed']] as const)
    .filter(([status]) => count(status)).map(([status, word]) => `${count(status)} ${word}`).join(', ')

  return (
    <section ref={tile} data-tile="jobs" data-expanded={open || undefined} aria-labelledby="jobs" className={`tile jt ${className}`}
      onKeyDown={(e) => { if (e.key === 'Escape' && expanded && !e.defaultPrevented) { e.preventDefault(); onExpand(false) } }}>
      <header className="jt-head">
        {open && <button type="button" data-close className="jt-corner jt-back" onClick={() => onExpand(false)}><ArrowLeft aria-hidden className="size-4" />Back</button>}
        <h2 id="jobs" className="font-semibold">Jobs</h2>
        <p className="num truncate text-label text-mute">{counts}</p>
        {open
          ? <button type="button" data-close className="jt-corner jt-close" onClick={() => onExpand(false)}>Close<X aria-hidden className="size-4" /></button>
          : ordered.length > 0 && <button type="button" data-open className="jt-corner" onClick={() => onExpand(true)}>All jobs<Maximize2 aria-hidden className="size-3.5" /></button>}
      </header>
      <div className="jt-inside">
        {error && <p role="alert" className="px-4 pb-3 text-danger">Jobs could not be loaded. {error} Trying again every few seconds.</p>}
        {jobs && (ordered.length === 0
          ? slots.length > 0 && <Waits slots={slots} deadlineHours={deadlineHours} onDeadline={onDeadline} onPeek={onPeek} />
          : open
            ? <Table flow={flow} jobs={ordered} onClose={() => onExpand(false)} />
            : <Rows flow={flow} jobs={ordered} slots={slots} onPeek={onPeek} />)}
      </div>
    </section>
  )
}

/** Where the title and the first row stand in the small tile, from its corner. */
const SMALL = { title: 16, row: 42 }

/**
 * Grows the tile over the whole grid and back. The open panel has its final size from the first frame and a clip-path
 * uncovers it, while its title and rows start where they stood in the small tile. So no text stretches and none is lost.
 * Returns whether the open panel is drawn, which outlasts `expanded` by the way back.
 */
function useGrow(tile: RefObject<HTMLElement>, expanded: boolean) {
  const [drawn, setDrawn] = useState(expanded)
  const goal = useRef(expanded)
  const moves = useRef<Animation[]>([])
  if (expanded && !drawn) setDrawn(true)

  useLayoutEffect(() => {
    if (goal.current === expanded) return
    goal.current = expanded
    const el = tile.current!
    const focus = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)].find((b) => b.offsetParent)?.focus({ preventScroll: true })
    const shut = () => {
      flushSync(() => setDrawn(false))
      if (!document.activeElement?.matches('textarea')) focus('[data-open]')
    }
    if (expanded) focus('[data-close]')
    // Turned round on the way: back from where it is.
    if (moves.current.length) {
      for (const move of moves.current) move.reverse()
      return
    }
    const full = el.getBoundingClientRect()
    el.removeAttribute('data-expanded')
    const small = el.getBoundingClientRect()
    el.setAttribute('data-expanded', 'true')
    // Where the tiles are one or two columns, the list is a page of its own and just appears.
    if (still() || full.width === small.width) {
      if (!expanded) queueMicrotask(shut)
      return
    }
    const [head, inside] = el.children as unknown as [HTMLElement, HTMLElement]
    const columns = inside.querySelector('thead'), row = inside.querySelector('tbody tr') ?? inside
    const x = small.left - full.left, y = small.top - full.top
    const dx = x + SMALL.title - (head.querySelector('h2')!.getBoundingClientRect().left - full.left)
    const play = (target: Element, from: Keyframe, to: Keyframe) =>
      target.animate(expanded ? [from, to] : [to, from], { duration: expanded ? 320 : 220, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'both' })
    moves.current = [
      play(el, { clipPath: `inset(${y}px ${full.right - small.right}px ${full.bottom - small.bottom}px ${x}px round 14px)` }, { clipPath: 'inset(0px 0px 0px 0px round 14px)' }),
      play(head, { translate: `${dx}px ${y - 4}px` }, { translate: '0px 0px' }),
      play(inside, { translate: `${dx}px ${y + SMALL.row - (row.getBoundingClientRect().top - full.top)}px` }, { translate: '0px 0px' }),
      ...(columns ? [play(columns, { opacity: 0 }, { opacity: 1 })] : []),
    ]
    moves.current[0]!.onfinish = () => {
      if (!goal.current) shut()
      for (const move of moves.current) move.cancel()
      moves.current = []
    }
  }, [expanded])
  return drawn
}

function Status({ job }: { job: Job }) {
  const status = statusOf(job), { icon: Icon, label, tone } = STATUS[status]
  return <Swap id={status} className={`flex items-center gap-1.5 font-medium ${tone}`}><Icon aria-hidden className="size-4 shrink-0" /><span className="max-[30rem]:sr-only">{label}</span></Swap>
}

const avoided = (job: Job) => (job.status === 'COMPLETED' ? grams(job.saved_gco2_total).join(' ') : '–')

/** True for a click that came from Enter or Space. Those change the card with no movement. */
const byKey = (e: MouseEvent) => e.detail === 0

/** A mouse or the keyboard is on it. A finger only presses. */
const pointed = (on: () => void, off: () => void) => ({
  onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse') on() },
  onPointerLeave: off,
  onFocus: (e: FocusEvent) => { if (e.currentTarget.matches(':focus-visible')) on() },
  onBlur: off,
})

/** Where a waiting job's hour lies on the strip. */
function hourOf(job: Job, slots: ForecastSlot[]) {
  const from = slots[0] ? Math.round((Date.parse(job.scheduled_start_iso) - Date.parse(slots[0].timestamp)) / QUARTER) : -1
  return statusOf(job) === 'QUEUED' && from >= 0 && from + 4 <= slots.length ? { from, to: from + 4 } : null
}

function useRoom(list: RefObject<HTMLElement>) {
  const [rows, setRows] = useState(ROWS)
  useLayoutEffect(() => {
    const el = list.current!
    const count = () => setRows(getComputedStyle(el).flexGrow === '0' ? ROWS : Math.max(1, Math.floor(el.clientHeight / ROW_PX)))
    count()
    const resized = new ResizeObserver(count)
    resized.observe(el)
    return () => resized.disconnect()
  }, [list])
  return rows
}

function Rows({ flow, jobs: all, slots, onPeek }: { flow: JobFlow; jobs: Job[]; slots: ForecastSlot[]; onPeek: Peek }) {
  const list = useRef<HTMLUListElement>(null)
  const room = useRoom(list)
  const jobs = all.slice(0, room)
  const joined = useJoined(all)
  useEffect(() => () => onPeek(null), [])
  function arrows(e: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]
    const at = rows.indexOf(document.activeElement as HTMLElement) + step
    if (!rows[at]) return
    rows[at].focus()
    flow.select(jobs[at]!.id)
  }
  return (
    <ul ref={list} className="jt-rows jt-list num" style={{ '--rows': room } as CSSProperties} onKeyDown={arrows}>
      {jobs.map((job) => (
        <li key={job.id}>
          <button type="button" aria-current={flow.card?.id === job.id || undefined} data-new={joined(job.id) || undefined} className="jt-row"
            onClick={(e) => flow.select(job.id, !byKey(e))}
            {...pointed(() => onPeek(hourOf(job, slots)), () => onPeek(null))}>
            <Status job={job} />
            <span className="truncate font-mono text-label" title={job.command}>{job.command}</span>
            <span className="whitespace-nowrap">{statusOf(job) === 'RUNNING' ? <Elapsed since={flow.runningSince(job)} /> : when(job.completed_at ?? job.scheduled_start_iso)}</span>
            <span className="text-right font-semibold whitespace-nowrap">
              {flow.unseen(job.id) && <i className="jt-unseen"><span className="sr-only">New receipt</span></i>}
              <Roll value={avoided(job)} />
            </span>
          </button>
        </li>
      ))}
      {/* Under a short list the lines of the ledger run on. */}
      {Array.from({ length: Math.max(0, room - jobs.length) }, (_, i) => <li key={i} aria-hidden className="jt-none" />)}
    </ul>
  )
}

/** Tells which rows joined after the list was first drawn. */
function useJoined(jobs: Job[]) {
  const first = useRef<Set<string> | null>(null)
  first.current ??= new Set(jobs.map((j) => j.id))
  return (id: string) => !first.current!.has(id)
}

/** No jobs yet: what waiting 4, 8, 12 or 24 hours would cut today. Pressing one sets the deadline. */
function Waits({ slots, deadlineHours, onDeadline, onPeek }: { slots: ForecastSlot[]; deadlineHours: number; onDeadline: (hours: number) => void; onPeek: Peek }) {
  const plans = WAITS.map((hours) => ({ hours, plan: chooseWindow(slots, hours) }))
  const scale = Math.max(30, ...plans.map(({ plan }) => plan.percent))
  useEffect(() => () => onPeek(null), [])
  return (
    <>
      <p className="jt-hint">Nothing scheduled yet. Here is what waiting would cut today.</p>
      <ul className="jt-rows jt-waits num">
        {plans.map(({ hours, plan }) => (
          <li key={hours}>
            <button type="button" className="jt-wait" aria-pressed={deadlineHours === hours} onClick={() => onDeadline(hours)}
              {...pointed(() => onPeek(plan), () => onPeek(null))}>
              <span className="whitespace-nowrap">{hours} hours</span>
              <span className="whitespace-nowrap text-mute">{plan.from ? when(plan.start) : 'Now'}</span>
              <i aria-hidden style={{ width: `${(plan.percent / scale) * 100}%` }} />
              <span className="text-right font-semibold">{whole(plan.percent)}%</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

function Table({ flow, jobs, onClose }: { flow: JobFlow; jobs: Job[]; onClose: () => void }) {
  const open = flow.selected
  const cell = 'whitespace-nowrap px-3 first:pl-5 last:pr-5 max-md:first:pl-4 max-md:last:pr-4'
  return (
    <div className="jt-all">
      <div role="region" aria-labelledby="jobs" tabIndex={0} className="jt-scroll">
        <table className="num w-full">
          <thead className="text-left text-label text-mute">
            <tr className="[&>th]:font-medium">
              <th scope="col" className={cell}>Status</th>
              <th scope="col" className={cell}>Command</th>
              <th scope="col" className={`${cell} max-md:hidden`}>Clean hour</th>
              <th scope="col" className={`${cell} text-right max-md:hidden`}>Energy</th>
              <th scope="col" className={`${cell} text-right`}><Co2e /> avoided</th>
              <th scope="col" className={`${cell} text-right max-md:hidden`}>Cut</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => {
              const done = job.status === 'COMPLETED', on = job.id === open?.id
              return (
                <Fragment key={job.id}>
                  <tr data-on={on || undefined}>
                    <td className={cell}><Status job={job} /></td>
                    <td className={`${cell} w-full max-w-0`}>
                      <button type="button" aria-pressed={on} className="jt-pick" title={job.command} onClick={() => flow.select(job.id)}>{job.command}</button>
                    </td>
                    <td className={`${cell} max-md:hidden`}>{when(job.scheduled_start_iso)}</td>
                    <td className={`${cell} text-right max-md:hidden`}>{done ? <>{wattHours(job.actual_wh)} <span className="text-label text-mute">{energyMethod(job)}</span></> : '–'}</td>
                    <td className={`${cell} text-right font-semibold`}>{avoided(job)}</td>
                    <td className={`${cell} text-right max-md:hidden`}>{done ? percent(job.percent_reduction) : '–'}</td>
                  </tr>
                  {on && <tr className="jt-inline"><td colSpan={6} className="max-w-0 p-4"><Details flow={flow} job={job} onClose={onClose} /></td></tr>}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      {open && <aside aria-label="Selected job" className="jt-aside"><Details flow={flow} job={open} onClose={onClose} /></aside>}
    </div>
  )
}

function Details({ flow, job, onClose }: { flow: JobFlow; job: Job; onClose: () => void }) {
  const facts = [
    ['Added', when(job.created_at)],
    ['Clean hour', when(job.scheduled_start_iso)],
    [isOver(job) ? 'Had to finish by' : 'Finish by', when(finishBy(job))],
    ...(job.completed_at ? [[job.status === 'FAILED' ? 'Stopped' : 'Finished', when(job.completed_at)]] : []),
    ...(job.actual_wh ? [['Energy', `${wattHours(job.actual_wh)}, ${energyMethod(job)}`]] : []),
    ...(job.status === 'COMPLETED' ? [['Saving', job.data_source === 'sample' ? 'Sample, nothing ran' : job.fast_forward ? 'Projected, it was a demo run' : 'Achieved']] : []),
  ]
  return (
    <div className="jt-details">
      <p className="font-mono text-label wrap-anywhere">{job.command}</p>
      <dl className="num grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {facts.map(([k, v]) => <Fragment key={k}><dt className="text-mute">{k}</dt><dd>{v}</dd></Fragment>)}
      </dl>
      {isOver(job)
        ? <pre key={job.id} ref={toEnd} tabIndex={0} aria-label="Output" className="jc-output">{job.stdout_tail.trim() || 'The command printed nothing.'}</pre>
        : <p className="text-mute">Its output appears here when it ends.</p>}
      {isOver(job) && <div><Again flow={flow} command={job.command} onUse={onClose} /></div>}
    </div>
  )
}
