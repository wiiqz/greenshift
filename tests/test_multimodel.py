"""ECMWF inputs: used when the forecast has them, with a labelled fallback when it does not."""
from datetime import datetime, timezone

import pandas as pd

from wattwindow.carbon import live
from wattwindow.carbon.model import EXTRA, features, has_extra, load
from wattwindow.carbon.regions import ERCOT

NOW = datetime(2026, 11, 18, 14, 7, tzinfo=timezone.utc)


def replay(monkeypatch, drop_ecmwf: bool):
    def weather(region, lat, lon):
        df = load(region)["2026-11-17":"2026-11-21"]
        if drop_ecmwf:
            df = df[[c for c in df.columns if "_ec_" not in c]]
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
    assert fc["meta"]["data_source"] == "live_open_meteo"     # field value unchanged for the dashboard
    assert len(fc["slots"]) == 96


def test_ecmwf_request_failure_returns_none(monkeypatch):
    import httpx

    def down(*a, **k):
        raise httpx.ConnectTimeout("timeout")
    monkeypatch.setattr(live.httpx, "get", down)
    assert live._ecmwf(ERCOT) is None
