import { Check, CircleDot, Clock, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Job } from '../../types'
import type { JobFlow } from './useJobFlow'

export const PRESETS = [
  { name: 'Model training', command: 'python examples/sample_workload.py' },
  { name: '4K video encode', command: 'ffmpeg -hide_banner -f lavfi -i testsrc2=size=3840x2160:rate=30:duration=4 -c:v libx265 -f null -' },
  { name: 'Test suite', command: 'python -m pytest -q' },
]

export const STATUS = {
  RUNNING: { icon: CircleDot, label: 'Running', tone: 'text-base' },
  QUEUED: { icon: Clock, label: 'Waiting', tone: 'text-mute' },
  COMPLETED: { icon: Check, label: 'Done', tone: 'text-ink' },
  FAILED: { icon: X, label: 'Failed', tone: 'text-danger' },
} as const

/** A demo is queued for a moment before it runs, but it never waits for its hour. */
export const statusOf = (job: Job) => (job.status === 'QUEUED' && job.fast_forward ? 'RUNNING' : job.status)
export const isOver = (job: Job | null | undefined) => job?.status === 'COMPLETED' || job?.status === 'FAILED'

const QUARTER = 15 * 60_000
/** The forecast counts in quarter hours from the last one, so a deadline does too. Then the card and the slider name the same time. */
export const finishBy = (job: Job) => new Date(Math.floor(Date.parse(job.deadline_iso) / QUARTER) * QUARTER)

/** Running first, then waiting by start time, then finished, newest first. */
export function inOrder(jobs: Job[]) {
  const rank = (job: Job) => ({ RUNNING: 0, QUEUED: 1, COMPLETED: 2, FAILED: 2 })[statusOf(job)]
  return [...jobs].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1
    ? a.scheduled_start_iso.localeCompare(b.scheduled_start_iso)
    : (b.completed_at ?? b.created_at).localeCompare(a.completed_at ?? a.created_at)))
}

/** The time now, read again every time the count from `origin` passes another `step`. So two of them change together. */
function useClock(step: number, origin: number, stopped = false) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (stopped) return
    let timer = 0
    const next = () => {
      setNow(Date.now())
      timer = window.setTimeout(next, step - ((((Date.now() - origin) % step) + step) % step) + 5)
    }
    next()
    return () => clearTimeout(timer)
  }, [step, origin, stopped])
  return now
}

const two = (n: number) => String(n).padStart(2, '0')

/** 0:04, or 1:02:09. */
export function Elapsed({ since, stopped }: { since: number; stopped?: boolean }) {
  const s = Math.max(0, Math.floor((useClock(1000, since, stopped) - since) / 1000))
  return <>{s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`}</>
}

/** The time now, once a minute, on the minute `target` falls on. */
export const useMinute = (target: number) => useClock(60_000, target)

export function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60_000)
  if (minutes <= 0) return 'Due now'
  const h = Math.floor(minutes / 60), m = minutes % 60
  return `In ${[h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ')}`
}

export function Again({ flow, command, onUse }: { flow: JobFlow; command: string; onUse?: () => void }) {
  return <button type="button" className="chip" onClick={() => { onUse?.(); flow.reuse(command) }}>Use this command again</button>
}

/** A long output opens at its end, where the error or the result is. */
export const toEnd = (output: HTMLElement | null) => { if (output) output.scrollTop = output.scrollHeight }
