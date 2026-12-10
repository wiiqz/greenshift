import { Check, ChevronDown, Pause, Play, RefreshCw } from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { Mode } from '../api/client'
import { whole } from '../format'
import type { ForecastResponse } from '../types'

export type View = 'schedule' | 'impact' | 'method'
export interface Place { name: string; lat: number; lon: number }

export const PLACES: Place[] = [
  { name: 'Houston', lat: 29.76, lon: -95.37 },
  { name: 'Austin', lat: 30.27, lon: -97.74 },
  { name: 'Dallas', lat: 32.78, lon: -96.8 },
]

export const VIEWS: { id: View; label: string }[] = [
  { id: 'schedule', label: 'Schedule' },
  { id: 'impact', label: 'Impact' },
  { id: 'method', label: 'Method' },
]

const SOURCES: Record<string, string> = {
  live_open_meteo: 'Open-Meteo, live',
  live_meteomatics: 'Meteomatics, live',
  cached_ercot_profile: 'Offline, using a made-up typical day',
  sample: 'Open-Meteo, recorded Dec 10, 2026',
}

/** The logo, the three views, and whatever stands at the foot. On a phone it is the top of the page. */
export function Sidebar({ view, children }: { view: View; children: ReactNode }) {
  return (
    <header className="app-nav px-4 pt-1 md:sticky md:top-0 md:flex md:h-dvh md:w-[12.5rem] md:shrink-0 md:flex-col md:overflow-y-auto md:px-3 md:py-5">
      <a href="/" data-site-mark style={{ viewTransitionName: 'site-mark' }} className="flex min-h-11 w-max items-center gap-2.5 rounded-control pr-2 text-title font-bold md:ml-2.5">
        <img src="/favicon.svg" alt="" width="26" height="26" />WattWindow
      </a>
      <nav aria-label="Main" className="tabs md:mt-3" style={{ '--tab': VIEWS.findIndex((v) => v.id === view) } as CSSProperties}>
        <i aria-hidden className="tab-marker" />
        {VIEWS.map(({ id, label }) => (
          <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined}
            className="relative flex h-11 min-w-0 items-center justify-center rounded-control px-2.5 font-medium text-mute transition-colors duration-[120ms] hover:text-ink aria-[current]:font-semibold aria-[current]:text-ink max-[18rem]:px-0 max-[18rem]:text-label md:h-9 md:justify-start md:pointer-coarse:h-11">
            {label}
          </a>
        ))}
      </nav>
      <div className="mt-auto pt-6 max-md:hidden">{children}</div>
    </header>
  )
}

/** A quiet line at the foot of the sidebar that can be pressed. */
export const FOOT = 'press flex min-h-9 w-full items-center justify-between gap-2 rounded-control px-2.5 text-label text-mute hover:bg-rule/50 hover:text-ink max-md:min-h-11 max-md:px-0 pointer-coarse:min-h-11'

/** Where the numbers come from, and the switch between the API and the sample data. */
export function Sources({ mode, checking, forecast, onToggle, lightMoves, onLight }: {
  mode: Mode | null; checking: boolean; forecast: ForecastResponse | undefined; onToggle: () => void
  /** The slow wave in the forecast's slats, the one thing here that moves by itself. */
  lightMoves: boolean; onLight: (moves: boolean) => void
}) {
  const meta = forecast?.meta
  return (
    <div className="num text-label">
      {meta && (
        <dl className="space-y-2.5 pb-2 md:px-2.5">
          <div><dt className="text-mute">Weather</dt><dd>{SOURCES[meta.data_source] ?? meta.data_source}</dd></div>
          <div>
            <dt className="text-mute">Carbon model</dt>
            <dd>{meta.validation
              ? `Typical error ${whole(meta.model_mae)} g per kWh, R² ${meta.model_r2.toFixed(2)}`
              : 'Backup model trained on made-up data'}</dd>
          </div>
        </dl>
      )}
      {mode === null ? <p className="min-h-9 py-2 text-mute md:px-2.5">Looking for the API</p> : (
        <button type="button" onClick={onToggle} disabled={checking} className={FOOT}>
          <span className="flex items-center gap-2 text-ink"><i className={`size-2 rounded-full border-[1.5px] border-base ${mode === 'live' ? 'bg-base' : ''}`} />{mode === 'live' ? 'Live API' : 'Sample data'}</span>
          {mode === 'live' ? 'Use sample' : <RefreshCw role="img" aria-label="Reconnect to the API" className={`size-3.5 ${checking ? 'animate-spin' : ''}`} />}
        </button>
      )}
      <button type="button" className={`${FOOT} motion-reduce:hidden`} onClick={() => onLight(!lightMoves)}>
        {lightMoves ? 'Pause motion' : 'Play motion'}{lightMoves ? <Pause aria-hidden className="size-3.5 fill-current" /> : <Play aria-hidden className="size-3.5 fill-current" />}
      </button>
    </div>
  )
}

export function Toolbar({ title, aside, children }: { title: string; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`relative z-10 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-label md:min-h-11 ${children ? 'max-md:min-h-9' : ''}`}>
      <h1 className="font-display text-headline font-semibold tracking-[-0.02em] max-md:sr-only">{title}</h1>
      {children && <p role="status" className="num min-w-0 flex-1 text-mute max-[18rem]:basis-full md:relative md:top-1 md:basis-52">{children}</p>} {/* 4 px lower: on the title's baseline */}
      {/* On a phone it stands beside the logo, where there is room. */}
      {aside && <div className="ml-auto max-md:pointer-events-none max-md:inset-x-0 max-md:-top-23 max-md:not-max-[18rem]:absolute max-md:flex max-md:justify-end max-md:*:pointer-events-auto">{aside}</div>}
    </div>
  )
}

