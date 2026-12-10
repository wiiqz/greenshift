import { CalendarClock, FileText, Leaf, RefreshCw } from 'lucide-react'
import { useId, useState, type CSSProperties, type FormEvent } from 'react'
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

const VIEWS = [
  { id: 'schedule', label: 'Schedule', icon: CalendarClock },
  { id: 'impact', label: 'Impact', icon: Leaf },
  { id: 'method', label: 'Method', icon: FileText },
] as const

const SOURCES: Record<string, string> = {
  live_open_meteo: 'Open-Meteo, live',
  live_meteomatics: 'Meteomatics, live',
  cached_ercot_profile: 'Offline, using a made-up typical day',
  sample: 'Open-Meteo, recorded Dec 10, 2026',
}

function Logo() {
  return (
    <a href="/" data-site-mark style={{ viewTransitionName: 'site-mark' }} className="flex min-h-11 items-center gap-2.5 rounded-control text-title font-bold">
      <img src="/favicon.svg" alt="" width="28" height="28" />WattWindow
    </a>
  )
}

export function Sidebar({ view, mode, checking, forecast, onToggleMode }: {
  view: View
  mode: Mode | null
  checking: boolean
  forecast: ForecastResponse | null
  onToggleMode: () => void
}) {
  const meta = forecast?.meta
  return (
    <header className="app-nav border-rule md:sticky md:top-0 md:flex md:h-dvh md:w-[min(14.5rem,30vw)] md:shrink-0 md:flex-col md:overflow-y-auto md:border-r md:px-4 md:py-5">
      <div className="flex items-center justify-between px-4 pt-1 md:-mt-2 md:px-2 md:pt-0"><Logo /></div>
      <nav aria-label="Main" className="tabs mt-1 border-b border-rule px-2 md:mt-5 md:border-0 md:px-0" style={{ '--tab': VIEWS.findIndex((v) => v.id === view) } as CSSProperties}>
        <i aria-hidden className="tab-marker" />
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <a key={id} href={`#${id}`} aria-current={view === id ? 'page' : undefined}
            className="relative flex min-h-11 min-w-0 items-center justify-center gap-2.5 px-2 font-medium text-mute transition-colors hover:text-ink aria-[current]:text-ink md:h-9 md:min-h-0 md:justify-start md:rounded-control md:not-aria-[current]:hover:bg-sunken/60 md:aria-[current]:font-semibold">
            <Icon aria-hidden className="size-4 shrink-0 max-[21rem]:hidden" />{label}
          </a>
        ))}
      </nav>
      <div className="num mt-auto px-2 text-label max-md:hidden">
        {meta && (
          <dl className="space-y-3 pb-4">
            <div><dt className="text-mute">Weather</dt><dd>{SOURCES[meta.data_source] ?? meta.data_source}</dd></div>
            <div>
              <dt className="text-mute">Carbon model</dt>
              <dd>{meta.validation
                ? `Typical error ${whole(meta.model_mae)} g per kWh, R²\u00a0${meta.model_r2.toFixed(2)}`
                : 'Backup model trained on made-up data'}</dd>
            </div>
          </dl>
        )}
        <ModeButton mode={mode} checking={checking} onToggle={onToggleMode} />
      </div>
    </header>
  )
}

export function ModeButton({ mode, checking, onToggle }: { mode: Mode | null; checking: boolean; onToggle: () => void }) {
  if (mode === null) return <p className="min-h-9 py-2 text-mute">Looking for the API</p>
  return (
    <button type="button" onClick={onToggle} disabled={checking} className="btn-quiet w-full justify-start px-2.5 text-label"
      title={mode === 'live' ? 'Switch to sample data' : 'Try to connect to the API'}>
      {mode === 'live' ? <i className="size-2 rounded-full bg-base" /> : <RefreshCw aria-hidden className={`size-3.5 ${checking ? 'animate-spin' : ''}`} />}
      {mode === 'live' ? 'Live API' : checking ? 'Connecting' : 'Reconnect to the API'}
    </button>
  )
}

export function PlacePicker({ place, onChange }: { place: Place; onChange: (place: Place) => void }) {
  const id = useId()
  const [custom, setCustom] = useState(!PLACES.some((p) => p.name === place.name))
  const [lat, setLat] = useState(String(place.lat))
  const [lon, setLon] = useState(String(place.lon))
  const [error, setError] = useState('')

  function pick(name: string) {
    const known = PLACES.find((p) => p.name === name)
    setCustom(!known)
    setError('')
    if (known) {
      setLat(String(known.lat))
      setLon(String(known.lon))
      onChange(known)
    }
  }

  function apply(event: FormEvent) {
    event.preventDefault()
    const [y, x] = [Number(lat), Number(lon)]
    if (!lat.trim() || !lon.trim() || !(Math.abs(y) <= 90) || !(Math.abs(x) <= 180))
      return setError('Use a latitude from -90 to 90 and a longitude from -180 to 180.')
    setError('')
    onChange({ name: `${y.toFixed(2)}, ${x.toFixed(2)}`, lat: y, lon: x })
  }

  return (
    <form onSubmit={apply} noValidate className="flex flex-wrap items-end gap-2">
      <div className="max-sm:w-full">
        <label htmlFor={`${id}-place`} className="block text-label text-mute">Location</label>
        <select id={`${id}-place`} className="field num mt-0.5 sm:w-44" value={custom ? 'custom' : place.name} onChange={(e) => pick(e.target.value)}>
          {PLACES.map((p) => <option key={p.name}>{p.name}</option>)}
          <option value="custom">Coordinates</option>
        </select>
      </div>
      {custom && (
        <>
          {([['Latitude', lat, setLat], ['Longitude', lon, setLon]] as const).map(([label, value, set]) => (
            <div key={label} className="max-sm:min-w-0 max-sm:flex-1">
              <label htmlFor={`${id}-${label}`} className="block text-label text-mute">{label}</label>
              <input id={`${id}-${label}`} inputMode="text" className="field num mt-0.5 sm:w-24" value={value} aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined} onChange={(e) => set(e.target.value)} />
            </div>
          ))}
          <button type="submit" className="btn-quiet min-h-[2.4rem]">Apply</button>
        </>
      )}
      {error && <p id={`${id}-error`} role="alert" className="w-full text-danger">{error}</p>}
    </form>
  )
}
