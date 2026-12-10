"""ECMWF inputs: used when the forecast has them, with a labelled fallback when it does not."""
from datetime import datetime, timezone

import pandas as pd

from wattwindow.carbon import live
from wattwindow.carbon.model import EXTRA, features, has_extra, load
from wattwindow.carbon.regions import ERCOT

NOW = datetime(2026, 11, 18, 14, 7, tzinfo=timezone.utc)


def replay(monkeypatch, drop_ecmwf: bool, gap: bool = False):
    def weather(region, lat, lon):
        df = load(region)["2026-11-17":"2026-11-21"].copy()
        if drop_ecmwf:
            df = df[[c for c in df.columns if "_ec_" not in c]]
        if gap:  # one missing ECMWF hour inside the next 24 h
            df.loc["2026-11-18 20:00":"2026-11-18 20:00", [c for c in df.columns if "_ec_" in c]] = None
        return df.assign(rad_here=df.rad_houston, wind_here=df.wind_houston, temp_here=df.temp_houston)
    monkeypatch.setattr(live, "_weather", weather)


def test_dataset_carries_ecmwf_columns():
    df = load(ERCOT)
    assert EXTRA == ("ec",) and has_extra(df, ERCOT)
    x = features(df.iloc[:50], ERCOT, EXTRA)
    assert {"wind_ec_mean", "wind_ec_diff", "rad_ec_pecos"} <= set(x.columns)
    assert len(features(df.iloc[:50], ERCOT).columns) < len(x.columns)


def test_forecast_uses_ecmwf_model(monkeypatch):
    replay(monkeypatch, drop_ecmwf=False)
    fc = live.build_forecast(29.69, -95.88, now=NOW)
    assert fc["meta"]["fallback_reason"] is None
    assert fc["meta"]["model_mae"] == live.metrics()["mae"]


def test_missing_ecmwf_falls_back_and_says_so(monkeypatch):
    replay(monkeypatch, drop_ecmwf=True)
    fc = live.build_forecast(29.69, -95.88, now=NOW)
    assert "ECMWF forecast unavailable" in fc["meta"]["fallback_reason"]
    assert fc["meta"]["model_mae"] == live.metrics()["mae_without_extra_weather_models"]
    fallback = live.metrics()["without_extra_weather_models"]
    # the whole scorecard is the fallback model's, not a mix of two models
    assert fc["meta"]["model_r2"] == fallback["r2"]
    assert fc["meta"]["validation"]["backtest"] == fallback["backtest"]
    assert "walk_forward_monthly" not in fc["meta"]["validation"]
    assert fc["meta"]["data_source"] == "live_open_meteo"     # field value unchanged for the dashboard
    assert len(fc["slots"]) == 96


def test_ecmwf_request_failure_returns_none(monkeypatch):
    import httpx

    def down(*a, **k):
        raise httpx.ConnectTimeout("timeout")
    monkeypatch.setattr(live.httpx, "get", down)
    assert live._ecmwf(ERCOT) is None


def test_a_gap_in_ecmwf_inside_the_window_falls_back(monkeypatch):
    replay(monkeypatch, drop_ecmwf=False, gap=True)
    fc = live.build_forecast(29.69, -95.88, now=NOW)
    assert "ECMWF forecast unavailable" in fc["meta"]["fallback_reason"]


def test_meteomatics_model_never_takes_ecmwf_inputs(monkeypatch):
    seen = []
    monkeypatch.setattr(live, "meteomatics_decision", lambda: {"decision": "switch_to_meteomatics"})
    monkeypatch.setattr(live, "trained", lambda region, source, extra: seen.append((source, extra)))
    weather = load(ERCOT)["2026-11-17":"2026-11-18"]
    live._model(ERCOT, weather)
    assert seen == [("meteomatics", ())]
