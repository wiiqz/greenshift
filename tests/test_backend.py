"""End-to-end tests: Meteomatics fallback, chronological ML split, cooling penalty, scheduler,
SQLite persistence, worker, CLI and all FastAPI endpoints."""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone

import pytest

from wattwindow import carbon, config, db, meteomatics, ml_forecaster, scheduler, telemetry

PY_OK = 'python -c "print(\'hello from wattwindow\')"'
PY_FAIL = 'python -c "import sys; print(\'boom\'); sys.exit(3)"'


@pytest.fixture(scope="session")
def model_dir(tmp_path_factory):
    path = tmp_path_factory.mktemp("models")
    ml_forecaster.train_and_save(path)
    return path


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, model_dir, monkeypatch):
    monkeypatch.setenv("WATTWINDOW_DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("WATTWINDOW_MODEL_DIR", str(model_dir))
    monkeypatch.setenv("METEOMATICS_USER", "")
    monkeypatch.setenv("METEOMATICS_PASS", "")
    monkeypatch.setenv("WATTWINDOW_DISABLE_OPEN_METEO", "1")  # keep tests offline and deterministic
    monkeypatch.setattr(scheduler, "FAST_FORWARD_WAIT_SEC", 0.05)
    # No network in tests: these cover the synthetic fallback. tests/test_carbon.py covers the real model.
    def offline(*args):
        raise carbon.WeatherUnavailable("offline in tests")
    monkeypatch.setattr(carbon.live, "_weather", offline)
    meteomatics.clear_cache()
    yield
    meteomatics.clear_cache()


# 1. Meteomatics fallback ---------------------------------------------------------------------
def test_fallback_when_credentials_missing():
    fc = meteomatics.get_weather_forecast(29.69, -95.88)
    assert fc["data_source"] == "cached_ercot_profile"
    assert "not set" in fc["fallback_reason"]
    slots = fc["slots"]
    assert len(slots) == 96
    ts = [meteomatics.parse_iso(s["timestamp"]) for s in slots]
    assert all(b - a == timedelta(minutes=15) for a, b in zip(ts, ts[1:]))
    assert ts[0].minute % 15 == 0 and ts[0].second == 0
    rad = [s["global_rad_w"] for s in slots]
    wind = [s["wind_speed_100m_ms"] for s in slots]
    temp = [s["temp_2m_c"] for s in slots]
    assert min(rad) == 0.0 and 780 <= max(rad) <= 821
    assert 5.5 <= min(wind) and max(wind) <= 11.8 and max(wind) - min(wind) > 5
    assert 15.9 <= min(temp) and max(temp) <= 29.6 and max(temp) - min(temp) > 12


def test_fallback_on_http_error(monkeypatch):
    monkeypatch.setenv("METEOMATICS_USER", "someone")
    monkeypatch.setenv("METEOMATICS_PASS", "wrong")

    class Resp:
        status_code = 401

        def json(self):
            return {}

    monkeypatch.setattr(meteomatics.requests, "get", lambda *a, **k: Resp())
    fc = meteomatics.get_weather_forecast(29.69, -95.88)
    assert fc["data_source"] == "cached_ercot_profile"
    assert "HTTP 401" in fc["fallback_reason"]


def test_open_meteo_source_and_interpolation(monkeypatch):
    start = datetime(2026, 12, 10, 5, 30, tzinfo=timezone.utc)
    t0 = datetime(2026, 12, 10, 0, 0, tzinfo=timezone.utc)
    m15 = [t0 + timedelta(minutes=15 * i) for i in range(288)]
    hours = [t0 + timedelta(hours=i) for i in range(72)]
    payload = {
        "minutely_15": {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in m15],
                        "shortwave_radiation": [100.0] * 288, "temperature_2m": [20.0] * 288},
        "hourly": {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in hours],
                   "wind_speed_100m": [float(i) for i in range(72)]},
    }

    class Resp:
        status_code = 200

        def json(self):
            return payload

    monkeypatch.setenv("WATTWINDOW_DISABLE_OPEN_METEO", "")
    monkeypatch.setattr(meteomatics.requests, "get", lambda *a, **k: Resp())
    fc = meteomatics.get_weather_forecast(29.69, -95.88, now=start)
    assert fc["data_source"] == "live_open_meteo"
    assert "credentials not set" in fc["fallback_reason"]
    assert len(fc["slots"]) == 96
    first = fc["slots"][0]
    assert first["timestamp"] == "2026-12-10T05:30:00Z"
    assert first["wind_speed_100m_ms"] == 5.5  # halfway between 05:00 (5.0) and 06:00 (6.0)
    assert first["global_rad_w"] == 100.0 and first["temp_2m_c"] == 20.0


