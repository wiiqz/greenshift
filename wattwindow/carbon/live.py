"""Turn the current weather forecast into a 24-hour carbon forecast and a clean window."""
from __future__ import annotations

import json
import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import httpx
import numpy as np
import pandas as pd

from .dataset import OUT, VARS
from .model import EXTRA, MOVE_MARGIN, TARGET, has_extra, load, predict, trained
from .regions import Region, region_for

log = logging.getLogger(__name__)

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
SLOT = timedelta(minutes=15)
SLOTS = 96
CACHE_SECONDS = 600
DATA_SOURCE = "live_open_meteo"
TRAINING_DATA = "eia930_ercot_2024_2026"
METEOMATICS_SOURCE = "live_meteomatics"
METEOMATICS_TRAINING_DATA = "eia930_ercot_meteomatics_2024_2026"


class WeatherUnavailable(RuntimeError):
    """The weather service could not be reached or sent something unusable."""


@dataclass(frozen=True)
class Plan:
    start: datetime
    end: datetime
    scheduled_gco2_kwh: float
    baseline_gco2_kwh: float
    percent_cleaner: float


_cache: dict[tuple, tuple[float, pd.DataFrame]] = {}
_lock = threading.Lock()


@lru_cache(maxsize=1)
def meteomatics_decision() -> dict | None:
    """The comparison from `evaluate_meteomatics.py`, only if it said to switch. Without that
    file, or with "keep_open_meteo", everything runs on Open-Meteo exactly as before."""
    path = OUT / "metrics_meteomatics.json"
    if not path.exists():
        return None
    result = json.loads(path.read_text())
    return result if result.get("decision") == "switch_to_meteomatics" else None


def training_data() -> str:
    return METEOMATICS_TRAINING_DATA if meteomatics_decision() else TRAINING_DATA


def _model(region: Region, weather: pd.DataFrame):
    """The ECMWF-augmented model when the ECMWF forecast covers every hour used, else the
    single-forecast one. A Meteomatics-trained model never takes ECMWF inputs: that pairing
    was not evaluated."""
    if meteomatics_decision():
        return trained(region, "meteomatics", ())
    complete = has_extra(weather, region) and bool(weather.filter(like="_ec_").notna().all(axis=None))
    return trained(region, "open_meteo", EXTRA if complete else ())


def _ecmwf(region: Region) -> pd.DataFrame | None:
    """ECMWF IFS forecasts for the region's sites, as `rad_ec_<site>` etc.; None if unavailable."""
    params = {
        "latitude": ",".join(str(s.lat) for s in region.sites),
        "longitude": ",".join(str(s.lon) for s in region.sites),
        "hourly": ",".join(VARS), "wind_speed_unit": "ms", "past_days": 1, "forecast_days": 3,
        "models": "ecmwf_ifs025",
    }
    try:
        r = httpx.get(FORECAST_URL, params=params, timeout=8)
        r.raise_for_status()
        columns = {}
        for site, place in zip(region.sites, r.json(), strict=True):
            hourly = place["hourly"]
            index = pd.to_datetime(hourly["time"], utc=True)
            for var, short in VARS.items():
                v = pd.Series(hourly[var], index=index, dtype=float)
                columns[f"{short}_ec_{site.key}"] = v if short == "rad" else (v + v.shift(1)) / 2
        return pd.DataFrame(columns)
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        log.warning("ECMWF forecast unavailable, using the single-forecast model: %s", exc)
        return None


def _meteomatics_weather(places: list[tuple[str, float, float]]) -> pd.DataFrame | None:
    from .meteomatics_weather import MeteomaticsUnavailable, forecast

    try:
        frame = forecast(places)
    except MeteomaticsUnavailable as exc:
        # The Meteomatics-trained model was scored on Open-Meteo day-ahead forecasts too, so
        # falling back keeps it inside the conditions it was tested on.
        log.warning("Meteomatics forecast failed, using Open-Meteo: %s", exc)
        return None
    frame.attrs["data_source"] = METEOMATICS_SOURCE
    return frame


