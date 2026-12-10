"""Keep the carbon model current: pull the newest grid hours and the Open-Meteo forecasts that
were issued for them, append them to the training data, and retrain the live model.

    python -m wattwindow.carbon.refresh          # once
    wattwindow refresh                           # the same, from the CLI

The API server also runs this in the background every WATTWINDOW_REFRESH_HOURS (default 24;
0 turns it off). EIA publishes each hour's generation a day or two late, so the newest hours
are always re-read in case EIA revised them.
"""
from __future__ import annotations

import logging
import os
import tempfile
import threading
import time
from datetime import datetime, timezone

import pandas as pd

from . import dataset, model, multimodel
from .regions import ERCOT, Region

log = logging.getLogger(__name__)

OVERLAP = pd.Timedelta(days=3)  # re-read the last days: EIA revises recent hours
_LOCK = threading.Lock()  # one refresh at a time in this process


def _frozen() -> pd.Timestamp:
    """Hours up to here belong to the published test window and are never rewritten."""
    from .evaluate import TEST_END

    return TEST_END


def _ecmwf_path(region: Region):
    return dataset.OUT / f"{region.key}_ecmwf.csv.gz"


def _read(path) -> pd.DataFrame:
    df = pd.read_csv(path, index_col="hour_end_utc")
    df.index = pd.to_datetime(df.index, utc=True)
    return df


def _write(df: pd.DataFrame, path) -> None:
    df.index.name = "hour_end_utc"
    # A unique temp file per writer, so two refreshes (CLI + server) never share one.
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".", suffix=".part")
    os.close(fd)
    part = type(path)(tmp)
    try:
        # "\n" on every OS, so a refresh on Windows does not rewrite every line of the file.
        df.round(2).to_csv(part, compression={"method": "gzip", "mtime": 0}, lineterminator="\n")
        for attempt in range(10):  # Windows refuses the swap while a reader has the file open
            try:
                part.replace(path)  # a reader never sees a half-written file
                return
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(0.5)
    finally:
        part.unlink(missing_ok=True)


def _update(old: pd.DataFrame, new: pd.DataFrame, path) -> None:
    """Write `old` merged with `new`, unless that changes nothing (keeps the file untouched)."""
    merged = _merge(old, new)
    if not merged.round(2).equals(old.round(2)):
        _write(merged, path)


def _merge(old: pd.DataFrame, new: pd.DataFrame) -> pd.DataFrame:
    """`old` with `new` appended; where both have an hour, the newer reading wins, except inside
    the published test window, which stays exactly as evaluated."""
    new = new[new.index > _frozen()]
    return pd.concat([old[~old.index.isin(new.index)], new]).sort_index()


def new_hours(region: Region, since: pd.Timestamp) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Grid mix + day-ahead forecasts (default and ECMWF) for every hour after `since - OVERLAP`."""
    start = since - OVERLAP
    now = pd.Timestamp.now(tz="UTC")
    periods = sorted({dataset.eia_period(start), dataset.eia_period(now)})
    mix = dataset.grid_history(region, [dataset.eia_file(p, update=True) for p in periods])
    mix = mix[mix.index > start]
    if mix.empty:
        return mix, mix
    first, last = str(start.date()), str(mix.index.max().date())
    weather = dataset.forecast_weather(region, end=last, start=first)
    base = weather.join(mix, how="inner").dropna()
    ec = multimodel.fetch(region, last, models={"ecmwf_ifs025": "ec"}, start=first)
    ec = ec[ec.index.isin(base.index)]
    return base, ec


def refresh(region: Region = ERCOT, retrain: bool = True) -> dict:
    """Append the newest hours to the training files and (by default) retrain the live model."""
    with _LOCK:
        return _refresh(region, retrain)


def _refresh(region: Region, retrain: bool) -> dict:
    base_path, ec_path = dataset.dataset_path(region), _ecmwf_path(region)
    old = _read(base_path)
    before = old.index.max()
    base, ec = new_hours(region, before)
    added = int((base.index > before).sum()) if len(base) else 0
    if len(base):
        if ec_path.exists() and len(ec):
            _update(_read(ec_path), ec, ec_path)
        _update(old, base, base_path)
    result = {
        "region": region.name,
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "data_through": (base.index.max() if len(base) else before).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "new_hours": added,
        "rechecked_hours": int(len(base)) - added,
    }
    if retrain and len(base):
        from . import live  # live imports this package's model; load lazily

        live.reset_caches()
        result["model"] = model.retrain(region)
    if len(base):
        from .verify import verify_jobs  # grade finished jobs against the hours EIA just published

        result["receipts_verified"] = len(verify_jobs())
    return result


class Refresher(threading.Thread):
    """Background thread: refresh and retrain every `hours`, starting once at launch."""

    def __init__(self, hours: float, region: Region = ERCOT):
        super().__init__(daemon=True, name="wattwindow-refresh")
        self.hours, self.region = hours, region
        self.last: dict | None = None
        self.error: str | None = None
        self._halt = threading.Event()  # not _stop: threading.Thread uses that name

    def run(self) -> None:
        while not self._halt.is_set():
            try:
                self.last, self.error = refresh(self.region), None
                log.info("carbon data refreshed: %s", self.last)
            except Exception as exc:  # network down, EIA late: keep serving the current model
                self.error = f"{type(exc).__name__}: {exc}"[:300]
                log.warning("carbon data refresh failed: %s", self.error)
            self._halt.wait(self.hours * 3600)

    def stop(self) -> None:
        self._halt.set()

    def summary(self) -> dict:
        return {"every_hours": self.hours, "last": self.last, "last_error": self.error}


def refresh_hours() -> float:
    try:
        return max(0.0, float(os.getenv("WATTWINDOW_REFRESH_HOURS", "24")))
    except ValueError:
        return 24.0


if __name__ == "__main__":
    print(refresh())
