"""Local weather-to-carbon-intensity model (scikit-learn HistGradientBoostingRegressor).

Training data is a physically grounded synthetic ERCOT-like hourly series (180 days). The model
is validated with a strict chronological 80/20 split (no shuffling, no leakage), then used to
predict marginal grid intensity for each 15-minute forecast slot, with an ambient-temperature
cooling-overhead penalty applied on top.
"""

from __future__ import annotations

import json
import math
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, r2_score

from . import config
from .meteomatics import parse_iso

FEATURES = ["hour_sin", "hour_cos", "global_rad_w", "wind_speed_100m_ms", "temp_2m_c", "is_weekend"]
TARGET = "grid_gco2_kwh"
MODEL_FILENAME = "carbon_forecaster.joblib"
METRICS_FILENAME = "metrics.json"

TRAINING_DAYS = 180
TRAINING_START = datetime(2026, 5, 1, 0, 0)  # local (Central) wall-clock time, naive
RANDOM_SEED = 42

# Target equation constants
BASE_INTENSITY = 480.0
SOLAR_COEF = 0.24
WIND_COEF = 14.5
WIND_CAP_MS = 14.0
EVENING_RAMP = 65.0
WEEKEND_DROP = 25.0
NOISE_SIGMA = 12.0
CLIP_LO, CLIP_HI = 85.0, 650.0

# Cooling penalty & renewable score
COOLING_THRESHOLD_C = 24.0
COOLING_RATE_PER_C = 0.012
SCORE_DIRTY, SCORE_CLEAN = 520.0, 110.0


# --------------------------------------------------------------------------------------------
# Synthetic ERCOT training data
# --------------------------------------------------------------------------------------------
def target_intensity(global_rad_w, wind_ms, hour, is_weekend, noise=0.0):
    """Ground-truth equation (vectorised): marginal gCO2e/kWh for ERCOT-like dispatch."""
    hour = np.asarray(hour)
    evening = ((hour >= 17) & (hour < 21)).astype(float)
    y = (
        BASE_INTENSITY
        - SOLAR_COEF * np.asarray(global_rad_w, dtype=float)
        - WIND_COEF * np.minimum(np.asarray(wind_ms, dtype=float), WIND_CAP_MS)
        + EVENING_RAMP * evening
        - WEEKEND_DROP * np.asarray(is_weekend, dtype=float)
        + noise
    )
    return np.clip(y, CLIP_LO, CLIP_HI)


