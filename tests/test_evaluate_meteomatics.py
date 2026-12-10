"""The switch rule: a Meteomatics-trained model only replaces the current one if it wins live."""
from __future__ import annotations

import pandas as pd
import pytest

from wattwindow.carbon import evaluate_meteomatics as em
from wattwindow.carbon.model import load
from wattwindow.carbon.regions import ERCOT

TRAIN_END = pd.Timestamp("2026-07-01", tz="UTC")


@pytest.fixture(scope="module")
def sample():
    df = load(ERCOT)
    return df.loc["2026-03-01":"2026-08-31"]


def test_identical_weather_keeps_the_current_model(sample):
    base = sample[[c for c in sample.columns if "_ec_" not in c]]   # same inputs on both sides
    result = em.compare(base, base, train_end=TRAIN_END, max_iter=40)
    assert result["decision"] == "keep_open_meteo"       # equal MAE is not a win
    assert result["current"]["mae"] == result["meteomatics_on_forecasts"]["mae"]
    assert result["test"]["hours"] == int((sample.index >= TRAIN_END).sum())
    assert set(result["current"]["backtest"]) == {"4h", "8h", "12h", "24h"}


def test_only_shared_hours_are_used(sample):
    result = em.compare(sample.iloc[100:], sample, train_end=TRAIN_END, max_iter=40)
    assert result["shared_hours"] == len(sample) - 100


def _fake(mae, saved):
    return {"mae": mae, "r2": 0.8, "bias": 0.0,
            "backtest": {k: {"percent_saved": saved} for k in ("4h", "8h", "12h", "24h")}}


@pytest.mark.parametrize("live_mae,live_saved,expected", [
    (20.0, 12.0, "switch_to_meteomatics"),   # better on both
    (20.0, 10.0, "keep_open_meteo"),         # lower error but saves less CO2e
    (30.0, 15.0, "keep_open_meteo"),         # saves more but less accurate
])
def test_switch_needs_lower_error_and_no_less_saving(sample, monkeypatch, live_mae, live_saved, expected):
    scores = iter([_fake(25.0, 11.0), _fake(5.0, 30.0), _fake(live_mae, live_saved)])
    monkeypatch.setattr(em, "_score", lambda *a, **k: next(scores))
    monkeypatch.setattr(em, "fit", lambda *a, **k: None)
    assert em.compare(sample, sample, train_end=TRAIN_END)["decision"] == expected


def test_walk_forward_only_uses_earlier_hours(sample, monkeypatch):
    from wattwindow.carbon import evaluate as ev
    seen = []
    real_fit = ev.fit

    def spy(df, region, **k):
        seen.append(df.index.max())
        return real_fit(df, region, max_iter=20)
    monkeypatch.setattr(ev, "fit", spy)
    pred = ev.walk_forward(sample, ERCOT, start=TRAIN_END)
    assert len(pred) == int((sample.index >= TRAIN_END).sum())
    months = pd.date_range(TRAIN_END, sample.index.max(), freq="MS")
    assert len(seen) == len(months)
    assert all(last < month for last, month in zip(seen, months))   # never trained on the future


def test_gate_compares_against_the_live_ecmwf_model(sample, monkeypatch):
    import wattwindow.carbon.evaluate_meteomatics as em
    from wattwindow.carbon.model import EXTRA
    calls = []
    monkeypatch.setattr(em, "fit", lambda df, region, **k: calls.append(k.get("extra", ())))
    monkeypatch.setattr(em, "_score", lambda *a, **k: _fake(20.0, 10.0))
    monkeypatch.setattr(em, "has_extra", lambda df, region: True)
    em.compare(sample, sample)
    assert calls == [EXTRA, ()]   # current = ECMWF model, Meteomatics model = no ECMWF
