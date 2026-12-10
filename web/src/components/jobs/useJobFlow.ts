import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Job } from '../../types'
import { PRESETS, inOrder, isOver } from './status'
import { BACK_MS, TRIP_MS, TURN_MS } from './travel'

/** What the job tile shows. */
export interface Shown {
  /** Kept when a card from the form gets its job's id, so it is one element from the form to the receipt. */
  key: string
  id: string | null
  command: string
  fastForward: boolean
  /** When the button was pressed, for a card that came from the form. */
  pressedAt: number
  /** On its way until it has landed and has an id. `back` when the API refused it. */
  trip: 'out' | 'back' | null
  /** A row was pressed, so it slides in from the list. Says what was there: a blue card or paper. */
  slide: 'live' | 'paper' | null
}

export interface JobFlow {
  draft: string
  setDraft(text: string): void
  fastForward: boolean
  setFastForward(on: boolean): void
  /** From the press until the card has landed and the job has an id. A demo's own run doesn't hold the form. */
  busy: boolean
  error: string
  /** Reads `draft` and `fastForward`. The card leaves the form on the press, before the API answers. */
  submit(): Promise<void>
  selected: Job | null
  select(id: string | null, slide?: boolean): void
  /** A card on its way that has no job id yet. */
  flight: { command: string } | null
  /** True once, for the receipt that rolls in. Call it in an effect. */
  justFinished(id: string): boolean
  /** It finished while another job was in the card. */
  unseen(id: string): boolean
  /** When a running job started, as far as this page can know. The API doesn't say. */
  runningSince(job: Job): number
  card: Shown | null
  /** The card that one on its way is about to cover, and the one that is left if it is refused. */
  under: Shown | null
  /** The card on its way has landed, or is back in the field. */
  arrived(): void
  /** The command has left the field. */
  away: boolean
  /** Fills the form with a command and puts the caret there. */
  reuse(command: string): void
  field: RefObject<HTMLElement>
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const picked = (job: Job, slide: Shown['slide'] = null): Shown =>
  ({ key: job.id, id: job.id, command: job.command, fastForward: Boolean(job.fast_forward), pressedAt: 0, trip: null, slide })

interface Stage { card: Shown | null; under: Shown | null }
const NOTHING: Stage = { card: null, under: null }

interface Trip {
  key: string
  command: string
  fastForward: boolean
  at: number
  /** Jobs that existed at the press. Null if the list hadn't loaded, and then only the API's answer can name the job. */
  known: Set<string> | null
  id: string | null
  onNamed: () => void
}

let trips = 0

export function useJobFlow({ jobs, createJob, fresh }: {
  jobs: Job[] | null
  createJob(command: string, fastForward: boolean): Promise<Job>
  fresh: Set<string>
}): JobFlow {
  const [draft, setText] = useState(PRESETS[0]!.command)
  const [fastForward, setFastForward] = useState(true)
  const [busy, setBusy] = useState(false)
  const [away, setAway] = useState(false)
  const [error, setError] = useState('')
  const [flight, setFlight] = useState<{ command: string } | null>(null)
  const [stage, setStage] = useState(NOTHING)
  const [loaded, setLoaded] = useState(jobs !== null)
  const field = useRef<HTMLElement>(null)
  const trip = useRef<Trip | null>(null)
  const onArrive = useRef(() => {})
  const typed = useRef(draft)
  typed.current = draft
  /** The animation says when it ends, so a slow computer never cuts it short. With no card drawn, time does. */
  const arrival = (ms: number) => Promise.race([new Promise<void>((resolve) => { onArrive.current = resolve }), wait(3 * ms)])

  // Another connection: its jobs are not these jobs.
  if (loaded !== (jobs !== null)) {
    setLoaded(jobs !== null)
    if (!jobs) {
      setStage(NOTHING)
      setFlight(null)
      setBusy(false)
      setAway(false)
    }
  }
  // Nothing picked yet: the first row.
  else if (jobs?.length && !stage.card && !flight) setStage({ card: picked(inOrder(jobs)[0]!), under: null })

  const started = useRef({ at: new Map<string, number>(), waiting: new Set<string>() })
  useMemo(() => {
    const { at, waiting } = started.current
    for (const job of jobs ?? []) {
      if (job.status === 'QUEUED') waiting.add(job.id)
      else if (job.status === 'RUNNING' && waiting.has(job.id) && !at.has(job.id)) at.set(job.id, Date.now())
    }
  }, [jobs])
  const runningSince = (job: Job) =>
    started.current.at.get(job.id) ?? Math.max(Date.parse(job.created_at), job.fast_forward ? 0 : Date.parse(job.scheduled_start_iso))

  const name = useCallback((id: string) => {
    const sent = trip.current
    if (!sent || sent.id) return
    sent.id = id
    if (sent.fastForward) started.current.at.set(id, sent.at)
    setFlight(null)
    setStage((s) => (s.card?.key === sent.key ? { ...s, card: { ...s.card, id } } : s))
    sent.onNamed()
  }, [])

  // The list usually has the job long before a demo's POST answers. In a layout effect, so no frame shows it unclaimed.
  useLayoutEffect(() => {
    const sent = trip.current
    if (!jobs) trip.current = null
    else if (sent?.known && !sent.id) {
      const job = jobs.find((j) => j.command === sent.command && !sent.known!.has(j.id))
      if (job) name(job.id)
    }
  }, [jobs, name])

  const setDraft = useCallback((text: string) => { setText(text); setError(''); setAway(false) }, [])

  async function submit() {
    if (trip.current) return // a ref, because a double press arrives before `busy` is drawn
    const command = draft.trim()
    const focus = () => field.current?.querySelector('textarea')?.focus()
    if (!command) {
      setError('Enter a command to run.')
      return focus()
    }
    const key = `trip-${++trips}`, at = Date.now()
    const mine = (s: Stage) => s.card?.key === key
    const sent: Trip = { key, command, fastForward, at, known: jobs && new Set(jobs.map((j) => j.id)), id: null, onNamed: () => {} }
    const named = new Promise<void>((resolve) => { sent.onNamed = resolve })
    const landed = arrival(TRIP_MS)
    trip.current = sent
    setError('')
    setBusy(true)
    setAway(true)
    setFlight({ command })
    setStage(({ card }) => ({ card: { key, id: null, command, fastForward, pressedAt: at, trip: 'out', slide: null }, under: card }))
    let refused = ''
    // The field is free again as soon as the card has landed, even if the API is slow to name the job.
    void landed.then(() => { if (trip.current === sent && !refused) setAway(false) })
    try {
      await Promise.race([named, createJob(command, fastForward).then((job) => { if (trip.current === sent) name(job.id) })])
      await Promise.all([landed, wait(TRIP_MS - (Date.now() - at))]) // the wait also keeps a double press from making two jobs
    } catch (e) {
      refused = e instanceof Error ? e.message : 'The job could not be scheduled.'
      await wait(TURN_MS - (Date.now() - at))
    }
    if (trip.current !== sent) return // the connection changed on the way
    if (refused) {
      const returned = arrival(BACK_MS)
      setAway(typed.current.trim() === command) // the card brings the text back, unless something else has been typed
      setStage((s) => (mine(s) ? { ...s, card: { ...s.card!, trip: 'back' } } : s))
      await returned
      if (trip.current !== sent) return
      setFlight(null)
      setStage((s) => (mine(s) ? { card: s.under, under: null } : s))
      setError(refused)
      focus()
    } else setStage((s) => (mine(s) ? { card: { ...s.card!, trip: null }, under: null } : s))
    setAway(false)
    trip.current = null
    setBusy(false)
  }

  const selected = jobs?.find((j) => j.id === stage.card?.id) ?? null
  return {
    draft, setDraft, fastForward, setFastForward, busy, error, submit, flight, away, field, runningSince,
    card: stage.card, under: stage.under,
    selected,
    select(id, slide = false) {
      if (id && id === stage.card?.id) return
      const job = jobs?.find((j) => j.id === id), before = isOver(selected) || !stage.card ? 'paper' : 'live'
      setStage({ card: job ? picked(job, slide ? before : null) : null, under: null })
    },
    arrived: useCallback(() => onArrive.current(), []),
    justFinished: useCallback((id: string) => fresh.delete(id), [fresh]),
    unseen: (id) => fresh.has(id) && id !== stage.card?.id,
    reuse(command) {
      setDraft(command)
      // After the render, so the caret lands behind the new text. Closing the full list takes a few frames more.
      const focus = (tries: number) => requestAnimationFrame(() => {
        const input = field.current?.querySelector('textarea')
        input?.focus()
        if (input && document.activeElement === input) input.setSelectionRange(command.length, command.length)
        else if (tries) focus(tries - 1)
      })
      focus(30)
    },
  }
}
