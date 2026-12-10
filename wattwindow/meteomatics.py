"""24-hour hyperlocal weather forecast (96 x 15-minute slots) from the Meteomatics REST API,
with a deterministic cached ERCOT coastal-Texas profile as an automatic fallback.

Every slot is ``{"timestamp", "global_rad_w", "wind_speed_100m_ms", "temp_2m_c"}`` with the
timestamp formatted ``YYYY-MM-DDTHH:MM:00Z`` (UTC).
"""

from __future__ import annotations

import logging
import math
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import requests

from . import config

log = logging.getLogger(__name__)

DATA_SOURCE_LIVE = "live_meteomatics"
DATA_SOURCE_OPEN_METEO = "live_open_meteo"
DATA_SOURCE_FALLBACK = "cached_ercot_profile"
LIVE_SOURCES = (DATA_SOURCE_LIVE, DATA_SOURCE_OPEN_METEO)
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

PARAM_KEYS = {
    "global_rad:W": "global_rad_w",
    "wind_speed_100m:ms": "wind_speed_100m_ms",
    "t_2m:C": "temp_2m_c",
}
SLOT_KEYS = ("global_rad_w", "wind_speed_100m_ms", "temp_2m_c")
SLOT_DELTA = timedelta(minutes=config.SLOT_MINUTES)

# Fallback-profile shape constants (local solar time, hours)
SOLAR_PEAK_W = 820.0
SOLAR_PEAK_HOUR = 13.5
SOLAR_DAY_LENGTH_H = 10.5
WIND_MIN_MS, WIND_MAX_MS = 5.5, 11.8
TEMP_MIN_C, TEMP_MAX_C = 16.0, 29.5
TEMP_MIN_HOUR, TEMP_MAX_HOUR = 6.0, 15.0


class MeteomaticsError(RuntimeError):
    """Raised when the live API cannot produce a complete 96-slot forecast."""


# --------------------------------------------------------------------------------------------
# Time helpers
# --------------------------------------------------------------------------------------------
def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def floor_to_slot(dt: datetime) -> datetime:
    """Round a datetime down to the nearest 15-minute mark, in UTC."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    dt = dt.astimezone(timezone.utc)
    return dt.replace(minute=dt.minute - dt.minute % config.SLOT_MINUTES, second=0, microsecond=0)


def iso_z(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(value: str) -> datetime:
    """Parse an ISO-8601 timestamp; naive values are treated as UTC."""
    text = value.strip()
    if text.endswith("Z") or text.endswith("z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


# --------------------------------------------------------------------------------------------
# Live API
# --------------------------------------------------------------------------------------------
def build_url(start: datetime, lat: float, lon: float) -> str:
    start = floor_to_slot(start)
    end = start + SLOT_DELTA * (config.FORECAST_SLOTS - 1)  # +23h45m -> 96 slots
    return (
        f"{config.METEOMATICS_BASE_URL}/{iso_z(start)}--{iso_z(end)}:PT{config.SLOT_MINUTES}M/"
        f"{config.METEOMATICS_PARAMETERS}/{lat:.4f},{lon:.4f}/json"
    )


def parse_payload(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Zip Meteomatics' per-parameter date series into uniform per-timestamp slot dicts."""
    data = payload.get("data")
    if not isinstance(data, list) or not data:
        raise MeteomaticsError("response has no 'data' list")
    by_ts: dict[str, dict[str, Any]] = {}
    for item in data:
        key = PARAM_KEYS.get(item.get("parameter", ""))
        if key is None:
            continue
        dates = item["coordinates"][0]["dates"]
        for point in dates:
            value = point.get("value")
            if value is None:
                raise MeteomaticsError(f"missing value for {key} at {point.get('date')}")
            value = float(value)
            if value <= -999.0:  # Meteomatics' "no data" sentinel
                raise MeteomaticsError(f"no-data sentinel for {key} at {point.get('date')}")
            ts = iso_z(parse_iso(point["date"]))
            by_ts.setdefault(ts, {"timestamp": ts})[key] = value
    slots = [by_ts[ts] for ts in sorted(by_ts)]
    slots = [s for s in slots if all(k in s for k in SLOT_KEYS)]
    if len(slots) != config.FORECAST_SLOTS:
        raise MeteomaticsError(f"expected {config.FORECAST_SLOTS} complete slots, got {len(slots)}")
    for s in slots:
        s["global_rad_w"] = round(max(0.0, s["global_rad_w"]), 2)
        s["wind_speed_100m_ms"] = round(max(0.0, s["wind_speed_100m_ms"]), 2)
        s["temp_2m_c"] = round(s["temp_2m_c"], 2)
    return [{"timestamp": s["timestamp"], **{k: s[k] for k in SLOT_KEYS}} for s in slots]


