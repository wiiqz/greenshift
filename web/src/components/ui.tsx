import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

export const Co2e = () => <>CO<sub>2</sub>e</>

/** The visitor asked for less motion. Read at the moment something would move. */
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function Range(props: {
  id: string
  label: ReactNode
  value: number
  shown: string
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  children?: ReactNode
}) {
  const fill = ((props.value - props.min) / (props.max - props.min)) * 100
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={props.id} className="font-medium">{props.label}</label>
        <output htmlFor={props.id} className="num font-semibold">{props.shown}</output>
      </div>
      <input
        id={props.id} type="range" className="range mt-1" style={{ '--fill': `${fill}%` } as CSSProperties}
        min={props.min} max={props.max} step={props.step ?? 1} value={props.value} aria-valuetext={props.shown}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      {props.children}
    </div>
  )
}

/** Plays a short entrance when `id` changes. Nothing on mount, and nothing when a poll brings the same data back. */
export function Swap({ id, className = '', children }: { id: string; className?: string; children: ReactNode }) {
  const [seen, setSeen] = useState({ id, changes: 0 })
  if (seen.id !== id) setSeen({ id, changes: seen.changes + 1 })
  return <span key={seen.changes} className={`${className} ${seen.changes ? 'swap-in' : ''}`}>{children}</span>
}

const ROLL_MS = 600
const STAGGER_MS = 45

/** Digit at each place: 12.3 is { 1: 1, 0: 2, -1: 3 }. */
function places(text: string) {
  const point = text.indexOf('.')
  const whole = [...(point < 0 ? text : text.slice(0, point))]
  const at = new Map<number, number>() // index in text -> place
  let place = 0
  for (let i = whole.length - 1; i >= 0; i--) if (/\d/.test(whole[i]!)) at.set(i, place++)
  place = -1
  if (point >= 0) for (let i = point + 1; i < text.length && /\d/.test(text[i]!); i++) at.set(i, place--)
  return at
}

/**
 * A figure that rolls to its new value once, like a meter, when the text itself changes. The rest of the time it is plain
 * text. `play` rolls it up from zero when it turns true. (Column model from studio-web's rolling-counter, display only.)
 */
export function Roll({ value, play = false }: { value: string; play?: boolean }) {
  const last = useRef({ value, play })
  const [old, setOld] = useState<string | null>(null)

  useLayoutEffect(() => {
    const before = last.current
    last.current = { value, play }
    if (still()) return
    if (before.value !== value) setOld(before.value)
    else if (play && !before.play) setOld('0')
  }, [value, play])

  useEffect(() => {
    if (old === null) return
    const timer = setTimeout(() => setOld(null), ROLL_MS + STAGGER_MS * value.length)
    return () => clearTimeout(timer)
  }, [old, value])

  if (old === null) return <>{value}</>

  const digits = new Map([...places(old)].map(([i, place]) => [place, Number(old[i])]))
  const now = places(value)
  const up = (parseFloat(value.replace(/[^\d.]/g, '')) || 0) >= (parseFloat(old.replace(/[^\d.]/g, '')) || 0)
  const lowest = Math.min(...now.values())
  return (
    <>
      <span className="sr-only">{value}</span>
      <span aria-hidden data-rolling className="whitespace-pre">
        {[...value].map((char, i) => {
          const place = now.get(i)
          if (place === undefined) return char
          const from = digits.get(place) ?? 0
          const steps = (((up ? 1 : -1) * (Number(char) - from)) % 10 + 10) % 10
          const cells = Array.from({ length: steps + 1 }, (_, s) => (from + (up ? s : -s) + 10) % 10)
          return (
            <span key={place} className="relative inline-block">
              <span className="invisible">{char}</span>
              <span className="absolute inset-0 overflow-clip">
                <span className="roll" style={{ '--to': `${(-steps / (steps + 1)) * 100}%`, animationDelay: `${(place - lowest) * STAGGER_MS}ms` } as CSSProperties}>
                  {cells.map((c, s) => <span key={s} className="block">{c}</span>)}
                </span>
              </span>
            </span>
          )
        })}
      </span>
    </>
  )
}