def test_all_live_sources_failing_falls_back(monkeypatch):
    monkeypatch.setenv("METEOMATICS_USER", "u")
    monkeypatch.setenv("METEOMATICS_PASS", "p")
    monkeypatch.setenv("WATTWINDOW_DISABLE_OPEN_METEO", "")

    def boom(*a, **k):
        raise meteomatics.requests.ConnectionError("offline")

    monkeypatch.setattr(meteomatics.requests, "get", boom)
    fc = meteomatics.get_weather_forecast(29.69, -95.88)
    assert fc["data_source"] == "cached_ercot_profile"
    assert "Meteomatics" in fc["fallback_reason"] and "Open-Meteo" in fc["fallback_reason"]


def test_live_payload_parsing(monkeypatch):
    start = meteomatics.floor_to_slot(datetime(2026, 12, 10, 5, 37, tzinfo=timezone.utc))
    dates = [meteomatics.iso_z(start + timedelta(minutes=15 * i)) for i in range(96)]
    payload = {"data": [
        {"parameter": p, "coordinates": [{"lat": 29.69, "lon": -95.88,
                                          "dates": [{"date": d, "value": v} for d in dates]}]}
        for p, v in (("global_rad:W", 120.5), ("wind_speed_100m:ms", 8.25), ("t_2m:C", 18.0))
    ]}

    class Resp:
        status_code = 200

        def json(self):
            return payload

    seen = {}

    def fake_get(url, auth, timeout):
        seen.update(url=url, auth=auth, timeout=timeout)
        return Resp()

    monkeypatch.setenv("METEOMATICS_USER", "u")
    monkeypatch.setenv("METEOMATICS_PASS", "p")
    monkeypatch.setattr(meteomatics.requests, "get", fake_get)
    fc = meteomatics.get_weather_forecast(29.69, -95.88, now=start)
    assert fc["data_source"] == "live_meteomatics"
    assert len(fc["slots"]) == 96
    assert fc["slots"][0] == {"timestamp": "2026-12-10T05:30:00Z", "global_rad_w": 120.5,
                              "wind_speed_100m_ms": 8.25, "temp_2m_c": 18.0}
    assert "2026-12-10T05:30:00Z--2026-12-11T05:15:00Z:PT15M" in seen["url"]
    assert "global_rad:W,wind_speed_100m:ms,t_2m:C" in seen["url"]
    assert seen["auth"] == ("u", "p") and seen["timeout"] == 8


# 2. Chronological ML split & metrics --------------------------------------------------------
def test_training_data_shape_and_ranges():
    df = ml_forecaster.generate_training_data()
    assert len(df) == 4320
    assert df["global_rad_w"].between(0, 950).all()
    assert df["wind_speed_100m_ms"].between(2, 16).all()
    assert df["temp_2m_c"].between(5, 38).all()
    assert df["grid_gco2_kwh"].between(85, 650).all()
    assert set(df["is_weekend"].unique()) == {0, 1}


def test_chronological_split_has_no_leakage():
    df = ml_forecaster.generate_training_data()
    train, test = ml_forecaster.chronological_split(df.sample(frac=1.0, random_state=0))
    assert len(train) == int(0.8 * len(df)) and len(test) == len(df) - len(train)
    assert train["timestamp"].max() < test["timestamp"].min()
    assert train["timestamp"].is_monotonic_increasing and test["timestamp"].is_monotonic_increasing


def test_model_metrics(model_dir):
    metrics = json.loads((model_dir / "metrics.json").read_text())
    assert metrics["r2"] > 0.80
    assert 0 < metrics["mae"] < 25
    assert metrics["mae"] < metrics["naive_same_hour_yesterday_mae"]
    assert metrics["train_rows"] == 3456 and metrics["test_rows"] == 864
    assert (model_dir / "carbon_forecaster.joblib").exists()


def test_auto_train_when_model_missing(tmp_path, monkeypatch):
    monkeypatch.setenv("WATTWINDOW_MODEL_DIR", str(tmp_path / "fresh"))
    bundle = ml_forecaster.ensure_model()
    assert (tmp_path / "fresh" / "carbon_forecaster.joblib").exists()
    assert bundle["features"] == ml_forecaster.FEATURES


