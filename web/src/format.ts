import type { Job } from './types'

export const ZONE = 'America/Chicago'

const clock = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' })
const hourOnly = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric' })
const day = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' })
const date = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, month: 'short', day: 'numeric', year: 'numeric' })

const utc = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })

const toDate = (t: string | Date) => (typeof t === 'string' ? new Date(t) : t)

export const time = (t: string | Date) => clock.format(toDate(t))
export const hour = (t: string | Date) => hourOnly.format(toDate(t))
/** For the validation period, whose boundaries are set in UTC. */
export const utcDate = (t: string) => utc.format(new Date(t))

/** "12:15 PM", or "Fri 12:15 PM" when it isn't today in Texas. */
export function when(t: string | Date, now = new Date()) {
  const d = toDate(t)
  return date.format(d) === date.format(now) ? time(d) : `${day.format(d)} ${time(d)}`
}

const digits = (n: number) => (n >= 100 ? 0 : n >= 10 ? 1 : 2)
const fixed = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: digits(n), maximumFractionDigits: digits(n) })

/** Grams of CO2e in the unit that keeps it readable. Demo jobs save milligrams. */
export function grams(g: number): [value: string, unit: string] {
  if (g === 0) return ['0', 'g']
  if (Math.abs(g) < 0.1) return [fixed(g * 1000), 'mg']
  if (Math.abs(g) >= 1_000_000) return [fixed(g / 1_000_000), 't']
  if (Math.abs(g) >= 1000) return [fixed(g / 1000), 'kg']
  return [fixed(g), 'g']
}

export function wattHours(wh: number): string {
  if (wh === 0) return '0 Wh'
  if (wh < 0.1) return `${fixed(wh * 1000)} mWh`
  return wh >= 1000 ? `${fixed(wh / 1000)} kWh` : `${fixed(wh)} Wh`
}

/** How a job's energy is known. A sample job used none, so its figure only holds the place. */
export const energyMethod = (job: Job) => (job.data_source === 'sample' ? 'placeholder' : job.energy_method ?? 'estimated')

export const whole = (n: number) => Math.round(n).toLocaleString('en-US')
export const percent = (n: number) => `${Math.abs(n) < 10 ? n.toFixed(1) : Math.round(n)}%`
