"""Weather-to-carbon model: features, fitting and prediction."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
import pandas as pd
from pandas.tseries.holiday import USFederalHolidayCalendar
from sklearn.ensemble import HistGradientBoostingRegressor

from .dataset import dataset_path
from .regions import Region

TARGET = "gco2_kwh"
# Chosen on Dec 2025 - May 2026, before the test period was looked at.
PARAMS = dict(max_iter=700, learning_rate=0.03, max_leaf_nodes=15, min_samples_leaf=40, l2_regularization=1.0)


def load(region: Region, weather: str = "open_meteo") -> pd.DataFrame:
    df = pd.read_csv(dataset_path(region, weather), index_col="hour_end_utc")
    df.index = pd.to_datetime(df.index, utc=True)
    return df


def features(weather: pd.DataFrame, region: Region) -> pd.DataFrame:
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
    return x


def fit(df: pd.DataFrame, region: Region, **overrides) -> HistGradientBoostingRegressor:
    model = HistGradientBoostingRegressor(random_state=7, **{**PARAMS, **overrides})
    return model.fit(features(df, region), df[TARGET])


@lru_cache(maxsize=4)
def trained(region: Region, weather: str = "open_meteo") -> HistGradientBoostingRegressor:
    """The live model, fitted on every hour we have. Takes a few seconds on first use, which
    avoids shipping a pickle that breaks between scikit-learn versions."""
    return fit(load(region, weather), region)