# 3. Cooling penalty & renewable score -------------------------------------------------------
def test_cooling_penalty():
    assert ml_forecaster.cooling_multiplier(20.0) == 1.0
    assert ml_forecaster.cooling_multiplier(24.0) == 1.0
    assert ml_forecaster.cooling_multiplier(30.0) == pytest.approx(1.072)
    assert ml_forecaster.apply_cooling_penalty(300.0, 30.0) == 321.6
    assert ml_forecaster.apply_cooling_penalty(300.0, 10.0) == 300.0


def test_renewable_score_bounds():
    assert ml_forecaster.renewable_score(110.0) == 100.0
    assert ml_forecaster.renewable_score(520.0) == 0.0
    assert ml_forecaster.renewable_score(50.0) == 100.0
    assert ml_forecaster.renewable_score(700.0) == 0.0
    assert ml_forecaster.renewable_score(315.0) == 50.0


def test_predictions_respond_to_weather():
    ts = "2026-12-09T18:00:00Z"  # Wednesday 12:00 Central
    calm = [{"timestamp": ts, "global_rad_w": 0.0, "wind_speed_100m_ms": 3.0, "temp_2m_c": 20.0}]
    sunny = [{"timestamp": ts, "global_rad_w": 850.0, "wind_speed_100m_ms": 12.0, "temp_2m_c": 20.0}]
    dirty = ml_forecaster.predict_slots(calm)[0]["predicted_gco2_kwh"]
    clean = ml_forecaster.predict_slots(sunny)[0]["predicted_gco2_kwh"]
    assert dirty - clean > 200


# 4. Scheduler, telemetry, SQLite --------------------------------------------------------------
def _slots(values, start="2026-12-10T00:00:00Z"):
    t0 = meteomatics.parse_iso(start)
    return [{"timestamp": meteomatics.iso_z(t0 + timedelta(minutes=15 * i)), "predicted_gco2_kwh": v}
            for i, v in enumerate(values)]


def test_find_optimal_slot_respects_deadline():
    slots = _slots([400, 300, 200, 100])
    pick = scheduler.find_optimal_slot(slots, "2026-12-10T00:30:00Z")
    assert pick["best_slot"]["timestamp"] == "2026-12-10T00:30:00Z"
    assert pick["baseline_gco2_kwh"] == 400 and pick["scheduled_gco2_kwh"] == 200
    assert pick["percent_cleaner"] == 50.0
    # deadline before slot 0 still allows immediate execution
    assert scheduler.find_optimal_slot(slots, "2026-12-09T00:00:00Z")["best_slot"] is slots[0]
    # ties resolve to the earliest slot
    assert scheduler.find_optimal_slot(_slots([300, 100, 100]), "2026-12-11T00:00:00Z")["best_slot"]["timestamp"] \
        == "2026-12-10T00:15:00Z"


def test_compute_impact():
    imp = scheduler.compute_impact(10.0, 400.0, 100.0)
    assert imp == {"baseline_gco2_total": 4.0, "actual_gco2_total": 1.0,
                   "saved_gco2_total": 3.0, "percent_reduction": 75.0}
    assert scheduler.compute_impact(1.0, 0.0, 0.0)["percent_reduction"] == 0.0


def test_telemetry_measures_energy():
    result = telemetry.run_with_telemetry(PY_OK)
    assert result.returncode == 0
    assert "hello from wattwindow" in result.stdout_tail
    assert result.actual_wh > 0
    assert result.energy_method in ("measured", "estimated")
    assert result.energy_method == ("measured" if result.gpu_detected else "estimated")
    assert result.duration_sec > 0 and result.avg_watts >= config.IDLE_BASE_WATTS * 0.5


def test_fast_forward_job_end_to_end():
    deadline = meteomatics.iso_z(datetime.now(timezone.utc) + timedelta(hours=12))
    job = scheduler.schedule_and_maybe_run(PY_OK, deadline, 29.69, -95.88, fast_forward=True)
    assert job["status"] == "COMPLETED"
    assert job["actual_wh"] > 0
    assert job["fast_forward"] == 1 and job["energy_method"] in ("measured", "estimated")
    assert job["data_source"] == "cached_ercot_profile"
    assert job["duration_sec"] > 0 and job["avg_watts"] > 0
    assert job["scheduled_gco2_kwh"] <= job["baseline_gco2_kwh"]
    expected = scheduler.compute_impact(job["actual_wh"], job["baseline_gco2_kwh"], job["scheduled_gco2_kwh"])
    for key, value in expected.items():
        assert job[key] == pytest.approx(value)
    assert job["scheduled_start_iso"] <= deadline
    stored = db.get_job(job["id"])
    assert stored["status"] == "COMPLETED" and stored["completed_at"]
    assert "hello from wattwindow" in stored["stdout_tail"]
    with db.connect() as conn:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"


