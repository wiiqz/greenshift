// The forecast recorded on Dec 10, 2026 (Texas, midnight to midnight Central), shared by every section.
import recorded from '../../api/recorded-forecast.json'
export { chooseWindow } from '../../window.ts'

export const slots = recorded.slots                                    // 96 quarter hours
export const validation = recorded.meta.validation
export const grams = slots.map((s) => s.predicted_gco2_kwh)
export const recordedOn = 'Dec 10, 2026'

const ZONE = 'America/Chicago'
export const clock = (d) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: ZONE }).format(new Date(d))

/** The recorded day repeated by time of day, starting at a minute after midnight Central. */
export function slotsFrom(minutes) {
  const first = Math.floor(minutes / 15), t0 = Date.parse(slots[0].timestamp)
  return Array.from({ length: 96 }, (_, i) => ({ ...slots[(first + i) % 96], timestamp: new Date(t0 + (first + i) * 900_000).toISOString() }))
}
