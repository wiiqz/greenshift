export interface ForecastSlot {
  timestamp: string
  global_rad_w: number
  wind_speed_100m_ms: number
  temp_2m_c: number
  predicted_gco2_kwh: number
  /** Share of the past year's hours that were dirtier than this one, 0-100. */
  renewable_score: number
}

export interface Backtest {
  jobs: number
  run_now_gco2_kwh: number
  scheduled_gco2_kwh: number
  percent_saved: number
  percent_saved_with_perfect_foresight: number
  percent_of_jobs_made_dirtier: number
}

export type Deadline = '4h' | '8h' | '12h' | '24h'

export interface Validation {
  region: string
  train: { from: string; to: string; hours: number }
  test: { from: string; to: string; hours: number }
  mae: number
  r2: number
  bias: number
  mae_same_hour_yesterday: number
  mae_fixed_timetable: number
  backtest: Record<Deadline, Backtest>
  backtest_fixed_timetable: Record<Deadline, Backtest>
}

export interface ForecastResponse {
  meta: {
    lat: number
    lon: number
    data_source: string
    model_mae: number
    model_r2: number
    model_training_data?: string
    region?: string
    fallback_reason?: string | null
    generated_at?: string
    /** Only present when the real-data model made the forecast. */
    validation?: Validation
  }
  optimal_window: {
    start: string
    end: string
    avg_gco2_kwh: number
    immediate_gco2_kwh: number
    percent_cleaner: number
  }
  slots: ForecastSlot[]
}

export interface CreateJobRequest {
  command: string
  deadline_hours: number
  fast_forward: boolean
  lat: number
  lon: number
}

export interface Job {
  id: string
  command: string
  deadline_iso: string
  scheduled_start_iso: string
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'
  lat: number
  lon: number
  baseline_gco2_kwh: number
  scheduled_gco2_kwh: number
  actual_wh: number
  baseline_gco2_total: number
  actual_gco2_total: number
  saved_gco2_total: number
  percent_reduction: number
  created_at: string
  completed_at: string | null
  stdout_tail: string
  energy_method?: 'measured' | 'estimated' | null
  fast_forward?: boolean
  data_source?: string | null
  duration_sec?: number | null
  avg_watts?: number | null
}

export interface ImpactSummary {
  total_jobs: number
  completed_jobs: number
  total_wh: number
  baseline_gco2_total: number
  actual_gco2_total: number
  saved_gco2_total: number
  avg_percent_reduction: number
}