def test_failed_command_marks_failed():
    deadline = meteomatics.iso_z(datetime.now(timezone.utc) + timedelta(hours=2))
    job = scheduler.schedule_and_maybe_run(PY_FAIL, deadline, 29.69, -95.88, fast_forward=True)
    assert job["status"] == "FAILED"
    assert "boom" in job["stdout_tail"]
    assert db.impact_summary()["completed_jobs"] == 0


def test_claim_is_exclusive_and_worker_runs_due_jobs():
    deadline = meteomatics.iso_z(datetime.now(timezone.utc) + timedelta(hours=3))
    job = scheduler.schedule_and_maybe_run(PY_OK, deadline, 29.69, -95.88, fast_forward=False)
    assert job["status"] == "QUEUED"
    worker = scheduler.JobWorker(poll_interval=60)
    far_future = datetime.now(timezone.utc) + timedelta(days=2)
    started = worker.run_due_jobs_once(now=far_future)
    assert started == [job["id"]]
    for _ in range(100):
        if db.get_job(job["id"])["status"] == "COMPLETED":
            break
        import time

        time.sleep(0.1)
    assert db.get_job(job["id"])["status"] == "COMPLETED"
    assert db.claim_job(job["id"]) is False  # cannot be run twice


def test_late_job_claims_no_saving():
    """If the worker only reaches a job after its window (server was down), no saving is credited."""
    deadline = meteomatics.iso_z(datetime.now(timezone.utc) + timedelta(hours=3))
    job = scheduler.schedule_and_maybe_run(PY_OK, deadline, 29.69, -95.88, fast_forward=False)
    planned = meteomatics.parse_iso(job["scheduled_start_iso"])
    done = scheduler.execute_job(job["id"], now=planned + timedelta(hours=2))
    assert done["status"] == "COMPLETED" and done["actual_wh"] > 0
    assert done["scheduled_gco2_kwh"] == pytest.approx(done["baseline_gco2_kwh"])
    assert done["saved_gco2_total"] == pytest.approx(0) and done["percent_reduction"] == pytest.approx(0)
    assert "No saving is claimed" in done["stdout_tail"]
    assert "hello from wattwindow" in done["stdout_tail"]


def test_on_time_job_keeps_window_intensity():
    deadline = meteomatics.iso_z(datetime.now(timezone.utc) + timedelta(hours=3))
    job = scheduler.schedule_and_maybe_run(PY_OK, deadline, 29.69, -95.88, fast_forward=False)
    planned = meteomatics.parse_iso(job["scheduled_start_iso"])
    done = scheduler.execute_job(job["id"], now=planned + timedelta(minutes=1))
    assert done["scheduled_gco2_kwh"] == pytest.approx(job["scheduled_gco2_kwh"])
    assert "No saving is claimed" not in done["stdout_tail"]


# 5. CLI ---------------------------------------------------------------------------------------
def test_cli_run_queue_report():
    from typer.testing import CliRunner

    from wattwindow.cli.main import app, parse_deadline

    runner = CliRunner()
    res = runner.invoke(app, ["run", "--hours", "6", "--fast-forward", "python", "-c", "print('cli ok')"])
    assert res.exit_code == 0, res.output
    assert "Impact Receipt" in res.output and "CACHED ERCOT PROFILE" in res.output
    assert db.impact_summary()["completed_jobs"] == 1
    assert runner.invoke(app, ["queue"]).exit_code == 0
    rep = runner.invoke(app, ["report"])
    assert rep.exit_code == 0 and "# WattWindow: Impact Report" in rep.output

    now = datetime(2026, 12, 10, 5, 0, tzinfo=timezone.utc)
    assert parse_deadline(None, 3, now) == now + timedelta(hours=3)
    assert parse_deadline("2026-12-10T12:00:00Z", None, now) == datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
    hhmm = parse_deadline("08:00", None, now)
    assert now < hhmm <= now + timedelta(days=1)


# 6. FastAPI -----------------------------------------------------------------------------------
@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from wattwindow.api.server import app

    with TestClient(app) as c:
        yield c


