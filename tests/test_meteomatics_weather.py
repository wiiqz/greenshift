"""Meteomatics weather client: parsing, alignment, caching and failure handling (no network)."""
from __future__ import annotations

from datetime import datetime, timezone

import httpx
import pandas as pd
import pytest

from wattwindow.carbon import meteomatics_weather as mm
from wattwindow.carbon.model import features
from wattwindow.carbon.regions import ERCOT

PLACES = [("a", 30.0, -97.0), ("b", 31.0, -98.0)]


def payload(places, start: str, hours: int) -> dict:
    """The shape Meteomatics returns: one item per parameter, one coordinate block per place."""
    times = pd.date_range(start, periods=hours, freq="h", tz="UTC")
    data = []
    for param in mm.PARAMETERS:
        coords = []
        for i, (_, lat, lon) in enumerate(places):
            if param.startswith("global_rad"):
                values = [3600.0 * (100 + i)] * hours        # J over the hour -> 100+i W/m^2
            elif param.startswith("wind"):
                values = [float(h + i) for h in range(hours)]
            else:
                values = [20.0 + i] * hours
            coords.append({"lat": lat, "lon": lon, "dates": [
                {"date": t.strftime("%Y-%m-%dT%H:%M:%SZ"), "value": v} for t, v in zip(times, values)]})
        data.append({"parameter": param, "coordinates": coords})
    return {"version": "3.0", "status": "OK", "data": data}


class FakeResponse:
    def __init__(self, status: int, body):
        self.status_code, self._body = status, body
        self.text = body if isinstance(body, str) else "json"

    def json(self):
        if isinstance(self._body, str):
            raise ValueError("not json")
        return self._body


@pytest.fixture
def creds(monkeypatch):
    monkeypatch.setattr(mm, "_credentials", lambda: ("user", "secret"))


def test_url_lists_all_parameters_and_places():
    url = mm.build_url(datetime(2026, 1, 1, tzinfo=timezone.utc),
                       datetime(2026, 1, 2, tzinfo=timezone.utc), PLACES)
    assert url == ("https://api.meteomatics.com/2026-01-01T00:00:00Z--2026-01-02T00:00:00Z:PT1H/"
                   "global_rad_1h:J,wind_speed_100m:ms,t_2m:C/30.0000,-97.0000+31.0000,-98.0000/json")


def test_parse_splits_places_and_converts_radiation():
    df = mm.parse(payload(PLACES, "2026-01-01", 3), PLACES)
    assert set(df.columns) == {"rad_a", "wind_a", "temp_a", "rad_b", "wind_b", "temp_b"}
    assert df["rad_a"].iloc[0] == pytest.approx(100.0)
    assert df["rad_b"].iloc[0] == pytest.approx(101.0)
    assert str(df.index.tz) == "UTC"


def test_missing_values_become_nan():
    body = payload(PLACES, "2026-01-01", 2)
    body["data"][2]["coordinates"][0]["dates"][1]["value"] = -999
    assert pd.isna(mm.parse(body, PLACES)["temp_a"].iloc[1])


def test_align_averages_instantaneous_values_only():
    df = mm.align(mm.parse(payload(PLACES, "2026-01-01", 3), PLACES))
    # wind_a is 0, 1, 2 -> hour-ending averages NaN, 0.5, 1.5; radiation is left as is.
    assert df["wind_a"].iloc[1:].tolist() == [0.5, 1.5]
    assert df["rad_a"].tolist() == [100.0] * 3


def test_wrong_number_of_places_is_rejected():
    with pytest.raises(ValueError):
        mm.parse(payload(PLACES, "2026-01-01", 2), PLACES[:1])


def test_history_columns_feed_the_model(creds, monkeypatch, tmp_path):
    monkeypatch.setattr(mm, "RAW_DIR", tmp_path)
    places = [(s.key, s.lat, s.lon) for s in ERCOT.sites]
    calls = []

    def get(url, auth, timeout):
        calls.append(url)
        start = url.split("/")[3].split("--")[0]
        return FakeResponse(200, payload(places, start, 49))

    monkeypatch.setattr(mm.httpx, "get", get)
    df = mm.history(ERCOT, "2026-01-01", "2026-01-03", chunk_days=1)
    assert len(calls) == 3                          # three 1-day chunks (the first starts an hour early)
    assert df.index.min() == pd.Timestamp("2026-01-01", tz="UTC")
    assert features(df, ERCOT).notna().all().all()

    # Second call is served from the cache: no new requests.
    mm.history(ERCOT, "2026-01-01", "2026-01-03", chunk_days=1)
    assert len(calls) == 3


@pytest.mark.parametrize("status", [401, 403])
def test_rejected_login_raises_without_password(creds, monkeypatch, status):
    monkeypatch.setattr(mm.httpx, "get", lambda *a, **k: FakeResponse(status, "Account expired."))
    with pytest.raises(mm.MeteomaticsUnavailable) as err:
        mm.forecast(PLACES)
    assert "Account expired" in str(err.value) and "secret" not in str(err.value)


def test_rate_limit_retries_then_succeeds(creds, monkeypatch):
    replies = [FakeResponse(429, "slow down"), FakeResponse(200, payload(PLACES, "2026-01-01", 5))]
    monkeypatch.setattr(mm.httpx, "get", lambda *a, **k: replies.pop(0))
    monkeypatch.setattr(mm.time, "sleep", lambda s: None)
    assert mm._get("https://x", 5)["status"] == "OK"


def test_network_error_is_wrapped(creds, monkeypatch):
    def boom(*a, **k):
        raise httpx.ConnectTimeout("timeout")
    monkeypatch.setattr(mm.httpx, "get", boom)
    with pytest.raises(mm.MeteomaticsUnavailable):
        mm.forecast(PLACES)


def test_no_credentials(monkeypatch):
    from wattwindow import config
    monkeypatch.setattr(config, "get_meteomatics_credentials", lambda: None)
    with pytest.raises(mm.MeteomaticsUnavailable):
        mm._credentials()


# --- live forecasting only uses Meteomatics after the comparison says to switch -------------
from wattwindow.carbon import live  # noqa: E402


def test_default_is_open_meteo():
    live.meteomatics_decision.cache_clear()
    assert live.meteomatics_decision() is None          # no metrics_meteomatics.json shipped
    assert live.training_data() == live.TRAINING_DATA


def test_switch_uses_meteomatics_forecast(monkeypatch):
    frame = pd.DataFrame({"rad_here": [1.0]}, index=pd.DatetimeIndex(["2026-12-10T12:00Z"]))
    frame.attrs["data_source"] = live.METEOMATICS_SOURCE
    monkeypatch.setattr(live, "meteomatics_decision", lambda: {"decision": "switch_to_meteomatics"})
    monkeypatch.setattr(live, "_meteomatics_weather", lambda places: frame)
    monkeypatch.setattr(live, "_cache", {})
    got = live._weather(ERCOT, 29.76, -95.37)
    assert got.attrs["data_source"] == "live_meteomatics"
    assert live.training_data() == live.METEOMATICS_TRAINING_DATA


def test_meteomatics_failure_falls_back(monkeypatch):
    def down(places, **k):
        raise mm.MeteomaticsUnavailable("Account expired")
    monkeypatch.setattr(mm, "forecast", down)
    assert live._meteomatics_weather(PLACES) is None
