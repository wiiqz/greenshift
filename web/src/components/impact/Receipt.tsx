import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { energyMethod, grams, percent, time, wattHours, when } from '../../format'
import type { Job } from '../../types'
import { Co2e, Roll, still } from '../ui'
import './impact.css'

const FIGURES_AFTER_MS = 320
const PER_GRAM: Record<string, number> = { mg: 1000, g: 1, kg: 1e-3, t: 1e-6 }

/** Writes both lines in the unit and decimals of the saving under them, so the sum can be checked by eye. */
function column({ baseline_gco2_total: baseline, saved_gco2_total: saved }: Job) {
  const [value, unit] = grams(saved > baseline / 100 ? saved : baseline)
  const digits = value.split('.')[1]?.length ?? 0
  return (g: number) =>
    `${(g * PER_GRAM[unit]!).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`
}

function note(job: Job) {
  if (job.data_source === 'sample') return 'Sample job: nothing ran.'
  if (job.scheduled_gco2_kwh >= job.baseline_gco2_kwh) return 'Right away was already the cleanest hour.'
  if (job.fast_forward) return 'Demo run: this is what waiting would have saved.'
  return 'It ran in that hour, so the saving was achieved.'
}

interface Print {
  job: Job
  roll?: boolean
  /** The line over the command. The job card has its own, so its command stays where it is when the receipt arrives. */
  head?: ReactNode
  /** What can be done with it, under the total. */
  children?: ReactNode
}

/**
 * The print for one finished job, the same in the job card and on Impact. On Impact it brings its own paper and torn edge,
 * in the card it lies on the card. It fills the box it is given, with the total held at the foot.
 * `roll` true, on mount or later, prints it once: the bars grow from 200 ms and the figures roll from 320 ms. It doesn't
 * matter if `roll` goes back to false meanwhile.
 */
export const Receipt = (print: Print) => <Paper key={print.job.id} {...print} />

function Paper({ job, roll = false, head, children }: Print) {
  const [stage, setStage] = useState<'done' | 'bars' | 'figures'>('done')
  useLayoutEffect(() => { if (roll && !still()) setStage('bars') }, [roll])
  useEffect(() => {
    if (stage !== 'bars') return
    const timer = setTimeout(() => setStage('figures'), FIGURES_AFTER_MS)
    return () => clearTimeout(timer)
  }, [stage])

  const sample = job.data_source === 'sample'
  const most = Math.max(job.baseline_gco2_total, job.actual_gco2_total)
  const share = (g: number) => `${most ? (g / most) * 100 : 100}%`
  const inColumn = column(job)
  const figure = (text: string) => <Roll play={stage === 'figures'} value={text} />
  return (
    <article className="receipt num" data-stage={stage} aria-label={`Receipt for ${job.command}`}>
      {head ?? (
        <p className="receipt-when">
          <span>{job.completed_at && `Done ${when(job.completed_at)}`}</span>
          <span>{sample ? 'Sample' : job.fast_forward && 'Demo'}</span>
        </p>
      )}
      <p className="job-command" title={job.command}>{job.command}</p>
      <div className="receipt-lines">
        <Line label={job.fast_forward ? 'Started now' : 'Started right away'} value={<>{figure(inColumn(job.baseline_gco2_total))} <Co2e /></>}>
          <span className="receipt-bar" style={{ width: share(job.baseline_gco2_total) }} />
        </Line>
        <Line label={`In the ${time(job.scheduled_start_iso)} clean hour`} value={<>{figure(inColumn(job.actual_gco2_total))} <Co2e /></>}>
          <span className="receipt-bar receipt-hour" style={{ width: share(job.actual_gco2_total) }}><i /><i /><i /><i /></span>
        </Line>
        <Line label={`Energy, ${energyMethod(job)}`} value={figure(wattHours(job.actual_wh))} />
      </div>
      <footer>
        <div className="receipt-total">
          <p>{job.fast_forward ? 'Projected saving' : 'Saving'}<span>{figure(percent(job.percent_reduction))} less <Co2e /></span></p>
          <p>{figure(grams(job.saved_gco2_total).join(' '))}</p>
        </div>
        <p className="receipt-note">{note(job)}</p>
      </footer>
      {children}
    </article>
  )
}

/** The same print before there is anything to print. */
export const BlankReceipt = ({ children }: { children: ReactNode }) => (
  <div className="receipt receipt-blank">
    {children}
    <div className="receipt-lines">
      <Line label="Started right away" value="–"><span className="receipt-bar" /></Line>
      <Line label="In the clean hour" value="–"><span className="receipt-bar" /></Line>
      <Line label="Energy" value="–" />
    </div>
    <footer><div className="receipt-total"><p>Saving</p><p>–</p></div></footer>
  </div>
)

function Line({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return <div><p className="receipt-line"><span>{label}</span><span>{value}</span></p>{children}</div>
}