def _weather(region: Region, lat: float, lon: float) -> pd.DataFrame:
    """Hourly forecast for the region's sites and the user's own location (the `_here` columns)."""
    key = (region.key, round(lat, 2), round(lon, 2))
    with _lock:
        hit = _cache.get(key)
        if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
            return hit[1]
    places = [(s.key, s.lat, s.lon) for s in region.sites] + [("here", key[1], key[2])]
    if meteomatics_decision():
        frame = _meteomatics_weather(places)
        if frame is not None:
            with _lock:
                _cache[key] = (time.monotonic(), frame)
            return frame
    params = {
        "latitude": ",".join(str(p[1]) for p in places),
        "longitude": ",".join(str(p[2]) for p in places),
        "hourly": ",".join(VARS), "wind_speed_unit": "ms", "past_days": 1, "forecast_days": 3,
    }
    try:
        r = httpx.get(FORECAST_URL, params=params, timeout=8)
        r.raise_for_status()
        columns = {}
        for (name, *_), place in zip(places, r.json(), strict=True):
            hourly = place["hourly"]
            index = pd.to_datetime(hourly["time"], utc=True)
            for var, short in VARS.items():
                s = pd.Series(hourly[var], index=index, dtype=float)
                # Same alignment as the training data: every value describes the hour ending here.
                columns[f"{short}_{name}"] = s if short == "rad" else (s + s.shift(1)) / 2
        frame = pd.DataFrame(columns).dropna()
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise WeatherUnavailable(f"Open-Meteo forecast failed: {type(exc).__name__}") from exc
    ec = _ecmwf(region)
    if ec is not None:
        frame = frame.join(ec, how="left")
    with _lock:
        _cache[key] = (time.monotonic(), frame)
    return frame


def reset_caches() -> None:
    """After new data arrives: the renewable score's past-year reference must be re-read."""
    _past_year.cache_clear()


@lru_cache(maxsize=4)
def _past_year(region: Region) -> np.ndarray:
    return np.sort(load(region)[TARGET].iloc[-8760:].to_numpy())


@lru_cache(maxsize=1)
def metrics() -> dict:
    scores = json.loads((OUT / "metrics.json").read_text())
    switch = meteomatics_decision()
    if switch:
        # Live accuracy of the Meteomatics-trained model = its score on day-ahead forecasts.
        live = switch["meteomatics_on_forecasts"]
        scores = {k: v for k, v in scores.items() if k not in (
            "extra_weather_models", "mae_without_extra_weather_models",
            "without_extra_weather_models", "walk_forward_monthly")}  # Open-Meteo-model scores
        scores.update({k: live[k] for k in ("mae", "r2", "bias", "backtest")})
    return scores


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def carbon_slots(lat: float, lon: float, now: datetime | None = None) -> list[dict]:
    """96 quarter-hour slots from now. The model is hourly; slots are interpolated between hours."""
    return _slots(lat, lon, now)[0]


