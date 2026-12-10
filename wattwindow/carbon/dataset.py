"""Build the training set: what each grid burned every hour, next to the weather that had
been forecast for that hour one day earlier.

    python -m wattwindow.carbon.dataset                 # Open-Meteo day-ahead forecasts
    python -m wattwindow.carbon.dataset --meteomatics   # Meteomatics weather (needs a login)

Grid data: U.S. EIA Hourly Electric Grid Monitor (form EIA-930), public domain.
Weather:   Open-Meteo Previous Runs API, CC BY 4.0. We use the `_previous_day1` series,
           the forecast issued about 24 hours ahead, because that is the kind of input
           the live scheduler gets. Observed weather would make the model look better
           than it is.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

import httpx
import pandas as pd

from .factors import FACTORS
from .regions import REGIONS, Region

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "carbon"

EIA_URL = "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_{}.csv"
EIA_PERIODS = ("2024_Jul_Dec", "2025_Jan_Jun", "2025_Jul_Dec", "2026_Jan_Jun", "2026_Jul_Dec")
WEATHER_URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
START = "2024-07-01"

VARS = {"shortwave_radiation": "rad", "wind_speed_100m": "wind", "temperature_2m": "temp"}

# Batteries, pumped storage and "other" are left out: they move energy in time and EIA
# does not say what charged them.
FUELS = {
    "coal": ("Coal",),
    "gas": ("Natural Gas",),
    "oil": ("All Petroleum Products",),
    "nuclear": ("Nuclear",),
    "hydro": ("Hydropower Excluding Pumped Storage",),
    "solar": ("Solar without Integrated Battery Storage", "Solar with Integrated Battery Storage"),
    "wind": ("Wind without Integrated Battery Storage", "Wind with Integrated Battery Storage"),
    "geothermal": ("Geothermal",),
}


def eia_period(t: pd.Timestamp) -> str:
    """The six-month EIA-930 file that holds hour `t`, e.g. `2026_Jul_Dec`."""
    return f"{t.year}_{'Jan_Jun' if t.month <= 6 else 'Jul_Dec'}"


def eia_file(period: str, update: bool = False) -> Path:
    """Download one six-month EIA-930 file. With `update`, fetch it again only if EIA has
    published a newer copy (EIA appends the latest hours to the current file every day)."""
    RAW.mkdir(parents=True, exist_ok=True)
    path = RAW / f"EIA930_BALANCE_{period}.csv"
    headers = {}
    if path.exists():
        if not update:
            return path
        stamp = time.strftime("%a, %d %b %Y %H:%M:%S GMT", time.gmtime(path.stat().st_mtime))
        headers["If-Modified-Since"] = stamp
    print(f"downloading EIA-930 {period}")
    part = path.with_suffix(".part")
    with httpx.stream("GET", EIA_URL.format(period), headers=headers, timeout=300,
                      follow_redirects=True) as r:
        if r.status_code == 304:
            return path
        r.raise_for_status()
        with part.open("wb") as fh:
            for chunk in r.iter_bytes():
                fh.write(chunk)
    part.replace(path)  # never leave a half-written file where the next run would trust it
    return path


def _eia_files() -> list[Path]:
    return [eia_file(period) for period in EIA_PERIODS]


def grid_history(region: Region, paths: list[Path] | None = None) -> pd.DataFrame:
    """Hourly generation by fuel and its average carbon intensity, indexed by hour end (UTC)."""
    frames = []
    for path in paths if paths is not None else _eia_files():
        df = pd.read_csv(path, low_memory=False, thousands=",")
        frames.append(df[df["Balancing Authority"] == region.eia_code])
    raw = pd.concat(frames)
    index = pd.to_datetime(raw["UTC Time at End of Hour"], format="%m/%d/%Y %I:%M:%S %p", utc=True)

    mix = pd.DataFrame(index=index)
    for fuel, names in FUELS.items():
        cols = [f"Net Generation (MW) from {n}" for n in names]
        values = raw[cols].apply(pd.to_numeric, errors="coerce")
        # Small negative readings are plants drawing station power; count them as zero.
        mix[fuel] = values.sum(axis=1, min_count=1).clip(lower=0).to_numpy()
    mix = mix[~mix.index.duplicated()].sort_index()

    # An hour only counts if the big sources all reported.
    mix = mix.dropna(subset=["gas", "nuclear", "solar", "wind"]).fillna(0.0)
    total = mix.sum(axis=1)
    mix = mix[total > 0.4 * total.median()]
    total = mix.sum(axis=1)
    mix["gco2_kwh"] = sum(mix[f] * FACTORS[f] for f in FUELS) / total
    return mix


def forecast_weather(region: Region, end: str, start: str = START) -> pd.DataFrame:
    """Day-ahead forecasts for each site, aligned to the hour ending at the index."""
    columns = {}
    for site in region.sites:
        params = {
            "latitude": site.lat, "longitude": site.lon, "start_date": start, "end_date": end,
            "hourly": ",".join(f"{v}_previous_day1" for v in VARS), "wind_speed_unit": "ms",
        }
        for attempt in range(4):
            r = httpx.get(WEATHER_URL, params=params, timeout=180)
            if r.status_code != 429:
                break
            time.sleep(65)
        r.raise_for_status()
        hourly = r.json()["hourly"]
        index = pd.to_datetime(hourly["time"], utc=True)
        for var, short in VARS.items():
            s = pd.Series(hourly[f"{var}_previous_day1"], index=index, dtype=float)
            # Radiation is already the mean of the past hour; the others are instantaneous.
            columns[f"{short}_{site.key}"] = s if short == "rad" else (s + s.shift(1)) / 2
        print(f"  weather {region.key}/{site.key}: {len(index)} hours")
        time.sleep(8)
    return pd.DataFrame(columns)


def dataset_path(region: Region, weather: str = "open_meteo") -> Path:
    """`ercot.csv.gz` for the Open-Meteo day-ahead set, `ercot_meteomatics.csv.gz` for Meteomatics."""
    return OUT / (f"{region.key}.csv.gz" if weather == "open_meteo" else f"{region.key}_{weather}.csv.gz")


def build(region: Region, weather: str = "open_meteo") -> Path:
    print(region.name, f"({weather} weather)")
    mix = grid_history(region)
    end = str(mix.index.max().date())
    if weather == "open_meteo":
        frame = forecast_weather(region, end=end)
    elif weather == "meteomatics":
        from .meteomatics_weather import history  # imports this module, so load it lazily

        frame = history(region, START, end)
    else:
        raise ValueError(f"unknown weather source {weather!r}")
    data = frame.join(mix, how="inner").dropna()
    data.index.name = "hour_end_utc"
    OUT.mkdir(parents=True, exist_ok=True)
    path = dataset_path(region, weather)
    data.round(2).to_csv(path, compression={"method": "gzip", "mtime": 0}, lineterminator="\n")
    print(f"  {len(data)} hours, {data.index.min()} to {data.index.max()}, "
          f"mean {data['gco2_kwh'].mean():.0f} gCO2e/kWh, {path.stat().st_size / 1e6:.1f} MB")
    if weather == "open_meteo":
        # The live model also trains on ECMWF forecasts for the same hours; without this the
        # newest hours would have no ECMWF inputs after a refresh.
        from .multimodel import build as build_ecmwf  # imports this module, so load it lazily

        build_ecmwf(region)
    return path


if __name__ == "__main__":
    args = sys.argv[1:]
    source = "meteomatics" if "--meteomatics" in args else "open_meteo"
    for key in [a for a in args if not a.startswith("--")] or REGIONS:
        build(REGIONS[key], weather=source)