/** Changes the local sun and wind readings. The carbon forecast is for all of Texas. */
export function PlacePicker({ place, onChange }: { place: Place; onChange: (place: Place) => void }) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const known = PLACES.some((p) => p.name === place.name)
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState(!known)
  const [lat, setLat] = useState(String(place.lat))
  const [lon, setLon] = useState(String(place.lon))
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [open])

  function choose(next: Place) {
    setLat(String(next.lat))
    setLon(String(next.lon))
    setError('')
    setCustom(!PLACES.includes(next))
    setOpen(false)
    trigger.current?.focus()
    onChange(next)
  }

  function apply(event: FormEvent) {
    event.preventDefault()
    const [y, x] = [Number(lat), Number(lon)]
    if (!lat.trim() || !lon.trim() || !(Math.abs(y) <= 90) || !(Math.abs(x) <= 180))
      return setError('Use a latitude from -90 to 90 and a longitude from -180 to 180.')
    choose({ name: `${y.toFixed(2)}, ${x.toFixed(2)}`, lat: y, lon: x })
  }

  function key(e: KeyboardEvent) {
    if (!open) return
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step || e.target instanceof HTMLInputElement) return
    e.preventDefault()
    const items = [...root.current!.querySelectorAll<HTMLElement>('[data-place]')]
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus()
  }

  const row = 'flex min-h-9 w-full items-center justify-between gap-3 rounded-control px-2.5 text-left font-medium transition-colors duration-[120ms] hover:bg-sunken pointer-coarse:min-h-11'
  return (
    <div ref={root} className="num flex items-center gap-2 text-body md:relative" onKeyDown={key}
      onBlur={(e) => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false) }}>
      <span id={`${id}-label`} className="text-label text-mute max-[23.5rem]:sr-only">Weather in</span>
      <button ref={trigger} id={`${id}-place`} type="button" aria-labelledby={`${id}-label ${id}-place`} aria-expanded={open} aria-controls={`${id}-menu`}
        className="btn-quiet relative px-3 before:absolute before:-inset-[5px] max-md:min-h-9" onClick={() => setOpen(!open)}>
        {place.name}<ChevronDown aria-hidden className={`size-3.5 text-mute transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={`${id}-menu`} data-open={open || undefined} className="menu top-full right-0 mt-1.5 w-60 p-1.5 max-md:left-0 max-md:w-auto">
        {PLACES.map((p) => (
          <button key={p.name} type="button" data-place aria-pressed={p.name === place.name} className={row} onClick={() => choose(p)}>
            {p.name}{p.name === place.name && <Check aria-hidden className="size-4 text-base" />}
          </button>
        ))}
        <button type="button" data-place aria-expanded={custom} className={row} onClick={() => setCustom(!custom)}>
          Coordinates{!known && <Check aria-hidden className="size-4 text-base" />}
        </button>
        {custom && (
          <form onSubmit={apply} noValidate className="grid grid-cols-2 gap-2 px-2.5 pt-1 pb-2">
            {([['Latitude', lat, setLat], ['Longitude', lon, setLon]] as const).map(([label, value, set]) => (
              <div key={label}>
                <label htmlFor={`${id}-${label}`} className="block text-label text-mute">{label}</label>
                <input id={`${id}-${label}`} className="field num mt-0.5" value={value} aria-invalid={Boolean(error)}
                  aria-describedby={error ? `${id}-error` : undefined} onChange={(e) => set(e.target.value)} />
              </div>
            ))}
            {error && <p id={`${id}-error`} role="alert" className="col-span-2 text-label text-danger">{error}</p>}
            <button type="submit" className="btn-quiet col-span-2">Use these</button>
          </form>
        )}
        <p className="mt-1 border-t border-rule px-2.5 pt-2 pb-1 text-label text-mute">Changes the sun and wind readings. The carbon forecast covers the whole Texas grid.</p>
      </div>
    </div>
  )
}

const COMMAND = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
const KEYS: [keys: string[], does: string][] = [
  [['N'], 'Write a command'],
  [[COMMAND, 'Enter'], 'Run or schedule it'],
  [['↑', '↓'], 'Move through the jobs'],
  [['T'], 'Show the forecast as a table'],
  [['1', '2', '3'], 'Schedule, Impact, Method'],
  [['Esc'], 'Close what is open'],
  [['?'], 'Show this list'],
]

export function Shortcuts({ open, onClose, keysOn, onKeys }: { open: boolean; onClose: () => void; keysOn: boolean; onKeys: (on: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) dialog.current!.showModal()
    else dialog.current!.close()
  }, [open])
  return (
    <dialog ref={dialog} aria-labelledby="shortcuts" className="sheet w-[min(22rem,calc(100vw-2rem))] p-5" onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <h2 id="shortcuts" className="text-title font-semibold">Keyboard shortcuts</h2>
      <dl className="mt-3 space-y-1">
        {KEYS.map(([keys, does]) => (
          <div key={does} className="flex min-h-7 items-center justify-between gap-4">
            <dt>{does}</dt>
            <dd className="flex gap-1">{keys.map((k) => <kbd key={k} className="key">{k}</kbd>)}</dd>
          </div>
        ))}
      </dl>
      <label className="mt-3 flex min-h-11 items-center justify-between gap-4 border-t border-rule pt-2 font-medium">
        Use single keys<input type="checkbox" className="size-4 accent-base" checked={keysOn} onChange={(e) => onKeys(e.target.checked)} />
      </label>
      <button type="button" className="btn-quiet mt-2 w-full" onClick={onClose}>Close</button>
    </dialog>
  )
}
