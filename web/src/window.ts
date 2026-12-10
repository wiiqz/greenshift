import type { ForecastSlot } from './types'

export interface Plan {
  /** Index of the first slot, and of the slot after the last one. */
  from: number
  to: number
  start: Date
  end: Date
  now: number
  then: number
  percent: number
}

const SLOT_MS = 15 * 60_000
const NEED = 4 // one hour

/** The same rule as `choose_window` in wattwindow/carbon/live.py, so the preview matches the server. */
export function chooseWindow(slots: ForecastSlot[], deadlineHours: number): Plan {
  const average = (i: number) =>
    slots.slice(i, i + NEED).reduce((sum, s) => sum + s.predicted_gco2_kwh, 0) / NEED
  const last = Math.max(0, Math.min(deadlineHours * 4 - NEED, slots.length - NEED))
  let from = 0
  for (let i = 1; i <= last; i++) if (average(i) < average(from) - 1e-9) from = i
  const start = new Date(slots[from]!.timestamp)
  const now = average(0)
  const then = average(from)
  return {
    from, to: from + NEED, start, end: new Date(start.getTime() + NEED * SLOT_MS),
    now, then, percent: (1 - then / now) * 100,
  }
}
