import type { ReactNode } from 'react'

export const Co2e = () => <>CO<sub>2</sub>e</>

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
        id={props.id} type="range" className="range mt-1" style={{ '--fill': `${fill}%` } as React.CSSProperties}
        min={props.min} max={props.max} step={props.step ?? 1} value={props.value} aria-valuetext={props.shown}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      {props.children}
    </div>
  )
}
