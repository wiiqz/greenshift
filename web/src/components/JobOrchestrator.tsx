import { Check, ChevronDown, Clock, LoaderCircle, X } from 'lucide-react'
import { Fragment, useState, type FormEvent } from 'react'
import { grams, percent, time, wattHours, when, whole } from '../format'
import type { Job } from '../types'
import type { Plan } from '../window'
import { Co2e, Range } from './ui'

const PRESETS = [
  { name: 'Model training', command: 'python examples/sample_workload.py' },
  { name: '4K video encode', command: 'ffmpeg -hide_banner -f lavfi -i testsrc2=size=3840x2160:rate=30:duration=4 -c:v libx265 -f null -' },
  { name: 'Test suite', command: 'python -m pytest -q' },
]

export function JobForm({ plan, best, deadlineHours, onDeadline, onSubmit, sample }: {
  plan: Plan
  /** The cleanest hour in the whole day, for the "can it wait longer?" hint. */
  best: Plan
  deadlineHours: number
  onDeadline: (hours: number) => void
  onSubmit: (command: string, fastForward: boolean) => Promise<void>
  sample: boolean
}) {
  const [command, setCommand] = useState(PRESETS[0]!.command)
  const [fastForward, setFastForward] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const hoursForBest = Math.ceil(best.to / 4)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!command.trim()) return setError('Enter a command to run.')
    setError('')
    setBusy(true)
    try {
      await onSubmit(command.trim(), fastForward)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The job could not be scheduled.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="panel flex flex-col gap-5 p-5 max-md:p-4" aria-labelledby="new-job">
      <h2 id="new-job" className="text-title font-semibold">New job</h2>

      <div>
        <label htmlFor="command" className="font-medium">Command</label>
        <textarea
          id="command" rows={3} spellCheck={false} autoCapitalize="off" value={command}
          className="field mt-1.5 resize-y font-mono text-label" aria-invalid={Boolean(error)} aria-describedby="command-help"
          onChange={(e) => { setCommand(e.target.value); setError('') }}
        />
        <p id="command-help" className={error ? 'mt-1 font-medium text-danger' : 'mt-1 text-label text-mute'} role={error ? 'alert' : undefined}>
          {error || (sample ? 'Sample mode: nothing will actually run.' : 'Runs in the shell on the computer hosting the API.')}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.name} type="button" aria-pressed={command === p.command} onClick={() => { setCommand(p.command); setError('') }}
              className="min-h-8 rounded-control border border-rule px-2.5 text-label font-medium transition-colors hover:border-base aria-pressed:border-base aria-pressed:bg-sunken max-md:min-h-11"
            >{p.name}</button>
          ))}
        </div>
      </div>

      <div data-element="deadline-slider">
        <Range id="deadline" label="Finish within" value={deadlineHours} min={1} max={24} onChange={onDeadline}
          shown={deadlineHours === 1 ? '1 hour' : `${deadlineHours} hours`} />
        {/* Keeps its height so the form doesn't jump while dragging. */}
        <div className="num mt-1 min-h-[2.75rem] text-label text-mute">
          {best.percent - plan.percent >= 3 ? (
            <p>
              If it can wait until {when(best.end)}, the cut grows to {whole(best.percent)}%.{' '}
              <button type="button" className="relative font-semibold text-base before:absolute before:-inset-x-2 before:-inset-y-3.5 underline underline-offset-2 hover:text-ink" onClick={() => onDeadline(hoursForBest)}>
                Use {hoursForBest} hours
              </button>
            </p>
          ) : (
            <p>This already includes the cleanest hour of the next day.</p>
          )}
        </div>
      </div>

      <label className="flex items-start gap-3">
        <input type="checkbox" role="switch" checked={fastForward} onChange={(e) => setFastForward(e.target.checked)} className="peer sr-only" />
        <span aria-hidden className="mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full bg-control p-0.5 transition-colors peer-checked:bg-base peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-base peer-checked:[&>i]:translate-x-4">
          <i className="size-4 rounded-full bg-surface transition-transform" />
        </span>
        <span>
          <span className="font-medium">Skip the wait (demo)</span>
          <span className="num block text-label text-mute">
            {fastForward ? 'Runs right away. Its saving is marked as projected.' : `Waits and runs at ${when(plan.start)}.`}
          </span>
        </span>
      </label>

      <button type="submit" className="btn-primary mt-auto min-h-11" disabled={busy}>
        {busy && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
        {busy ? (fastForward ? 'Running the job' : 'Scheduling') : 'Schedule job'}
      </button>
    </form>
  )
}

const STATUS = {
  QUEUED: { icon: Clock, label: 'Waiting', tone: 'text-mute' },
  RUNNING: { icon: LoaderCircle, label: 'Running', tone: 'text-base' },
  COMPLETED: { icon: Check, label: 'Done', tone: 'text-ink' },
  FAILED: { icon: X, label: 'Failed', tone: 'text-danger' },
} as const

