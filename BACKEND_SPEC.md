> **Note:** this is the original backend plan written before the hackathon build, kept for reference. Parts of it no longer match what was built. The Meteomatics login expired, so live weather comes from Open-Meteo. The carbon model is trained on real EIA-930 ERCOT data (`wattwindow/carbon/`) instead of synthetic data. The 0.12 Wh minimum was dropped, the real-data model has no cooling penalty (it remains only in the synthetic fallback), and CORS is limited to the local dashboard. See `README.md` for the project as built.

# WattWindow — Complete Backend, Local ML, CLI & FastAPI Engineering Specification

## 1. Hackathon Context & Strategic Mandate
- **Event:** Green Shift Hacks (Devpost)
- **Deadline:** Thursday, December 10, 2026 @ 4:00 PM CST (Current time: Dec 9, 2026 @ 11:35 PM CST — ~16.5 hours remaining).
- **Eligibility & Rules:** Students only; above legal age of majority in country of residence; original technology project built for this event; use data and examples you have permission to share.
- **Single Judging Criterion — Environmental Impact:** *"How clearly the project reduces waste, emissions, resource use, or environmental harm."*
- **Core Design Mandate:** *"Climate solutions need more than good intentions—they need tools people can use... Start with a real behavior or system, then show how your solution moves it forward. Think beyond awareness: make sustainability more actionable, measurable, and possible."*
- **Mandatory Devpost Deliverables (All 6 must be directly backed by real software outputs):**
  1. **Problem:** Delay-tolerant compute workloads (ML model training, video rendering, CI test suites, data backups) are executed immediately upon submission—often during evening fossil-fuel grid peaks (e.g., ERCOT 5:00 PM – 9:00 PM CST when solar generation drops off and natural gas peaker plants ramp up)—rather than automatically shifting to local solar/wind surplus windows.
  2. **Intended Users:** University students, ML researchers, indie developers, and campus compute labs running delay-tolerant workloads with flexible completion deadlines (e.g., *"finish before 8:00 AM"*).
  3. **Approach:** Provide a zero-friction CLI wrapper (`wattwindow run --by 08:00 <command>`) and local web orchestrator that intercepts workloads, fetches hyperlocal solar/wind/temperature forecasts via the Meteomatics Weather API, predicts 15-minute regional carbon intensity using a locally trained `HistGradientBoostingRegressor` (adjusted for ambient HVAC cooling overhead), executes the subprocess automatically during the lowest-emission window, and measures real hardware power draw (`psutil` + `nvidia-smi`) to issue a verifiable **Impact Receipt**.
  4. **Expected Environmental Benefit:** Quantifies exact per-job `gCO₂e` avoided (`Immediate Run Baseline gCO₂e - Optimized Run Actual gCO₂e`), percentage emissions cut, and scaled institutional projections (1 user -> 500 campus lab machines running 15 hrs/week).
  5. **Tools Used:** Python 3.11+, Meteomatics Weather API (`global_rad:W`, `wind_speed_100m:ms`, `t_2m:C`), `scikit-learn` (`HistGradientBoostingRegressor`), `psutil`, `nvidia-smi`, SQLite (WAL mode), Typer & Rich, FastAPI & Uvicorn, and React/TypeScript/Tailwind/Recharts (built by teammate William).
  6. **Limitations:**
     - Hyperlocal weather forecasts proxy local renewable supply potential rather than utility-level locational marginal dispatch.
     - Software power telemetry without a physical wall wattmeter relies on NVIDIA GPU power sensors (`nvidia-smi`) or CPU TDP scaling (±10–15% variance).
     - Real-time/latency-critical workloads (`--urgent`) cannot be deferred without violating user SLAs.

---

