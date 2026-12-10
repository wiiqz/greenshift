import type { CreateJobRequest, ForecastResponse, ImpactSummary, Job } from '../types'
import { sampleApi } from './sample'

export type Mode = 'live' | 'sample'

export interface Api {
  forecast(lat: number, lon: number): Promise<ForecastResponse>
  jobs(): Promise<Job[]>
  createJob(job: CreateJobRequest): Promise<Job>
  summary(): Promise<ImpactSummary>
}

/** The API isn't reachable at all, as opposed to answering with an error. */
export class Unreachable extends Error {}

const BASE: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

async function request<T>(path: string, timeoutMs: number, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (cause) {
    throw new Unreachable(`No answer from ${BASE}`, { cause })
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : null
    throw new Error(typeof detail === 'string' ? detail : `The API answered with error ${response.status}.`)
  }
  return response.json() as Promise<T>
}

const liveApi: Api = {
  // The first forecast after the server starts also trains the model, which takes a few seconds.
  forecast: (lat, lon) => request(`/api/forecast?lat=${lat}&lon=${lon}`, 30_000),
  jobs: () => request('/api/jobs', 5_000),
  summary: () => request('/api/impact-summary', 5_000),
  // With fast_forward the server answers once the command has finished.
  createJob: (job) =>
    request('/api/jobs', 30 * 60_000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(job),
    }),
}

export const apiFor = (mode: Mode): Api => (mode === 'live' ? liveApi : sampleApi)

export async function isLive(): Promise<boolean> {
  try {
    await request('/api/health', 3_000)
    return true
  } catch (error) {
    return !(error instanceof Unreachable)
  }
}