def _slots(lat: float, lon: float, now: datetime | None = None) -> tuple[list[dict], str, bool]:
    region = region_for(lat, lon)
    now = now or datetime.now(timezone.utc)
    start = now.replace(minute=now.minute - now.minute % 15, second=0, microsecond=0)
    weather = _weather(region, lat, lon)
    middles = (weather.index - pd.Timedelta(minutes=30)).as_unit("s").asi8
    starts = [start + SLOT * i for i in range(SLOTS)]
    at = np.array([(t + SLOT / 2).timestamp() for t in starts])
    if at[0] < middles[0] or at[-1] > middles[-1]:
        raise WeatherUnavailable("the weather forecast does not cover the next 24 hours")

    def interp(values) -> np.ndarray:
        return np.interp(at, middles, np.asarray(values, dtype=float))

    # Only the hours the 96 slots interpolate between decide whether the ECMWF model can run.
    used = (middles >= at[0] - 3600) & (middles <= at[-1] + 3600)
    model = _model(region, weather[used])
    carbon = interp(predict(model, weather, region))
    rad, wind, temp = (interp(weather[f"{v}_here"]) for v in ("rad", "wind", "temp"))
    year = _past_year(region)
    # Score: the share of hours in the past year that were dirtier than this one.
    score = 100 * (1 - np.searchsorted(year, carbon) / len(year))
    source = weather.attrs.get("data_source", DATA_SOURCE)
    # ECMWF missing: the single-forecast fallback ran (never the case for the Meteomatics model).
    single = bool(EXTRA) and not getattr(model, "extra", ()) and not meteomatics_decision()
    return [
        {
            "timestamp": _iso(t),
            "global_rad_w": round(float(rad[i]), 1),
            "wind_speed_100m_ms": round(float(wind[i]), 2),
            "temp_2m_c": round(float(temp[i]), 1),
            "predicted_gco2_kwh": round(float(carbon[i]), 1),
            "renewable_score": round(float(score[i]), 1),
        }
        for i, t in enumerate(starts)
    ], source, single


def choose_window(slots: list[dict], deadline_hours: float, duration_minutes: int = 60) -> Plan:
    """The cleanest run of slots that still finishes by the deadline; ties go to the earliest.
    The job stays at "now" unless that run is at least MOVE_MARGIN g/kWh cleaner: smaller
    forecast differences are mostly forecast error (see model.MOVE_MARGIN)."""
    need = max(1, -(-duration_minutes // 15))
    values = np.array([s["predicted_gco2_kwh"] for s in slots])
    averages = np.convolve(values, np.ones(need) / need, mode="valid")
    last_start = int(min(deadline_hours * 4 - need, len(averages) - 1))
    i = int(np.argmin(averages[: max(0, last_start) + 1]))
    if averages[0] - averages[i] < MOVE_MARGIN:
        i = 0
    start = datetime.fromisoformat(slots[i]["timestamp"].replace("Z", "+00:00"))
    now, then = float(averages[0]), float(averages[i])
    return Plan(start, start + SLOT * need, round(then, 1), round(now, 1), round((1 - then / now) * 100, 1))


def plan_window(lat: float, lon: float, deadline_hours: float, duration_minutes: int = 60) -> Plan:
    return choose_window(carbon_slots(lat, lon), deadline_hours, duration_minutes)


def build_forecast(lat: float, lon: float, now: datetime | None = None) -> dict:
    """The GET /api/forecast response."""
    slots, source, single = _slots(lat, lon, now)
    plan, scores = choose_window(slots, deadline_hours=24), metrics()
    if single:  # report the fallback model's own scores, never the ECMWF model's
        fallback = scores.get("without_extra_weather_models") or {
            "mae": scores.get("mae_without_extra_weather_models", scores["mae"])}
        scores = {k: v for k, v in scores.items() if k != "walk_forward_monthly"}
        scores.update(fallback)
    mae = scores["mae"]
    return {
        "meta": {
            "lat": lat,
            "lon": lon,
            "data_source": source,
            "model_mae": mae,
            "model_r2": scores["r2"],
            "model_training_data": training_data(),
            "region": region_for(lat, lon).name,
            "fallback_reason": ("ECMWF forecast unavailable, so the single-forecast model ran "
                                f"(MAE {mae})") if single else None,
            "generated_at": _iso(datetime.now(timezone.utc)),
            "validation": scores,
        },
        "optimal_window": {
            "start": _iso(plan.start),
            "end": _iso(plan.end),
            "avg_gco2_kwh": plan.scheduled_gco2_kwh,
            "immediate_gco2_kwh": plan.baseline_gco2_kwh,
            "percent_cleaner": plan.percent_cleaner,
        },
        "slots": slots,
    }