def fetch_live(lat: float, lon: float, start: datetime, credentials: tuple[str, str]) -> list[dict[str, Any]]:
    url = build_url(start, lat, lon)
    try:
        resp = requests.get(url, auth=credentials, timeout=config.HTTP_TIMEOUT_SEC)
    except requests.RequestException as exc:
        raise MeteomaticsError(f"request failed: {exc.__class__.__name__}") from exc
    if resp.status_code != 200:
        raise MeteomaticsError(f"HTTP {resp.status_code}")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise MeteomaticsError("response was not JSON") from exc
    return parse_payload(payload)


# --------------------------------------------------------------------------------------------
# Open-Meteo (no API key): second live source
# --------------------------------------------------------------------------------------------
def fetch_open_meteo(lat: float, lon: float, start: datetime) -> list[dict[str, Any]]:
    """15-minute shortwave radiation and 2 m temperature, plus hourly 100 m wind interpolated
    linearly onto the 15-minute grid (Open-Meteo has no 15-minute 100 m wind)."""
    start = floor_to_slot(start)
    params = {
        "latitude": f"{lat:.4f}",
        "longitude": f"{lon:.4f}",
        "minutely_15": "shortwave_radiation,temperature_2m",
        "hourly": "wind_speed_100m",
        "wind_speed_unit": "ms",
        "timezone": "GMT",
        "forecast_days": 3,
    }
    try:
        resp = requests.get(OPEN_METEO_URL, params=params, timeout=config.HTTP_TIMEOUT_SEC)
    except requests.RequestException as exc:
        raise MeteomaticsError(f"Open-Meteo request failed: {exc.__class__.__name__}") from exc
    if resp.status_code != 200:
        raise MeteomaticsError(f"Open-Meteo HTTP {resp.status_code}")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise MeteomaticsError("Open-Meteo response was not JSON") from exc
    return parse_open_meteo(payload, start)


def parse_open_meteo(payload: dict[str, Any], start: datetime) -> list[dict[str, Any]]:
    try:
        m15, hourly = payload["minutely_15"], payload["hourly"]
        rad = {iso_z(parse_iso(t)): v for t, v in zip(m15["time"], m15["shortwave_radiation"])}
        temp = {iso_z(parse_iso(t)): v for t, v in zip(m15["time"], m15["temperature_2m"])}
        wind_h = {parse_iso(t): v for t, v in zip(hourly["time"], hourly["wind_speed_100m"]) if v is not None}
    except (KeyError, TypeError) as exc:
        raise MeteomaticsError(f"unexpected Open-Meteo payload ({exc})") from exc
    start = floor_to_slot(start)
    slots = []
    for i in range(config.FORECAST_SLOTS):
        ts = start + SLOT_DELTA * i
        key = iso_z(ts)
        hour0 = ts.replace(minute=0)
        w0, w1 = wind_h.get(hour0), wind_h.get(hour0 + timedelta(hours=1))
        if rad.get(key) is None or temp.get(key) is None or w0 is None:
            raise MeteomaticsError(f"Open-Meteo has no complete data for {key}")
        frac = ts.minute / 60.0
        wind = w0 if w1 is None else w0 + (w1 - w0) * frac
        slots.append({
            "timestamp": key,
            "global_rad_w": round(max(0.0, float(rad[key])), 2),
            "wind_speed_100m_ms": round(max(0.0, float(wind)), 2),
            "temp_2m_c": round(float(temp[key]), 2),
        })
    return slots


# --------------------------------------------------------------------------------------------
# Deterministic fallback: cached ERCOT coastal Texas diurnal profile
# --------------------------------------------------------------------------------------------
def _solar_hour(ts: datetime, lon: float) -> float:
    """Local mean solar time in hours [0, 24)."""
    return (ts.hour + ts.minute / 60.0 + lon / 15.0) % 24.0


def solar_irradiance(hour: float) -> float:
    rise = SOLAR_PEAK_HOUR - SOLAR_DAY_LENGTH_H / 2.0
    if hour <= rise or hour >= rise + SOLAR_DAY_LENGTH_H:
        return 0.0
    return SOLAR_PEAK_W * math.sin(math.pi * (hour - rise) / SOLAR_DAY_LENGTH_H)


def _wind_shape(hour: float) -> float:
    """Unnormalised coastal wind shape: nocturnal low-level jet + late-afternoon sea breeze."""
    sea_breeze_gap = min(abs(hour - 17.5), 24.0 - abs(hour - 17.5))
    return 0.55 * math.cos(2.0 * math.pi * (hour - 2.0) / 24.0) + 0.45 * math.exp(
        -(sea_breeze_gap ** 2) / (2.0 * 2.0 ** 2)
    )


_WIND_GRID = [_wind_shape(h / 4.0) for h in range(96)]
_WIND_LO, _WIND_HI = min(_WIND_GRID), max(_WIND_GRID)