## 2. Strict Team Ownership Split
- **Backend Owner (Kartikeya — THIS SPECIFICATION):** 100% of Python repository (`wattwindow/`), SQLite database (`wattwindow.db`), Meteomatics API client & deterministic fallback, local ML training/validation pipeline, hardware power telemetry, Rich CLI, FastAPI server (`http://localhost:8000`), and Pytest suite.
- **Frontend Owner (William — `FRONTEND_SPEC.md`):** 100% of `web/` React + TypeScript + Vite + Tailwind + Recharts dashboard consuming `http://localhost:8000`.

---

## 3. Complete Repository Layout
```text
wattwindow/
├── BACKEND_SPEC.md
├── FRONTEND_SPEC.md
├── pyproject.toml               # Build config & CLI entrypoint: wattwindow = "wattwindow.cli.main:app"
├── .env.example                 # METEOMATICS_USER, METEOMATICS_PASS, DEFAULT_LAT=29.69, DEFAULT_LON=-95.88, CPU_TDP_WATTS=65.0
├── examples/
│   └── sample_workload.py       # ~4-second realistic matrix/ML training workload for live CLI & browser demos
├── models/                      # Auto-generated artifacts: carbon_forecaster.joblib & metrics.json
├── wattwindow/
│   ├── __init__.py
│   ├── config.py                # Environment loader & default constants (Fulshear/Houston TX: 29.69, -95.88)
│   ├── db.py                    # SQLite (WAL mode) schema initialization & thread-safe CRUD
│   ├── meteomatics.py           # 24h (96 slots @ 15-min) Meteomatics REST API client + cached ERCOT fallback
│   ├── ml_forecaster.py         # Local scikit-learn weather-to-carbon predictor + ambient HVAC cooling penalty
│   ├── telemetry.py             # Real CPU/GPU wattage sampler -> Watt-hours (Wh)
│   ├── scheduler.py             # Optimal slot selector, background daemon worker, subprocess runner, & Impact Receipt builder
│   ├── cli/
│   │   ├── __init__.py
│   │   └── main.py              # Typer + Rich CLI (`train-model`, `run`, `queue`, `report`)
│   └── api/
│       ├── __init__.py
│       └── server.py            # FastAPI server on port 8000 with CORS enabled for localhost:5173
└── tests/
    └── test_backend.py          # End-to-end Pytest suite covering fallback, ML split, scheduler, & FastAPI endpoints
```

---

## 4. Exact Low-Level Module Specifications

### Module 1: `wattwindow/config.py` & `pyproject.toml`
- **Dependencies (`pyproject.toml`):** `typer>=0.12.0`, `rich>=13.7.0`, `fastapi>=0.111.0`, `uvicorn>=0.30.0`, `pydantic>=2.7.0`, `requests>=2.31.0`, `scikit-learn>=1.5.0`, `joblib>=1.4.0`, `psutil>=5.9.0`, `numpy>=1.26.0`, `pandas>=2.2.0`, `python-dotenv>=1.0.0`, `pytest>=8.0.0`.
- **Defaults (`config.py`):**
  - `DEFAULT_LAT = 29.69` (Fulshear / Houston TX, ERCOT Coast zone)
  - `DEFAULT_LON = -95.88`
  - `CPU_TDP_WATTS = 65.0`
  - `IDLE_BASE_WATTS = 12.0`
  - `DB_PATH = "wattwindow.db"`
  - `MODEL_DIR = "models"`

### Module 2: `wattwindow/db.py` (SQLite DDL & Thread-Safe Persistence)
- Configure SQLite with `PRAGMA journal_mode=WAL;` and `PRAGMA synchronous=NORMAL;` so CLI processes and the FastAPI server never encounter database lock errors.
- **Exact Table DDL:**
```sql
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    command TEXT NOT NULL,
    deadline_iso TEXT NOT NULL,
    scheduled_start_iso TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    baseline_gco2_kwh REAL NOT NULL,
    scheduled_gco2_kwh REAL NOT NULL,
    actual_wh REAL NOT NULL DEFAULT 0.0,
    baseline_gco2_total REAL NOT NULL DEFAULT 0.0,
    actual_gco2_total REAL NOT NULL DEFAULT 0.0,
    saved_gco2_total REAL NOT NULL DEFAULT 0.0,
    percent_reduction REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    stdout_tail TEXT NOT NULL DEFAULT ''
);
```

