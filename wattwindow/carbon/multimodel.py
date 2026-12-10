"""Extra weather models as model inputs: day-ahead forecasts from ECMWF and DWD ICON.

    python -m wattwindow.carbon.multimodel fetch      # archived forecasts, ~16 requests, cached
    python -m wattwindow.carbon.multimodel build      # writes data/carbon/ercot_ecmwf.csv.gz
    python -m wattwindow.carbon.multimodel evaluate   # same split and PARAMS as evaluate.py

The current model sees one forecast (Open-Meteo's default blend for the U.S.). Different weather
models miss in different ways, so giving the carbon model ECMWF and ICON forecasts as well, for
the same sites and the same "issued a day earlier" lead time, may reduce its error. All of it is
free (Open-Meteo Previous Runs API, CC BY 4.0) and is available live for the same models.

It replaces nothing unless it beats the current model on the same test months.
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx
import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score

from .dataset import OUT, RAW, START, VARS, WEATHER_URL
from .evaluate import DEADLINES, TEST_END, TRAIN_END, backtest
from .model import PARAMS, TARGET, features, load
from .regions import ERCOT, Region

MODELS = {"ecmwf_ifs025": "ec", "icon_seamless": "icon"}
CACHE = RAW / "open_meteo_models"


def fetch(region: Region, end: str, models: dict[str, str] = MODELS, start: str = START) -> pd.DataFrame:
    """Day-ahead forecasts per site and model, columns like `wind_ec_<site>`, hour-ending UTC."""
    CACHE.mkdir(parents=True, exist_ok=True)
    columns = {}
    for model, tag in models.items():
        for site in region.sites:
            path = CACHE / f"{region.key}_{model}_{site.key}_{start}_{end}.json"
            if path.exists():
                hourly = json.loads(path.read_text())
            else:
                params = {
                    "latitude": site.lat, "longitude": site.lon, "start_date": start, "end_date": end,
                    "hourly": ",".join(f"{v}_previous_day1" for v in VARS), "wind_speed_unit": "ms",
                    "models": model,
                }
                for _ in range(4):
                    r = httpx.get(WEATHER_URL, params=params, timeout=180)
                    if r.status_code != 429:
                        break
                    time.sleep(65)
                r.raise_for_status()
                hourly = r.json()["hourly"]
                path.write_text(json.dumps(hourly))
                print(f"  {model}/{site.key}: {len(hourly['time'])} hours")
                time.sleep(8)
            index = pd.to_datetime(hourly["time"], utc=True)
            for var, short in VARS.items():
                s = pd.Series(hourly[f"{var}_previous_day1"], index=index, dtype=float)
                columns[f"{short}_{tag}_{site.key}"] = s if short == "rad" else (s + s.shift(1)) / 2
    return pd.DataFrame(columns)


def multi_features(df: pd.DataFrame, region: Region, tags=tuple(MODELS.values())) -> pd.DataFrame:
    return features(df, region, tuple(tags))


def build(region: Region = ERCOT) -> Path:
    """Write the ECMWF columns the live model trains on to `<region>_ecmwf.csv.gz`."""
    base = pd.read_csv(OUT / f"{region.key}.csv.gz", index_col="hour_end_utc")
    end = str(pd.to_datetime(base.index, utc=True).max().date())
    ec = fetch(region, end, models={"ecmwf_ifs025": "ec"})
    ec.index.name = "hour_end_utc"
    ec = ec[ec.index.isin(pd.to_datetime(base.index, utc=True))]
    path = OUT / f"{region.key}_ecmwf.csv.gz"
    ec.round(2).to_csv(path, compression={"method": "gzip", "mtime": 0}, lineterminator="\n")
    print(f"  {len(ec)} hours of ECMWF forecasts -> {path}")
    return path


def evaluate(region: Region = ERCOT) -> dict:
    from sklearn.ensemble import HistGradientBoostingRegressor

    base = load(region)
    base = base[base.index <= TEST_END]
    base = base[[c for c in base.columns if not any(f"_{t}_" in c for t in MODELS.values())]]
    extra = fetch(region, end=str(base.index.max().date()))
    data = base.join(extra, how="inner").dropna()
    train, test = data[data.index < TRAIN_END], data[data.index >= TRAIN_END]
    actual = test[TARGET]
    out = {"shared_hours": len(data), "test_hours": len(test)}
    variants = {"current": ()} | {f"plus_{t}": (t,) for t in MODELS.values()} | {
        "plus_all": tuple(MODELS.values())}
    for name, tags in variants.items():
        model = HistGradientBoostingRegressor(random_state=7, **PARAMS)
        model.fit(multi_features(train, region, tags), train[TARGET])
        pred = pd.Series(model.predict(multi_features(test, region, tags)), index=test.index)
        out[name] = {
            "mae": round(mean_absolute_error(actual, pred), 1),
            "r2": round(r2_score(actual, pred), 3),
            "bias": round(float((pred - actual).mean()), 1),
            "backtest": {f"{h}h": backtest(actual, pred, h) for h in DEADLINES},
        }
    return out


if __name__ == "__main__":
    if sys.argv[1:2] == ["build"]:
        build()
    elif sys.argv[1:2] == ["fetch"]:
        df = load(ERCOT)
        print(fetch(ERCOT, end=str(df.index.max().date())).describe().T[["count", "mean"]])
    else:
        result = evaluate()
        (OUT / "metrics_multimodel.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result, indent=2))