def generate_training_data(days: int = TRAINING_DAYS, seed: int = RANDOM_SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    n = days * 24
    ts = pd.date_range(TRAINING_START, periods=n, freq="h")
    hour = ts.hour.to_numpy()
    hour_f = hour.astype(float)
    doy = ts.day_of_year.to_numpy()
    season = np.cos(2.0 * math.pi * (doy - 172) / 365.0)  # +1 midsummer, -1 midwinter

    # Solar: daylight bell scaled by season and by a daily cloudiness draw with hourly flicker
    day_len = 12.2 + 1.8 * season
    rise = 13.25 - day_len / 2.0
    phase = (hour_f + 0.5 - rise) / day_len
    bell = np.where((phase > 0) & (phase < 1), np.sin(math.pi * np.clip(phase, 0, 1)), 0.0)
    clear_daily = rng.beta(4.0, 1.6, size=days)
    clear = np.repeat(clear_daily, 24) * rng.uniform(0.82, 1.0, size=n)
    peak = 780.0 + 190.0 * season
    global_rad = np.clip(peak * bell * clear, 0.0, 950.0)

    # Wind: AR(1) daily mean (weather systems) + nocturnal jet / sea-breeze diurnal shape
    daily = np.empty(days)
    daily[0] = 8.0
    for d in range(1, days):
        daily[d] = 8.0 + 0.7 * (daily[d - 1] - 8.0) + rng.normal(0.0, 1.6)
    diurnal = 0.55 * np.cos(2 * math.pi * (hour_f - 2.0) / 24.0) + 0.45 * np.exp(
        -np.minimum(np.abs(hour_f - 17.5), 24 - np.abs(hour_f - 17.5)) ** 2 / 8.0
    )
    wind = np.clip(np.repeat(daily, 24) + 3.2 * (diurnal - 0.05) + rng.normal(0.0, 0.9, n), 2.0, 16.0)

    # Temperature: seasonal mean + synoptic anomaly + diurnal swing (min 06:00, max 15:00)
    anomaly = np.repeat(rng.normal(0.0, 3.0, size=days), 24)
    swing = -np.cos(2 * math.pi * (hour_f - 6.0) / 18.0)
    swing = np.where((hour_f >= 6) & (hour_f < 15), swing, np.cos(math.pi * ((hour_f - 15) % 24) / 15.0))
    temp = np.clip(23.0 + 9.5 * season + anomaly + 5.5 * swing + rng.normal(0.0, 0.8, n), 5.0, 38.0)

    is_weekend = np.asarray(ts.day_of_week >= 5, dtype=int)
    noise = rng.normal(0.0, NOISE_SIGMA, size=n)
    y = target_intensity(global_rad, wind, hour, is_weekend, noise)

    return pd.DataFrame(
        {
            "timestamp": ts,
            "hour_sin": np.sin(2 * math.pi * hour_f / 24.0),
            "hour_cos": np.cos(2 * math.pi * hour_f / 24.0),
            "global_rad_w": global_rad,
            "wind_speed_100m_ms": wind,
            "temp_2m_c": temp,
            "is_weekend": is_weekend,
            TARGET: y,
        }
    )


# --------------------------------------------------------------------------------------------
# Training (chronological split)
# --------------------------------------------------------------------------------------------
def chronological_split(df: pd.DataFrame, train_frac: float = 0.8) -> tuple[pd.DataFrame, pd.DataFrame]:
    ordered = df.sort_values("timestamp", kind="mergesort").reset_index(drop=True)
    split = int(train_frac * len(ordered))
    return ordered.iloc[:split], ordered.iloc[split:]


def train_and_save(model_dir: str | Path | None = None) -> dict[str, Any]:
    model_dir = Path(model_dir) if model_dir else config.get_model_dir()
    model_dir.mkdir(parents=True, exist_ok=True)

    df = generate_training_data()
    train, test = chronological_split(df)
    model = HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=6, random_state=42)
    model.fit(train[FEATURES], train[TARGET])
    y_pred = model.predict(test[FEATURES])

    # Naive persistence baseline: "same hour yesterday" (shows the model beats a trivial rule)
    shifted = df.sort_values("timestamp")[TARGET].shift(24).iloc[len(train):]
    naive_mae = float(mean_absolute_error(test[TARGET], shifted.fillna(test[TARGET].mean())))

    metrics = {
        "mae": round(float(mean_absolute_error(test[TARGET], y_pred)), 3),
        "r2": round(float(r2_score(test[TARGET], y_pred)), 4),
        "naive_same_hour_yesterday_mae": round(naive_mae, 3),
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
        "train_start": train["timestamp"].iloc[0].isoformat(),
        "train_end": train["timestamp"].iloc[-1].isoformat(),
        "test_start": test["timestamp"].iloc[0].isoformat(),
        "test_end": test["timestamp"].iloc[-1].isoformat(),
        "split": "chronological 80/20 (no shuffle)",
        "training_data": "synthetic_ercot_like",
        "note": "Scores are measured on synthetic data generated from a known equation; "
                "they show the model recovers that equation, not real-grid forecast accuracy.",
        "model": "HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=6, random_state=42)",
        "features": FEATURES,
        "trained_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    joblib.dump({"model": model, "features": FEATURES, "metrics": metrics}, model_dir / MODEL_FILENAME)
    (model_dir / METRICS_FILENAME).write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    with _model_lock:
        _model_cache.clear()
    return metrics


# --------------------------------------------------------------------------------------------
# Loading (auto-train on first use)
# --------------------------------------------------------------------------------------------
_model_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_model_lock = threading.Lock()


def ensure_model(model_dir: str | Path | None = None) -> dict[str, Any]:
    """Return the model bundle, training and saving it first if the artifact does not exist."""
    model_dir = Path(model_dir) if model_dir else config.get_model_dir()
    path = model_dir / MODEL_FILENAME
    with _model_lock:
        if path.exists():
            mtime = path.stat().st_mtime
            cached = _model_cache.get(str(path))
            if cached and cached[0] == mtime:
                return cached[1]
    if not path.exists():
        train_and_save(model_dir)
    with _model_lock:
        bundle = joblib.load(path)
        _model_cache[str(path)] = (path.stat().st_mtime, bundle)
        return bundle


def get_metrics(model_dir: str | Path | None = None) -> dict[str, Any]:
    model_dir = Path(model_dir) if model_dir else config.get_model_dir()
    metrics_path = model_dir / METRICS_FILENAME
    if not metrics_path.exists() or not (model_dir / MODEL_FILENAME).exists():
        return dict(ensure_model(model_dir)["metrics"])
    return json.loads(metrics_path.read_text(encoding="utf-8"))


# --------------------------------------------------------------------------------------------
# Inference
# --------------------------------------------------------------------------------------------
def cooling_multiplier(temp_2m_c: float) -> float:
    return 1.0 + max(0.0, temp_2m_c - COOLING_THRESHOLD_C) * COOLING_RATE_PER_C


def apply_cooling_penalty(base_gco2_kwh: float, temp_2m_c: float) -> float:
    return round(base_gco2_kwh * cooling_multiplier(temp_2m_c), 2)


def renewable_score(predicted_gco2_kwh: float) -> float:
    raw = (SCORE_DIRTY - predicted_gco2_kwh) / (SCORE_DIRTY - SCORE_CLEAN) * 100.0
    return round(min(100.0, max(0.0, raw)), 1)


def build_features(weather_slots: list[dict[str, Any]], tz_name: str | None = None) -> pd.DataFrame:
    tz = ZoneInfo(tz_name or config.GRID_TIMEZONE)
    rows = []
    for slot in weather_slots:
        local = parse_iso(slot["timestamp"]).astimezone(tz)
        hour = local.hour + local.minute / 60.0
        rows.append(
            {
                "hour_sin": math.sin(2 * math.pi * hour / 24.0),
                "hour_cos": math.cos(2 * math.pi * hour / 24.0),
                "global_rad_w": float(slot["global_rad_w"]),
                "wind_speed_100m_ms": float(slot["wind_speed_100m_ms"]),
                "temp_2m_c": float(slot["temp_2m_c"]),
                "is_weekend": 1 if local.weekday() >= 5 else 0,
            }
        )
    return pd.DataFrame(rows, columns=FEATURES)


def predict_slots(weather_slots: list[dict[str, Any]], tz_name: str | None = None,
                  model_dir: str | Path | None = None) -> list[dict[str, Any]]:
    """Add ``predicted_gco2_kwh`` (cooling-adjusted) and ``renewable_score`` to each slot."""
    if not weather_slots:
        return []
    bundle = ensure_model(model_dir)
    base = bundle["model"].predict(build_features(weather_slots, tz_name))
    out = []
    for slot, raw in zip(weather_slots, base):
        predicted = apply_cooling_penalty(float(raw), float(slot["temp_2m_c"]))
        out.append(
            {
                "timestamp": slot["timestamp"],
                "global_rad_w": round(float(slot["global_rad_w"]), 2),
                "wind_speed_100m_ms": round(float(slot["wind_speed_100m_ms"]), 2),
                "temp_2m_c": round(float(slot["temp_2m_c"]), 2),
                "predicted_gco2_kwh": predicted,
                "renewable_score": renewable_score(predicted),
            }
        )
    return out
