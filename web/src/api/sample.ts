/**
 * Offline stand-in for the API, used when nothing answers on port 8000.
 *
 * The forecast is a real response recorded on Dec 10, 2026, replayed by time of day. Jobs are
 * simulated: nothing runs, their energy is a placeholder, and the UI labels all of it as sample.
 */
import type { ForecastResponse, ForecastSlot, ImpactSummary, Job } from '../types'
import { chooseWindow } from '../window'
import type { Api } from './client'
import recorded from './recorded-forecast.json'

const QUARTER = 15 * 60_000
const DAY = 96
const SAMPLE_WH = 0.5

const recording = recorded as ForecastResponse
const offset = Math.round(Date.parse(recording.slots[0]!.timestamp) / QUARTER) % DAY

function slotsFromNow(): ForecastSlot[] {
  const first = Math.floor(Date.now() / QUARTER)
  return Array.from({ length: DAY }, (_, i) => ({
    ...recording.slots[(((first + i - offset) % DAY) + DAY) % DAY]!,
    timestamp: new Date((first + i) * QUARTER).toISOString(),
  }))
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let jobs: Job[] = []

export const sampleApi: Api = {
  async forecast(lat, lon) {
    const slots = slotsFromNow()
    const plan = chooseWindow(slots, 24)
    return {
      meta: { ...recording.meta, lat, lon, data_source: 'sample' },
      optimal_window: {
        start: plan.start.toISOString(),
        end: plan.end.toISOString(),
        avg_gco2_kwh: plan.then,
        immediate_gco2_kwh: plan.now,
        percent_cleaner: plan.percent,
      },
      slots,
    }
  },

  async jobs() {
    return jobs
  },

  async createJob(request) {
    const plan = chooseWindow(slotsFromNow(), request.deadline_hours)
    const job: Job = {
      id: crypto.randomUUID(),
      command: request.command,
      deadline_iso: new Date(Date.now() + request.deadline_hours * 3_600_000).toISOString(),
      scheduled_start_iso: plan.start.toISOString(),
      status: request.fast_forward ? 'RUNNING' : 'QUEUED',
      lat: request.lat,
      lon: request.lon,
      baseline_gco2_kwh: plan.now,
      scheduled_gco2_kwh: plan.then,
      actual_wh: 0,
      baseline_gco2_total: 0,
      actual_gco2_total: 0,
      saved_gco2_total: 0,
      percent_reduction: 0,
      created_at: new Date().toISOString(),
      completed_at: null,
      stdout_tail: '',
      energy_method: 'estimated',
      fast_forward: request.fast_forward,
      data_source: 'sample',
    }
    jobs = [job, ...jobs]
    if (!request.fast_forward) return job
    await wait(2_000)
    const before = (SAMPLE_WH / 1000) * plan.now
    const after = (SAMPLE_WH / 1000) * plan.then
    const done: Job = {
      ...job,
      status: 'COMPLETED',
      actual_wh: SAMPLE_WH,
      baseline_gco2_total: before,
      actual_gco2_total: after,
      saved_gco2_total: before - after,
      percent_reduction: plan.percent,
      completed_at: new Date().toISOString(),
      stdout_tail: 'Sample mode: the command was not run. Start the API to run real jobs.',
    }
    jobs = jobs.map((j) => (j.id === job.id ? done : j))
    return done
  },

  async summary(): Promise<ImpactSummary> {
    const done = jobs.filter((j) => j.status === 'COMPLETED')
    const sum = (key: 'actual_wh' | 'baseline_gco2_total' | 'actual_gco2_total' | 'saved_gco2_total' | 'percent_reduction') =>
      done.reduce((total, j) => total + j[key], 0)
    return {
      total_jobs: jobs.length,
      completed_jobs: done.length,
      total_wh: sum('actual_wh'),
      baseline_gco2_total: sum('baseline_gco2_total'),
      actual_gco2_total: sum('actual_gco2_total'),
      saved_gco2_total: sum('saved_gco2_total'),
      avg_percent_reduction: done.length ? sum('percent_reduction') / done.length : 0,
    }
  },
}
