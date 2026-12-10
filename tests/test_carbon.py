"""The real-data carbon model. Weather is replayed from the dataset, so no network is needed."""
from datetime import datetime, timedelta, timezone

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from wattwindow import carbon
from wattwindow.api.server import app
from wattwindow.carbon import live
from wattwindow.carbon.evaluate import TRAIN_END, backtest, evaluate
from wattwindow.carbon.factors import FACTORS
from wattwindow.carbon.model import load
from wattwindow.carbon.regions import ERCOT

NOW = datetime(2026, 11, 18, 14, 7, tzinfo=timezone.utc)
HOUSTON = (29.69, -95.88)


@pytest.fixture
def replay(monkeypatch):
    def weather(region, lat, lon):
        df = load(region)["2026-11-17":"2026-11-21"]
        return df.assign(rad_here=df.rad_houston, wind_here=df.wind_houston, temp_here=df.temp_houston)
    monkeypatch.setattr(live, "_weather", weather)


def slots(values, start=NOW.replace(minute=0)):
    return [{"timestamp": live._iso(start + timedelta(minutes=15 * i)), "predicted_gco2_kwh": v}
            for i, v in enumerate(values)]


def test_intensity_is_the_generation_weighted_mix():
    df = load(ERCOT)
    fuels = list(FACTORS)
    expected = sum(df[f] * FACTORS[f] for f in fuels) / df[fuels].sum(axis=1)
    assert np.allclose(df.gco2_kwh, expected, atol=0.02)
    assert df.index.is_monotonic_increasing and df.index.is_unique


def test_published_metrics_can_be_reproduced():
    result, published = evaluate(), live.metrics()
    assert result["mae"] == pytest.approx(published["mae"], abs=0.5)
    assert result["r2"] == pytest.approx(published["r2"], abs=0.01)
    assert result["backtest"]["24h"]["percent_saved"] == pytest.approx(
        published["backtest"]["24h"]["percent_saved"], abs=0.5)
    assert published["train"]["to"] < str(TRAIN_END) <= published["test"]["from"]


def test_backtest_scores_choices_with_actual_values():
    import pandas as pd
    index = pd.date_range("2026-07-01", periods=3, freq="h", tz="UTC")
    actual = pd.Series([300.0, 200.0, 400.0], index)
    wrong_forecast = pd.Series([300.0, 350.0, 250.0], index)
    r = backtest(actual, wrong_forecast, hours=2)
    assert r["jobs"] == 2
    assert r["run_now_gco2_kwh"] == 250.0      # (300 + 200) / 2
    assert r["scheduled_gco2_kwh"] == 350.0    # stays at 300, then moves into the 400 hour
    assert r["percent_of_jobs_made_dirtier"] == 50.0


def test_window_finishes_by_the_deadline():
    s = slots([300] * 8 + [250] * 4 + [100] * 4)
    assert live.choose_window(s, deadline_hours=3).scheduled_gco2_kwh == 250
    assert live.choose_window(s, deadline_hours=4).scheduled_gco2_kwh == 100
    short = live.choose_window(s, deadline_hours=0.25)
    assert short.percent_cleaner == 0 and short.start == NOW.replace(minute=0)


def test_forecast_response(replay):
    f = carbon.build_forecast(*HOUSTON, now=NOW)
    assert len(f["slots"]) == 96
    assert f["slots"][0]["timestamp"] == "2026-11-18T14:00:00Z"
    assert f["meta"]["model_training_data"] == "eia930_ercot_2024_2026"
    w = f["optimal_window"]
    assert w["avg_gco2_kwh"] <= w["immediate_gco2_kwh"]
    assert all(0 <= s["renewable_score"] <= 100 for s in f["slots"])


def test_outside_ercot_is_refused():
    for place in ((37.77, -122.42), (30.08, -94.10), (31.76, -106.49)):  # SF, Beaumont, El Paso
        with pytest.raises(carbon.UnsupportedLocation):
            carbon.plan_window(*place, deadline_hours=8)
    assert TestClient(app).get("/api/forecast", params={"lat": 37.77, "lon": -122.42}).status_code == 422


def test_weather_failure_is_reported(monkeypatch):
    def down(*args, **kwargs):
        raise httpx.ConnectError("no route")
    monkeypatch.setattr(live.httpx, "get", down)
    monkeypatch.setattr(live, "_cache", {})
    with pytest.raises(carbon.WeatherUnavailable):
        carbon.build_forecast(*HOUSTON)


def test_job_is_scheduled_in_the_window_the_forecast_shows(replay, tmp_path, monkeypatch):
    from wattwindow import scheduler
    monkeypatch.setenv("WATTWINDOW_DB_PATH", str(tmp_path / "jobs.db"))
    window = carbon.build_forecast(*HOUSTON, now=NOW)["optimal_window"]
    job = scheduler.schedule_job("echo hi", live._iso(NOW + timedelta(hours=24)), *HOUSTON, now=NOW)
    assert job["scheduled_start_iso"] == window["start"]
    assert job["scheduled_gco2_kwh"] == window["avg_gco2_kwh"]


def test_a_small_forecast_gain_does_not_move_the_job():
    # 8 g/kWh cleaner later is inside forecast error: run now. 40 g/kWh cleaner: wait.
    small = live.choose_window(slots([300] * 8 + [292] * 8), deadline_hours=4)
    assert small.start == NOW.replace(minute=0) and small.percent_cleaner == 0
    big = live.choose_window(slots([300] * 8 + [260] * 8), deadline_hours=4)
    assert big.scheduled_gco2_kwh == 260


def test_backtest_margin_keeps_jobs_in_place_when_the_gain_is_small():
    import pandas as pd
    index = pd.date_range("2026-06-01", periods=3, freq="h", tz="UTC")
    actual = pd.Series([300.0, 400.0, 200.0], index)
    forecast = pd.Series([300.0, 295.0, 250.0], index)
    moved = backtest(actual, forecast, hours=2)                 # chases a 5 g/kWh "gain"
    kept = backtest(actual, forecast, hours=2, margin=12.0)
    assert moved["percent_of_jobs_made_dirtier"] == 50.0
    assert kept["percent_of_jobs_made_dirtier"] == 0.0
