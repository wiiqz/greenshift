import { LoaderCircle } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { when } from '../../format'
import type { Plan } from '../../window'
import { GhostText } from '../GhostText'
import { LiqToggle } from '../LiqToggle'
import { PRESETS } from './status'
import './jobs.css'
import type { JobFlow } from './useJobFlow'

export function NewJob({ flow, plan, recent, sample, className = '' }: {
  flow: JobFlow
  plan: Plan
  /** Commands already in the list, newest first. */
  recent: string[]
  sample: boolean
  className?: string
}) {
  const { draft, setDraft, fastForward, busy, error } = flow
  const commands = useMemo(() => [...new Set([...recent, ...PRESETS.map((p) => p.command)])], [recent])
  const now = plan.from === 0
  const label = fastForward ? 'Run the demo now' : now ? 'Start it now' : `Schedule for ${when(plan.start)}`

  function keys(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
    e.preventDefault()
    void flow.submit()
  }

  return (
    <form data-tile="new" noValidate aria-labelledby="new-job" className={`tile nj ${className}`} onKeyDown={keys}
      onSubmit={(e) => { e.preventDefault(); void flow.submit() }}>
      <h2 id="new-job" className="flex items-center justify-between font-semibold">New job <kbd aria-hidden className="nj-key">N</kbd></h2>
      <label htmlFor="command" className="sr-only">Command</label>
      <GhostText id="command" box={flow.field} away={flow.away} value={draft} from={commands} invalid={Boolean(error)} describedBy="command-help" onChange={setDraft} />
      <p id="command-help" role={error ? 'alert' : undefined} className={`mt-1.5 text-label ${error ? 'font-medium text-danger' : 'text-mute'}`}>
        {error || (sample ? 'Sample mode: nothing will actually run.' : 'Runs in the shell on the computer hosting the API.')}
      </p>
      <div className="nj-presets">
        {PRESETS.map((p) => (
          <button key={p.name} type="button" className="chip" aria-pressed={draft === p.command} onClick={() => setDraft(p.command)}>{p.name}</button>
        ))}
      </div>
      <div className="nj-demo">
        <LiqToggle on={fastForward} onChange={flow.setFastForward} label="Skip the wait (demo)">
          {fastForward ? 'Runs now. Its saving is projected.' : now ? 'No cleaner hour before the deadline.' : `Waits and runs at ${when(plan.start)}.`}
        </LiqToggle>
      </div>
      {/* Not `disabled` while busy: that would drop the focus. A second press does nothing. */}
      <button type="submit" className="btn-primary nj-go num" aria-disabled={busy} data-busy={busy || undefined}>
        <Words text={label} />
        <LoaderCircle aria-hidden className="nj-busy size-4" />
      </button>
    </form>
  )
}

/** A label where only the words that changed come in. They don't move while the deadline is being dragged. */
function Words({ text }: { text: string }) {
  const [seen, setSeen] = useState({ text, changes: [] as number[] })
  if (seen.text !== text) {
    const before = seen.text.split(' '), quiet = document.activeElement?.matches('[type="range"]')
    setSeen({ text, changes: text.split(' ').map((word, i) => (seen.changes[i] ?? 0) + (quiet || before[i] === word ? 0 : 1)) })
  }
  return (
    <span>
      {text.split(' ').map((word, i) => {
        const changes = seen.changes[i] ?? 0
        return <span key={`${i}-${changes}`} className={changes ? 'nj-word nj-word-in' : 'nj-word'}>{i > 0 && ' '}{word}</span>
      })}
    </span>
  )
}