### Module 3: `wattwindow/meteomatics.py` (Hyperlocal Weather Physics + Resilient Fallback)
- **Exact Meteomatics REST Endpoint Format:**
  `https://api.meteomatics.com/{start_iso}--{end_iso}:PT15M/global_rad:W,wind_speed_100m:ms,t_2m:C/{lat},{lon}/json`
  - `start_iso`: Current UTC time rounded down to the nearest 15-minute mark (`YYYY-MM-DDTHH:MM:00Z`).
  - `end_iso`: `start_iso + 23 hours 45 minutes` (produces exactly **96 slots** at 15-minute resolution).
  - Auth: `requests.get(url, auth=(user, password), timeout=8)`.
- **JSON Parsing:**
  Meteomatics returns `data` list where each item has `parameter` (`global_rad:W`, `wind_speed_100m:ms`, `t_2m:C`) and `coordinates[0].dates` (`[{ "date": "...", "value": float }, ...]`). Zip these by `date` into 96 uniform slot dicts:
  `{ "timestamp": str, "global_rad_w": float, "wind_speed_100m_ms": float, "temp_2m_c": float }`.
- **Automatic Fallback (`data_source = "cached_ercot_profile"`):**
  If `METEOMATICS_USER` / `METEOMATICS_PASS` are unset, or the HTTP call raises any exception or non-200 status (`401`, `403`, `429`, `5xx`), seamlessly generate a realistic 96-slot diurnal ERCOT coastal Texas weather profile anchored to the current timestamp:
  - Solar irradiance (`global_rad_w`): Smooth half-sine bell curve peaking at `~820 W/m²` around 13:30 local solar time (`0.0` at night).
  - Hub-height wind (`wind_speed_100m_ms`): Diurnal coastal wind profile (`5.5` to `11.8 m/s`, stronger overnight and late afternoon).
  - Ambient temperature (`temp_2m_c`): Diurnal curve (`16.0°C` pre-dawn low to `29.5°C` afternoon peak).
  - Tag response metadata with `data_source = "live_meteomatics"` when fetched from API and `data_source = "cached_ercot_profile"` when using fallback.

### Module 4: `wattwindow/ml_forecaster.py` (Local ML Weather-to-Carbon Model)
- **Synthetic/Historical ERCOT Training Dataset Generator (180 days = 4,320 hourly rows):**
  Construct a physically grounded hourly dataset capturing ERCOT grid dynamics:
  - Features (`X`):
    1. `hour_sin = sin(2 * pi * hour / 24)`
    2. `hour_cos = cos(2 * pi * hour / 24)`
    3. `global_rad_w` (0 to 950 W/m²)
    4. `wind_speed_100m_ms` (2.0 to 16.0 m/s)
    5. `temp_2m_c` (5.0 to 38.0 °C)
    6. `is_weekend` (`1` if Saturday/Sunday else `0`)
  - Target (`y = grid_gco2_kwh`):
    Base fossil-heavy marginal intensity (`480 gCO₂e/kWh`) minus solar displacement (`0.24 * global_rad_w`), minus cubic/capped wind turbine displacement (`14.5 * min(wind_speed_100m_ms, 14.0)`), plus evening ramp spike (`+65 gCO₂e/kWh` between 17:00 and 21:00 local time), minus weekend demand drop (`-25 gCO₂e/kWh`), plus realistic Gaussian noise (`sigma = 12.0`), clipped to `[85.0, 650.0]`.
- **Chronological Validation Protocol (Zero Data Leakage):**
  - Sort rows chronologically; split strictly at index `int(0.8 * len(df))` (first 80% train, last 20% holdout test—never random shuffle).
  - Train `HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=6, random_state=42)`.
  - Compute `mae = mean_absolute_error(y_test, y_pred)` and `r2 = r2_score(y_test, y_pred)`.
  - Save model bundle to `models/carbon_forecaster.joblib` and metrics (`mae`, `r2`, `train_rows`, `test_rows`, `trained_at`) to `models/metrics.json`.
  - Auto-call `train_and_save()` on startup if `models/carbon_forecaster.joblib` does not exist.
