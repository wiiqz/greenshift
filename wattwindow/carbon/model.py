"""Weather-to-carbon model: features, fitting and prediction."""
from __future__ import annotations

import threading
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from pandas.tseries.holiday import USFederalHolidayCalendar
from sklearn.ensemble import HistGradientBoostingRegressor

from .dataset import OUT, dataset_path
from .regions import Region

TARGET = "gco2_kwh"
# Extra weather models used as inputs. "ec" = ECMWF IFS day-ahead forecasts (Open-Meteo), added
# 2026-12-10: on June-Dec 2026 it cut MAE from 25.4 to 21.6 (trained once) and 22.6 to 19.9
# (retrained monthly) with no loss of CO2e saved. See `multimodel.py`.
EXTRA = ("ec",)
# Chosen on Dec 2025 - May 2026, before the test period was looked at.
# Only delay a job when the forecast says the later window is at least this much cleaner
# (g CO2e/kWh) than running now. Forecast differences smaller than this are mostly forecast
# error, and acting on them makes jobs dirtier as often as cleaner. Chosen on Jan-May 2026
# (before the test window): the largest margin that kept CO2e saved within 0.05 points at
# every deadline; it cut jobs made dirtier there from 14.3/12.7/10.4/8.6% to 5.1/5.9/5.2/4.9%.
MOVE_MARGIN = 12.0

PARAMS = dict(max_iter=700, learning_rate=0.03, max_leaf_nodes=15, min_samples_leaf=40, l2_regularization=1.0)


def load(region: Region, weather: str = "open_meteo") -> pd.DataFrame:
    df = pd.read_csv(dataset_path(region, weather), index_col="hour_end_utc")
    df.index = pd.to_datetime(df.index, utc=True)
    extra = OUT / f"{region.key}_ecmwf.csv.gz"
    if extra.exists():
        ec = pd.read_csv(extra, index_col="hour_end_utc")
        ec.index = pd.to_datetime(ec.index, utc=True)
        df = df.join(ec, how="left")  # gradient boosting copes with the few missing hours
    return df


def has_extra(weather: pd.DataFrame, region: Region, extra=EXTRA) -> bool:
    cols = [f"{v}_{t}_{s.key}" for t in extra for s in region.sites for v in ("rad", "wind", "temp")]
    return all(c in weather for c in cols) and bool(weather[cols].notna().any(axis=None))


def features(weather: pd.DataFrame, region: Region, extra: tuple[str, ...] = ()) -> pd.DataFrame:
    """Columns of `weather` are rad_/wind_/temp_<site>; the index is the hour end in UTC."""
    x = weather[[f"{v}_{s.key}" for s in region.sites for v in ("rad", "wind", "temp")]].copy()
    for v in ("rad", "wind", "temp"):
        x[f"{v}_mean"] = x[[f"{v}_{s.key}" for s in region.sites]].mean(axis=1)
    local = (weather.index - pd.Timedelta(minutes=30)).tz_convert(region.timezone)
    hour = local.hour + local.minute / 60
    x["hour_sin"], x["hour_cos"] = np.sin(2 * np.pi * hour / 24), np.cos(2 * np.pi * hour / 24)
    x["year_sin"] = np.sin(2 * np.pi * local.day_of_year / 365.25)
    x["year_cos"] = np.cos(2 * np.pi * local.day_of_year / 365.25)
    days = local.tz_localize(None).normalize()
    holidays = USFederalHolidayCalendar().holidays("2024-01-01", "2028-12-31")
    x["day_off"] = ((local.day_of_week >= 5) | days.isin(holidays)).astype(int)
    # Lets the model follow new solar, wind and battery build-out over the years.
    x["years"] = (weather.index - pd.Timestamp("2024-07-01", tz="UTC")).days / 365.25
    for tag in extra:
        for v in ("rad", "wind", "temp"):
            cols = [f"{v}_{tag}_{s.key}" for s in region.sites]
            x[cols] = weather[cols]
            x[f"{v}_{tag}_mean"] = weather[cols].mean(axis=1)
            # How far this weather model disagrees with the default forecast: a hint of uncertainty.
            x[f"{v}_{tag}_diff"] = x[f"{v}_{tag}_mean"] - x[f"{v}_mean"]
    return x


def fit(df: pd.DataFrame, region: Region, extra: tuple[str, ...] = (), **overrides) -> HistGradientBoostingRegressor:
    model = HistGradientBoostingRegressor(random_state=7, **{**PARAMS, **overrides})
    model.extra = extra  # which extra weather models this fit expects at prediction time
    return model.fit(features(df, region, extra), df[TARGET])


def predict(model: HistGradientBoostingRegressor, weather: pd.DataFrame, region: Region):
    return model.predict(features(weather, region, getattr(model, "extra", ())))


_models: dict[tuple, HistGradientBoostingRegressor] = {}
_info: dict[tuple, dict] = {}
_lock = threading.Lock()


def _fit_live(region: Region, weather: str, extra: tuple[str, ...]):
    data = load(region, weather)
    model = fit(data, region, extra)
    info = {"trained_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "trained_through": data.index.max().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "training_hours": len(data)}
    return model, info


def trained(region: Region, weather: str = "open_meteo",
            extra: tuple[str, ...] = ()) -> HistGradientBoostingRegressor:
    """The live model, fitted on every hour we have. Takes a few seconds on first use, which
    avoids shipping a pickle that breaks between scikit-learn versions. `extra=EXTRA` adds the
    ECMWF inputs; without them it is the original single-forecast model, used as the fallback.
    `retrain` replaces it with one fitted on newer data."""
    key = (region, weather, tuple(extra))
    with _lock:
        model = _models.get(key)
    if model is None:
        model, info = _fit_live(region, weather, tuple(extra))
        with _lock:
            model = _models.setdefault(key, model)
            _info.setdefault(key, info)
    return model


def retrain(region: Region, weather: str = "open_meteo") -> dict:
    """Refit every live model of this region on the current data, then swap them in at once.
    Requests keep using the old models until the new ones are ready."""
    with _lock:
        keys = [k for k in _models if k[0] == region and k[1] == weather]
    keys = keys or [(region, weather, tuple(EXTRA)), (region, weather, ())]
    fresh = {k: _fit_live(region, weather, k[2]) for k in keys}
    with _lock:
        for k, (model, info) in fresh.items():
            _models[k], _info[k] = model, info
    return status(region, weather)


def status(region: Region, weather: str = "open_meteo") -> dict:
    """When the live model (with ECMWF inputs) was fitted and the last hour it learned from."""
    with _lock:
        return dict(_info.get((region, weather, tuple(EXTRA))) or {})


def reset() -> None:
    """Forget the fitted models (tests)."""
    with _lock:
        _models.clear()
        _info.clear()
