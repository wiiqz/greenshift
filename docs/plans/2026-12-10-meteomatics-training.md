# Plan: train the carbon model on Meteomatics weather

Date: 2026-12-10. Deadline: 4:00 PM CST. Branch: `backend/meteomatics-training`, PR into `backend/wattwindow` for William to review (`wattwindow/carbon/` is his module).

## Goal

Train the ERCOT carbon model on Meteomatics weather (solar radiation, 100 m wind, 2 m temperature at the 8 grid sites in `regions.py`) and use Meteomatics for live forecasts. Keep the current Open-Meteo model unless the Meteomatics one is better under the same honest test.

## Where things stand

- The live model (`wattwindow/carbon/`) is trained on real EIA-930 generation x IPCC factors, with Open-Meteo **day-ahead forecasts** as inputs. Holdout (Jun 1 to Dec 9, 2026): MAE 25.3, R^2 0.817. Same-hour-yesterday baseline: 39.7.
- **Blocker:** the Meteomatics account expired on 2026-11-22. Every data request returns 401 "Account expired". When active it was the premium tier: history back to 1900, forecasts, 1,000 requests a day, 250 a minute, 10 in parallel.
- Meteomatics is not a judging requirement. The only criterion is environmental impact, so the switch must not make scheduling worse.

## Risk that decides the test design

The model only ever sees forecasts when it schedules a job. Meteomatics history requests normally return analysis (close to observed weather), not the forecast issued a day earlier. A model trained and tested on observed weather looks better on paper than it performs live. Phase 3 therefore scores it on day-ahead forecast inputs, not only on Meteomatics history.

## Phases

### Phase 0. Access (Kartikeya)
- Get a working Meteomatics login: ask support@meteomatics.com to extend the Space Apps account for the Green Shift Hacks, or start a new trial.
- Put it in `.env` (`METEOMATICS_USER`, `METEOMATICS_PASS`), never in chat or on GitHub.
- Check: `GET /user_stats_json` shows a hard deadline after today, and `/now/t_2m:C/29.69,-95.88/json` returns 200.

### Phase 1. Meteomatics weather client (no login needed)
New file `wattwindow/carbon/meteomatics_weather.py`:
- `history(region, start, end)`: hourly `global_rad_1h:J` (divided by 3600 for the mean over the past hour, matching Open-Meteo's radiation), `wind_speed_100m:ms`, `t_2m:C` for all 8 sites in one request per 6-month chunk (about 5 requests in total). Wind and temperature get the same half-hour averaging as `dataset.forecast_weather`. Columns `rad_<site>`, `wind_<site>`, `temp_<site>`, indexed by hour end UTC, so `model.features()` works unchanged.
- `forecast(region, now)`: the same columns for the next 72 hours, for live use.
- Raw responses cached under `data/raw/meteomatics/` so retraining never spends requests twice.
- Errors: 401/403 raise `MeteomaticsUnavailable`; 429 backs off. Never logs credentials.
- Tests with recorded payloads (mocked HTTP): parsing, column names, hour alignment, radiation unit conversion, multi-site split, 401 handling.

### Phase 2. Dataset
- `dataset.build(region, weather="meteomatics")` writes `data/carbon/ercot_meteomatics.csv.gz`, joining the same EIA-930 target on the same hours. The Open-Meteo file stays as it is.

### Phase 3. Train and evaluate (needs the login)
Same chronological split (train up to 2026-05-31, test 2026-06-01 to 2026-12-09) and the same `PARAMS`, with no tuning on the test period. Report:
1. Current model (Open-Meteo day-ahead): MAE 25.3.
2. Meteomatics-trained model scored on Meteomatics inputs.
3. Meteomatics-trained model scored on day-ahead forecast inputs (the live condition).
4. The backtest for each: CO2e cut at 4/8/12/24 h deadlines and the share of jobs made dirtier.

### Phase 4. Decide
Switch the live model to Meteomatics training only if number 3 beats 25.3 MAE and the backtest cut is not lower. Otherwise keep the current model and record the result. Either way the numbers go in `data/carbon/metrics_meteomatics.json` and on issue #1.

### Phase 5. Live forecasts
`live._weather()` tries `meteomatics_weather.forecast()` first when a login is configured and falls back to Open-Meteo. `data_source` becomes `live_meteomatics` when it is used. No API field changes, so the dashboard is unaffected. Tell William before merging anyway.

### Phase 6. Docs
README credits and the `wattwindow report` model section take their numbers from the metrics file. Never quote a Meteomatics score measured on observed weather as forecast accuracy.

## Time budget
- Phases 1 and 2 (code and tests): now, about 1.5 h.
- Phases 3 to 5: about 1 h once a login works.
- Cut-off: with no working login by 1:00 PM CST, ship Phase 1 and 2 as tested but unused code, keep Open-Meteo, and leave PR #2 unaffected.