def test_api_forecast(client):
    r = client.get("/api/forecast", params={"lat": 29.69, "lon": -95.88})
    assert r.status_code == 200
    body = r.json()
    meta = body["meta"]
    assert meta["lat"] == 29.69 and meta["lon"] == -95.88
    assert meta["data_source"] == "cached_ercot_profile"
    assert meta["model_r2"] > 0.8 and meta["model_mae"] > 0
    assert meta["model_training_data"] == "synthetic_ercot_like"
    assert len(body["slots"]) == 96
    assert set(body["slots"][0]) == {"timestamp", "global_rad_w", "wind_speed_100m_ms", "temp_2m_c",
                                     "predicted_gco2_kwh", "renewable_score"}
    opt = body["optimal_window"]
    assert opt["avg_gco2_kwh"] == min(s["predicted_gco2_kwh"] for s in body["slots"])
    assert opt["immediate_gco2_kwh"] == body["slots"][0]["predicted_gco2_kwh"]
    assert set(opt) == {"start", "end", "avg_gco2_kwh", "immediate_gco2_kwh", "percent_cleaner"}
    assert client.get("/api/forecast", params={"lat": 200}).status_code == 422


def test_api_jobs_and_summary(client):
    assert client.get("/api/jobs").json() == []
    empty = client.get("/api/impact-summary").json()
    assert empty == {"total_jobs": 0, "completed_jobs": 0, "total_wh": 0.0, "baseline_gco2_total": 0.0,
                     "actual_gco2_total": 0.0, "saved_gco2_total": 0.0, "avg_percent_reduction": 0.0,
                     "verified_jobs": 0, "verified_saved_gco2_total": 0.0}

    r = client.post("/api/jobs", json={"command": PY_OK, "deadline_hours": 8, "fast_forward": True})
    assert r.status_code == 200, r.text
    job = r.json()
    assert job["status"] == "COMPLETED" and job["actual_wh"] > 0
    assert job["fast_forward"] is True and job["energy_method"] in ("measured", "estimated")
    assert job["data_source"] == "cached_ercot_profile"

    r2 = client.post("/api/jobs", json={"command": PY_OK, "deadline_hours": 8, "fast_forward": False})
    assert r2.json()["status"] == "QUEUED" and r2.json()["fast_forward"] is False

    jobs = client.get("/api/jobs").json()
    assert [j["id"] for j in jobs] == [r2.json()["id"], job["id"]]  # created_at DESC
    assert client.get(f"/api/jobs/{job['id']}").json()["id"] == job["id"]
    assert client.get("/api/jobs/nope").status_code == 404

    summary = client.get("/api/impact-summary").json()
    assert summary["total_jobs"] == 2 and summary["completed_jobs"] == 1
    assert summary["saved_gco2_total"] == pytest.approx(job["saved_gco2_total"])
    assert summary["avg_percent_reduction"] == pytest.approx(job["percent_reduction"])

    assert client.post("/api/jobs", json={"command": ""}).status_code == 422
    health = client.get("/api/health").json()
    assert health["worker_alive"] is True
    assert health["model"]["training_data"] == "eia930_ercot_2024_2026"
    assert health["fallback_model"]["training_data"] == "synthetic_ercot_like"


def test_api_cors_allows_dashboard_only(client):
    ok = client.options("/api/jobs", headers={"Origin": "http://localhost:5173",
                                              "Access-Control-Request-Method": "POST"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = client.options("/api/jobs", headers={"Origin": "https://evil.example",
                                               "Access-Control-Request-Method": "POST"})
    assert bad.headers.get("access-control-allow-origin") is None


def test_migration_adds_new_columns_to_old_database(tmp_path, monkeypatch):
    import sqlite3

    old = tmp_path / "old.db"
    conn = sqlite3.connect(old)
    conn.executescript(db.SCHEMA.split("CREATE INDEX")[0].replace(
        ",\n    energy_method TEXT NOT NULL DEFAULT 'estimated',\n    fast_forward INTEGER NOT NULL DEFAULT 0,"
        "\n    data_source TEXT,\n    duration_sec REAL,\n    avg_watts REAL", ""))
    conn.close()
    assert "energy_method" not in {r[1] for r in sqlite3.connect(old).execute("PRAGMA table_info(jobs)")}
    db.init_db(old)
    cols = {r[1] for r in sqlite3.connect(old).execute("PRAGMA table_info(jobs)")}
    assert {"energy_method", "fast_forward", "data_source", "duration_sec", "avg_watts"} <= cols
