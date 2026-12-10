"""Meteomatics weather for the carbon model: history to train on, forecasts to schedule with.

    python -m wattwindow.carbon.meteomatics_weather check

Returns the same columns as the Open-Meteo path (`rad_<site>`, `wind_<site>`, `temp_<site>`),
indexed by the hour end in UTC, so `model.features()` works unchanged:

- rad:  `global_rad_1h:J` (energy over the past hour) / 3600 = mean W/m^2 over that hour,
        the same meaning as Open-Meteo's `shortwave_radiation`.
- wind: `wind_speed_100m:ms`, instantaneous, averaged with the previous hour.
- temp: `t_2m:C`, instantaneous, averaged with the previous hour.

History requests return Meteomatics' analysis of the weather, not the forecast issued a day
earlier, so a model trained on it must also be scored on forecast inputs before it is trusted
(see `evaluate_meteomatics.py`).

Credentials come from METEOMATICS_USER / METEOMATICS_PASS and are never logged.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable

import httpx
import pandas as pd

from .dataset import RAW
from .regions import REGIONS, Region

BASE_URL = "https://api.meteomatics.com"
PARAMETERS = {"global_rad_1h:J": "rad", "wind_speed_100m:ms": "wind", "t_2m:C": "temp"}
RAW_DIR = RAW / "meteomatics"
CHUNK_DAYS = 92          # one request per ~3 months for all sites at once
TIMEOUT = 120
LIVE_TIMEOUT = 10

Place = tuple[str, float, float]  # (column suffix, lat, lon)


class MeteomaticsUnavailable(RuntimeError):
    """No usable login, or Meteomatics refused or failed the request."""


def _credentials() -> tuple[str, str]:
    from .. import config

    creds = config.get_meteomatics_credentials()
    if not creds:
        raise MeteomaticsUnavailable("METEOMATICS_USER / METEOMATICS_PASS are not set")
    return creds


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_url(start: datetime, end: datetime, places: Iterable[Place]) -> str:
    coords = "+".join(f"{lat:.4f},{lon:.4f}" for _, lat, lon in places)
    return f"{BASE_URL}/{_iso(start)}--{_iso(end)}:PT1H/{','.join(PARAMETERS)}/{coords}/json"


def _get(url: str, timeout: float, retries: int = 3) -> dict:
    auth = _credentials()
    for attempt in range(retries + 1):
        try:
            r = httpx.get(url, auth=auth, timeout=timeout)
        except httpx.HTTPError as exc:
            raise MeteomaticsUnavailable(f"request failed: {type(exc).__name__}") from exc
        if r.status_code == 429 and attempt < retries:
            time.sleep(20 * (attempt + 1))
            continue
        if r.status_code in (401, 403):
            # The body says why (e.g. "Account expired"); it never contains the password.
            raise MeteomaticsUnavailable(f"login rejected ({r.status_code}): {r.text[:120].strip()}")
        if r.status_code != 200:
            raise MeteomaticsUnavailable(f"HTTP {r.status_code}: {r.text[:120].strip()}")
        try:
            return r.json()
        except ValueError as exc:
            raise MeteomaticsUnavailable("response was not JSON") from exc
    raise MeteomaticsUnavailable("rate limited (429) after retries")


def parse(payload: dict, places: list[Place]) -> pd.DataFrame:
    """Raw hourly values per place: rad already in W/m^2, wind and temp not yet averaged."""
    columns: dict[str, pd.Series] = {}
    try:
        for item in payload["data"]:
            short = PARAMETERS[item["parameter"]]
            coords = item["coordinates"]
            if len(coords) != len(places):
                raise ValueError(f"expected {len(places)} locations, got {len(coords)}")
            # Meteomatics answers in the order the locations were requested.
            for (name, _, _), coord in zip(places, coords):
                dates = coord["dates"]
                index = pd.to_datetime([d["date"] for d in dates], utc=True)
                values = pd.Series([d["value"] for d in dates], index=index, dtype=float)
                if short == "rad":
                    values = values / 3600.0
                columns[f"{short}_{name}"] = values
    except (KeyError, TypeError) as exc:
        raise MeteomaticsUnavailable(f"unexpected response shape: {exc}") from exc
    # Meteomatics marks missing values with -999.
    return pd.DataFrame(columns).mask(lambda df: df <= -999)


def align(raw: pd.DataFrame) -> pd.DataFrame:
    """Make every value describe the hour ending at its index, like the training data."""
    out = raw.sort_index()
    out = out[~out.index.duplicated(keep="last")].copy()
    for col in out.columns:
        if not col.startswith("rad_"):
            out[col] = (out[col] + out[col].shift(1)) / 2
    return out


def history(region: Region, start: str | datetime, end: str | datetime,
            chunk_days: int = CHUNK_DAYS, use_cache: bool = True) -> pd.DataFrame:
    """Hourly weather at the region's sites, `start` to `end`, fetched in chunks and cached."""
    places = [(s.key, s.lat, s.lon) for s in region.sites]
    t0 = pd.Timestamp(start, tz="UTC") if not isinstance(start, datetime) else pd.Timestamp(start)
    t1 = pd.Timestamp(end, tz="UTC") if not isinstance(end, datetime) else pd.Timestamp(end)
    t0, t1 = t0.tz_convert("UTC"), t1.tz_convert("UTC")
    # One extra hour in front so the first averaged hour is not lost.
    cursor = t0 - pd.Timedelta(hours=1)
    frames = []
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    while cursor < t1:
        stop = min(cursor + pd.Timedelta(days=chunk_days), t1)
        cache = RAW_DIR / f"{region.key}_{cursor:%Y%m%dT%H}_{stop:%Y%m%dT%H}.json"
        if use_cache and cache.exists():
            payload = json.loads(cache.read_text())
        else:
            payload = _get(build_url(cursor.to_pydatetime(), stop.to_pydatetime(), places), TIMEOUT)
            cache.write_text(json.dumps(payload))
            print(f"  meteomatics {region.key}: {cursor:%Y-%m-%d} to {stop:%Y-%m-%d}")
        frames.append(parse(payload, places))
        cursor = stop
    raw = pd.concat(frames)
    return align(raw).loc[t0:t1].dropna()


def forecast(places: list[Place], now: datetime | None = None, hours: int = 96) -> pd.DataFrame:
    """Hourly forecast from one day back to `hours` - 24 hours ahead (the live window)."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    start = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=25)
    end = start + timedelta(hours=hours + 1)
    payload = _get(build_url(start, end, places), LIVE_TIMEOUT, retries=0)
    return align(parse(payload, places)).dropna()


def check() -> int:
    """Report whether the configured login can fetch data, without printing it."""
    try:
        frame = forecast([("houston", 29.76, -95.37)], hours=24)
    except MeteomaticsUnavailable as exc:
        print(f"Meteomatics unavailable: {exc}")
        return 1
    print(f"Meteomatics OK: {len(frame)} hours, columns {list(frame.columns)}")
    return 0


if __name__ == "__main__":
    if sys.argv[1:2] == ["check"]:
        raise SystemExit(check())
    region = REGIONS[sys.argv[1] if len(sys.argv) > 1 else "ercot"]
    df = history(region, "2024-07-01", datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    print(df.describe().T[["count", "mean", "min", "max"]])