export function JobTable({ jobs, error }: { jobs: Job[] | null; error: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const cell = 'whitespace-nowrap px-3 py-2.5 first:pl-5 last:pr-5 max-md:first:pl-4 max-md:last:pr-2'
  return (
    <section className="panel overflow-hidden" aria-labelledby="jobs">
      <h2 id="jobs" className="px-5 pt-4 pb-2 text-title font-semibold max-md:px-4">Jobs</h2>
      {error ? (
        <p role="alert" className="px-5 pb-5 text-danger max-md:px-4">Jobs could not be loaded. {error} Trying again every few seconds.</p>
      ) : jobs === null ? (
        <div aria-busy="true" aria-label="Loading jobs" className="space-y-3 px-5 pt-2 pb-5">
          {[0, 1, 2].map((i) => <div key={i} className="h-5 rounded bg-sunken" />)}
        </div>
      ) : jobs.length === 0 ? (
        <div className="px-5 pb-6 max-md:px-4">
          <p className="max-w-[52ch] text-mute">Nothing scheduled yet. Pick a command above and schedule it. Its energy use, output and avoided <Co2e /> will show up here.</p>
        </div>
      ) : (
        <div role="region" aria-labelledby="jobs" tabIndex={0} className="relative overflow-x-auto">
          <table className="num w-full">
            <thead className="border-b border-rule text-left text-label text-mute">
              <tr>
                <th scope="col" className={`${cell} font-medium`}><span className="max-sm:sr-only">Status</span></th>
                <th scope="col" className={`${cell} font-medium`}>Command</th>
                <th scope="col" className={`${cell} font-medium max-lg:hidden`}>Clean hour</th>
                <th scope="col" className={`${cell} text-right font-medium max-lg:hidden`}>Energy</th>
                <th scope="col" className={`${cell} text-right font-medium`}><Co2e /> avoided</th>
                <th scope="col" className={`${cell} text-right font-medium max-md:hidden`}>Cut</th>
                <th scope="col" className={cell}><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const { icon: Icon, label, tone } = STATUS[job.status]
                const done = job.status === 'COMPLETED'
                const expanded = open === job.id
                return (
                  <Fragment key={job.id}>
                    <tr className="border-b border-rule transition-colors duration-75 last:border-0 hover:bg-sunken/60">
                      <td className={cell}>
                        <span className={`flex items-center gap-1.5 font-medium ${tone}`}>
                          <Icon aria-hidden className={`size-4 shrink-0 ${job.status === 'RUNNING' ? 'animate-spin' : ''}`} /><span className="max-sm:sr-only">{label}</span>
                        </span>
                      </td>
                      <td className={`${cell} w-full max-w-0 truncate font-mono text-label`} title={job.command}>{job.command}</td>
                      <td className={`${cell} whitespace-nowrap max-lg:hidden`}>{when(job.scheduled_start_iso)}</td>
                      <td className={`${cell} text-right whitespace-nowrap max-lg:hidden`}>{done ? wattHours(job.actual_wh) : '–'}</td>
                      <td className={`${cell} text-right font-semibold whitespace-nowrap`}>{done ? grams(job.saved_gco2_total).join(' ') : '–'}</td>
                      <td className={`${cell} text-right whitespace-nowrap max-md:hidden`}>{done ? percent(job.percent_reduction) : '–'}</td>
                      <td className={`${cell} text-right`}>
                        <button type="button" aria-expanded={expanded} aria-controls={`job-${job.id}`} onClick={() => setOpen(expanded ? null : job.id)}
                          className="inline-grid size-8 place-items-center rounded-control transition-colors hover:bg-rule max-md:size-11">
                          <ChevronDown aria-hidden className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                          <span className="sr-only">{expanded ? 'Hide' : 'Show'} details</span>
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr id={`job-${job.id}`} className="border-b border-rule bg-sunken/60 last:border-0">
                        <td colSpan={7} className="max-w-0 px-5 py-4 max-md:px-4">
                          <JobDetails job={job} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function JobDetails({ job }: { job: Job }) {
  const facts = [
    ['Scheduled for', when(job.scheduled_start_iso)],
    ['Had to finish by', when(job.deadline_iso)],
    ...(job.completed_at ? [['Finished', time(job.completed_at)]] : []),
    ...(job.actual_wh ? [['Energy', `${wattHours(job.actual_wh)}, ${job.energy_method ?? 'estimated'}`]] : []),
  ]
  return (
    <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[16rem_1fr]">
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1">
        {facts.map(([k, v]) => <Fragment key={k}><dt className="text-mute">{k}</dt><dd>{v}</dd></Fragment>)}
      </dl>
      <div className="min-w-0">
        <p className="font-mono text-label break-words">{job.command}</p>
        <pre tabIndex={0} aria-label="Output" className="mt-2 max-h-56 overflow-auto rounded-control border border-rule bg-surface p-3 font-mono text-label whitespace-pre-wrap">
          {job.stdout_tail.trim() || (job.status === 'QUEUED' ? 'Output appears once the job starts.' : job.status === 'RUNNING' ? 'Output appears when the job finishes.' : 'The command printed nothing.')}
        </pre>
      </div>
    </div>
  )
}
