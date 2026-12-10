"""Refreshing the training data also refreshes the ECMWF columns the live model uses."""
import pandas as pd

from wattwindow.carbon import dataset, multimodel
from wattwindow.carbon.regions import ERCOT


def test_refresh_rebuilds_ecmwf_for_the_same_hours(monkeypatch, tmp_path):
    hours = pd.date_range("2026-11-01", periods=3, freq="h", tz="UTC")
    mix = pd.DataFrame({"gco2_kwh": [300.0, 310.0, 320.0]}, index=hours)
    weather = pd.DataFrame({"wind_pecos": [5.0, 6.0, 7.0]}, index=hours)
    calls = []
    monkeypatch.setattr(dataset, "OUT", tmp_path)
    monkeypatch.setattr(dataset, "grid_history", lambda region: mix)
    monkeypatch.setattr(dataset, "forecast_weather", lambda region, end: weather)
    monkeypatch.setattr(multimodel, "build", lambda region: calls.append(region))
    dataset.build(ERCOT)
    assert calls == [ERCOT]


def test_meteomatics_build_leaves_ecmwf_alone(monkeypatch, tmp_path):
    import wattwindow.carbon.meteomatics_weather as mw
    hours = pd.date_range("2026-11-01", periods=2, freq="h", tz="UTC")
    calls = []
    monkeypatch.setattr(dataset, "OUT", tmp_path)
    monkeypatch.setattr(dataset, "grid_history", lambda region: pd.DataFrame({"gco2_kwh": [1.0, 2.0]}, index=hours))
    monkeypatch.setattr(mw, "history", lambda region, start, end: pd.DataFrame({"wind_pecos": [1.0, 2.0]}, index=hours))
    monkeypatch.setattr(multimodel, "build", lambda region: calls.append(region))
    dataset.build(ERCOT, weather="meteomatics")
    assert calls == []