def wind_speed(hour: float) -> float:
    frac = (_wind_shape(hour) - _WIND_LO) / (_WIND_HI - _WIND_LO)
    return WIND_MIN_MS + min(1.0, max(0.0, frac)) * (WIND_MAX_MS - WIND_MIN_MS)


def temperature(hour: float) -> float:
    """Asymmetric diurnal curve: minimum at 06:00, maximum at 15:00 (solar time)."""
    amp = TEMP_MAX_C - TEMP_MIN_C
    if TEMP_MIN_HOUR <= hour < TEMP_MAX_HOUR:
        frac = (hour - TEMP_MIN_HOUR) / (TEMP_MAX_HOUR - TEMP_MIN_HOUR)
        return TEMP_MIN_C + amp * (1.0 - math.cos(math.pi * frac)) / 2.0
    cooling_span = 24.0 - (TEMP_MAX_HOUR - TEMP_MIN_HOUR)
    frac = ((hour - TEMP_MAX_HOUR) % 24.0) / cooling_span
    return TEMP_MAX_C - amp * (1.0 - math.cos(math.pi * frac)) / 2.0


def fallback_profile(lat: float, lon: float, start: datetime) -> list[dict[str, Any]]:
    start = floor_to_slot(start)
    slots = []
    for i in range(config.FORECAST_SLOTS):
        ts = start + SLOT_DELTA * i
        hour = _solar_hour(ts, lon)
        slots.append(
            {
                "timestamp": iso_z(ts),
                "global_rad_w": round(solar_irradiance(hour), 2),
                "wind_speed_100m_ms": round(wind_speed(hour), 2),
                "temp_2m_c": round(temperature(hour), 2),
            }
        )
    return slots


# --------------------------------------------------------------------------------------------
# Public entry point with a small in-memory cache
# --------------------------------------------------------------------------------------------
_cache: dict[tuple[float, float, str], tuple[float, dict[str, Any]]] = {}
_failures: dict[tuple, tuple[float, str]] = {}
_cache_lock = threading.Lock()


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()
        _failures.clear()


def open_meteo_enabled() -> bool:
    return os.getenv("WATTWINDOW_DISABLE_OPEN_METEO", "").strip().lower() not in ("1", "true", "yes")


def _try_source(name: str, loc: tuple[float, float], use_cache: bool, fetch) -> tuple[list | None, str | None]:
    """Run one live source with failure caching. Returns (slots, None) or (None, reason)."""
    mono = time.monotonic()
    with _cache_lock:
        failed = _failures.get((name, *loc))
    if use_cache and failed and mono - failed[0] < config.FAILURE_CACHE_SEC:
        return None, failed[1]
    try:
        slots = fetch()
        with _cache_lock:
            _failures.pop((name, *loc), None)
        return slots, None
    except Exception as exc:  # any failure -> try the next source
        reason = f"{name} unavailable ({exc})"
        log.warning("%s", reason)
        with _cache_lock:
            _failures[(name, *loc)] = (mono, reason)
        return None, reason


def get_weather_forecast(lat: float, lon: float, now: datetime | None = None,
                         use_cache: bool = True) -> dict[str, Any]:
    """Return ``{"data_source", "fallback_reason", "start", "slots"}`` with exactly 96 slots.

    Source order: Meteomatics (if credentials are set) -> Open-Meteo (no key) -> deterministic
    cached ERCOT profile. ``fallback_reason`` explains why earlier sources were skipped.
    """
    start = floor_to_slot(now or utc_now())
    loc = (round(lat, 4), round(lon, 4))
    key = (*loc, iso_z(start))
    mono = time.monotonic()

    if use_cache:
        with _cache_lock:
            hit = _cache.get(key)
            if hit and mono - hit[0] < config.FORECAST_CACHE_SEC:
                return {**hit[1], "slots": [dict(s) for s in hit[1]["slots"]]}

    reasons: list[str] = []
    credentials = config.get_meteomatics_credentials()
    candidates = []
    if credentials is None:
        reasons.append("Meteomatics credentials not set")
    else:
        candidates.append((DATA_SOURCE_LIVE, "Meteomatics", lambda: fetch_live(lat, lon, start, credentials)))
    if open_meteo_enabled():
        candidates.append((DATA_SOURCE_OPEN_METEO, "Open-Meteo", lambda: fetch_open_meteo(lat, lon, start)))

    for source, name, fetch in candidates:
        slots, reason = _try_source(name, loc, use_cache, fetch)
        if slots is not None:
            result = {"data_source": source, "fallback_reason": "; ".join(reasons) or None,
                      "start": iso_z(start), "slots": slots}
            with _cache_lock:
                _cache[key] = (mono, result)
            return {**result, "slots": [dict(s) for s in slots]}
        reasons.append(reason or f"{name} unavailable")

    return {
        "data_source": DATA_SOURCE_FALLBACK,
        "fallback_reason": "; ".join(reasons) or None,
        "start": iso_z(start),
        "slots": fallback_profile(lat, lon, start),
    }