- **Inference & Ambient Cooling Overhead Adjustment:**
  For each of the 96 forecast slots:
  1. Predict raw `base_gco2_kwh` from the trained model.
  2. Apply ambient HVAC / data-center cooling efficiency penalty when ambient air temperature exceeds `24.0°C`:
     `cooling_multiplier = 1.0 + max(0.0, temp_2m_c - 24.0) * 0.012`
     `predicted_gco2_kwh = round(base_gco2_kwh * cooling_multiplier, 2)`
  3. Compute `renewable_score` (`0` to `100`):
     `renewable_score = round(clip((520.0 - predicted_gco2_kwh) / (520.0 - 110.0) * 100.0, 0.0, 100.0), 1)`

### Module 5: `wattwindow/telemetry.py` (Hardware Power Telemetry)
- Context manager / wrapper `run_with_telemetry(command: str) -> TelemetryResult`:
  - Launches subprocess (`subprocess.Popen(command, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)`).
  - Spawns a background sampler thread polling every `0.25s` until process exit:
    - Attempts `nvidia-smi --query-gpu=power.draw --format=csv,noheader,nounits` (cached check on first call so missing GPU doesn't slow down polling).
    - Reads `psutil.cpu_percent(interval=None)` and computes CPU power: `IDLE_BASE_WATTS + (cpu_pct / 100.0) * CPU_TDP_WATTS`.
    - Total instantaneous watts = `cpu_watts + gpu_watts`.
  - Integrates `watts * delta_seconds / 3600.0` to obtain `actual_wh`.
  - Applies a realistic floor `max(actual_wh, 0.12)` for sub-5-second demo commands so receipts never round to `0.00 Wh`.
  - Returns `{ "returncode": int, "stdout_tail": str[-2000:], "actual_wh": float, "avg_watts": float, "duration_sec": float }`.

### Module 6: `wattwindow/scheduler.py` (Optimal Window Selection & Impact Receipt)
- **`find_optimal_slot(slots, deadline_iso)`:**
  - Slot 0 represents immediate execution (`baseline_gco2_kwh = slots[0]["predicted_gco2_kwh"]`).
  - Filters `slots` where `slot["timestamp"] <= deadline_iso` (ensuring at least Slot 0 is included).
  - Picks the slot minimizing `predicted_gco2_kwh` (`best_slot`).
- **`schedule_and_maybe_run(command, deadline_iso, lat, lon, fast_forward=False)`:**
  - Inserts job into SQLite with `status="QUEUED"`.
  - If `fast_forward=True`:
    - Updates status to `"RUNNING"`, sleeps `2.5` seconds (simulating waiting until `best_slot["timestamp"]`), runs `run_with_telemetry(command)`, computes:
      - `baseline_gco2_total = round((actual_wh / 1000.0) * baseline_gco2_kwh, 4)`
      - `actual_gco2_total = round((actual_wh / 1000.0) * scheduled_gco2_kwh, 4)`
      - `saved_gco2_total = round(max(0.0, baseline_gco2_total - actual_gco2_total), 4)`
      - `percent_reduction = round((saved_gco2_total / baseline_gco2_total * 100.0) if baseline_gco2_total > 0 else 0.0, 2)`
    - Updates job to `"COMPLETED"` (or `"FAILED"` if `returncode != 0`) and returns the full job dict.
  - Also starts a lightweight daemon worker thread inside FastAPI startup that polls `QUEUED` jobs every 10 seconds and executes any job whose `scheduled_start_iso <= now_utc`.

### Module 7: `wattwindow/cli/main.py` (Typer + Rich CLI)
- `wattwindow train-model`: Runs chronological training, prints MAE, R², train/test sizes.
- `wattwindow run --by "08:00" [--lat 29.69] [--lon -95.88] [--fast-forward] <command...>`:
  - Parses `--by` (supports `"HH:MM"` 24-hour clock for next occurrence or ISO timestamp, plus `--hours 8` option).
  - Displays a Rich progress spinner during `--fast-forward` wait and prints a bordered **WattWindow Impact Receipt** panel showing:
    - Command, Location, Data Source (`LIVE METEOMATICS` vs `CACHED ERCOT PROFILE`)
    - Immediate Execution Intensity vs. Scheduled Clean Window Intensity (`gCO₂e/kWh`)
    - Measured Hardware Energy (`Wh`), Immediate `gCO₂e`, Optimized `gCO₂e`, **Net `gCO₂e` Avoided**, and **% Reduction**.
- `wattwindow queue`: Rich table of all jobs in SQLite.
- `wattwindow report`: Prints complete Markdown report ready to paste into Devpost (aggregate stats + ML metrics + tools + limitations).

### Module 8: `wattwindow/api/server.py` (Exact Shared FastAPI Contract)
Enable `CORSMiddleware` (`allow_origins=["*"]`, `allow_methods=["*"]`, `allow_headers=["*"]`).
1. `GET /api/forecast?lat=29.69&lon=-95.88`
   Returns:
   ```json
   {
     "meta": {
       "lat": 29.69,
       "lon": -95.88,
       "data_source": "live_meteomatics",
       "model_mae": 10.4,
       "model_r2": 0.94
     },
     "optimal_window": {
       "start": "2026-12-10T18:15:00Z",
       "end": "2026-12-10T18:30:00Z",
       "avg_gco2_kwh": 178.5,
       "immediate_gco2_kwh": 412.3,
       "percent_cleaner": 56.7
     },
     "slots": [
       {
         "timestamp": "2026-12-10T05:30:00Z",
         "global_rad_w": 0.0,
         "wind_speed_100m_ms": 8.9,
         "temp_2m_c": 16.4,
         "predicted_gco2_kwh": 261.2,
         "renewable_score": 63.1
       }
     ]
   }
   ```
2. `GET /api/jobs` -> Returns `Array<Job>` ordered by `created_at DESC`.
3. `POST /api/jobs` -> Body `{ "command": str, "deadline_hours": float = 8.0, "fast_forward": bool = True, "lat": float = 29.69, "lon": float = -95.88 }` -> Schedules & executes (if `fast_forward=True`) and returns `Job`.
4. `GET /api/impact-summary` -> Returns `{ "total_jobs": int, "completed_jobs": int, "total_wh": float, "baseline_gco2_total": float, "actual_gco2_total": float, "saved_gco2_total": float, "avg_percent_reduction": float }`.

---

## 5. `examples/sample_workload.py` & `tests/test_backend.py`
- **`examples/sample_workload.py`:** Performs ~3.5 seconds of real NumPy matrix multiplications (`800x800` float64 eigendecomposition / dot products across 15 iterations) and prints progress lines so CPU utilization visibly spikes during telemetry sampling.
- **`tests/test_backend.py`:** Tests (1) Meteomatics fallback when credentials are missing, (2) chronological ML split & metrics bounds (`r2 > 0.80`), (3) ambient cooling penalty calculation above `24°C`, (4) end-to-end `fast_forward=True` job execution & SQLite persistence, and (5) all 4 FastAPI endpoints via `TestClient`.

---

## 6. Execution Instructions for Claude Code / Codex
1. Generate all files listed in Section 3 with complete, working code (no TODOs or placeholders).
2. Run `pip install -e .` and `pytest -v`.
3. Run `wattwindow run --by "14:00" --fast-forward python examples/sample_workload.py` to seed the database with a real completed Impact Receipt.
4. Start the API server with `uvicorn wattwindow.api.server:app --host 0.0.0.0 --port 8000` and confirm all endpoints respond cleanly.
