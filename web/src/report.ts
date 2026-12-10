import type { Mode } from './api/client'
import { utcDate, grams, percent, wattHours, whole } from './format'
import type { ForecastResponse, ImpactSummary, Job } from './types'

export interface Section { title: string; body: string[] }

/** The six sections Devpost asks for. The Method page and the copied Markdown both use these. */
export function sections(forecast: ForecastResponse): Section[] {
  const v = forecast.meta.validation
  const day = v?.backtest['24h']
  return [
    { title: 'Problem', body: [
      'The same computer job causes more or less CO₂e depending on when it runs. Over the past year, wind and solar made 55% of the power on the Texas grid (ERCOT) between noon and 1 PM. Between 8 and 9 PM, gas and coal made 64%.',
      'Training runs, video encodes, backups and test suites often don’t need to finish right away, but nobody checks the grid before pressing Enter.',
    ] },
    { title: 'Who it’s for', body: [
      'Students, researchers and developers in Texas who run jobs that can wait a few hours, and the labs that own those machines.',
    ] },
    { title: 'Approach', body: [
      'You give WattWindow a command and a deadline. It forecasts the carbon intensity of the Texas grid for the next 24 hours, picks the cleanest hour that still meets the deadline, runs the command then, and writes a receipt.',
      ...(v ? [`The forecast is a gradient-boosted tree model trained on ${whole(v.train.hours)} hours of real generation data and day-ahead weather forecasts at eight sites: wind farms, solar farms and cities. On ${whole(v.test.hours)} later hours it had never seen, its average error was ${whole(v.mae)} g CO₂e per kWh (R² ${v.r2.toFixed(2)}), against ${whole(v.mae_same_hour_yesterday)} g for assuming today repeats yesterday.`] : []),
    ] },
    { title: 'Expected environmental benefit', body: day && v ? [
      `In a backtest from ${utcDate(v.test.from)} to ${utcDate(v.test.to)}, one-hour jobs with a 24-hour deadline caused ${percent(day.percent_saved)} less CO₂e than the same jobs started right away. Perfect foresight would have reached ${percent(day.percent_saved_with_perfect_foresight)}. With an 8-hour deadline the cut was ${percent(v.backtest['8h'].percent_saved)}.`,
      'These figures are scored with the power plants that actually ran, not with our own forecast.',
    ] : ['The measured benefit is unavailable while the real-data model is offline.'] },
    { title: 'Tools and data', body: [
      'Python, scikit-learn, FastAPI, SQLite, React, TypeScript, Tailwind CSS and Lucide icons. Built with help from Claude Code.',
      'Hourly generation by fuel: U.S. Energy Information Administration, form EIA-930 (public domain). Weather: Open-Meteo (CC BY 4.0). Emission factors: IPCC AR5 WG3 Annex III, Table A.III.2. Car emissions: U.S. EPA. Typefaces: Red Hat Display, Red Hat Text and Red Hat Mono (SIL Open Font License). Some interface controls are adapted from Bencho by Lorenzo Cabra (MIT).',
    ] },
    { title: 'Limitations', body: [
      'Texas only. We also tried California, but the model did worse there than assuming today repeats yesterday, so we left it out.',
      'We use the average carbon intensity of the grid. The true effect of moving one job depends on which power plant responds to it, and we don’t model that.',
      ...(day && v ? [`Most of the cut comes from being willing to wait. A fixed timetable that always picks the usually cleanest hour reached ${percent(v.backtest_fixed_timetable['24h'].percent_saved)}, and ${percent(day.percent_of_jobs_made_dirtier)} of jobs with a 24-hour deadline ended up in a dirtier hour than if they had started right away.`] : []),
      'Energy per job is estimated from processor load. If the computer has an NVIDIA power sensor, its reading for the graphics card is added. Batteries and power imports are left out of the grid mix.',
      'In demo mode a job runs immediately, so its saving is projected rather than achieved.',
    ] },
  ]
}

export function markdown(forecast: ForecastResponse, summary: ImpactSummary | null, jobs: Job[], mode: Mode): string {
  const text = sections(forecast).map((s) => `## ${s.title}\n\n${s.body.join('\n\n')}`)
  // Sample jobs never ran, so their numbers stay out of anything that gets published.
  if (mode === 'live' && summary && summary.completed_jobs > 0) {
    const demos = jobs.filter((j) => j.status === 'COMPLETED' && j.fast_forward).length
    const note = demos === 0 ? '' : ` ${demos} of them ran in demo mode, so their savings are projected.`
    text.splice(4, 0, `## Jobs run so far\n\n${summary.completed_jobs} finished, using ${wattHours(summary.total_wh)} and avoiding ${grams(summary.saved_gco2_total).join(' ')} CO₂e.${note}`)
  }
  return `# WattWindow\n\n${text.join('\n\n')}\n`
}
