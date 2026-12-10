"""Grade finished jobs against what the grid actually burned.

A receipt is written the moment a job finishes, so it can only use the forecast. EIA publishes
each hour's real generation a day or two later. Once those hours are in the data, this fills in
the `verified_*` fields from the measured carbon intensity:

* run: the hours the job really ran (its finish time minus its duration, so a job that
  started late is graded on when it actually ran, not on its plan);
* baseline: the same length of time starting when the job was submitted, which is when it
  would have run without WattWindow.

Intensities are time-weighted over every EIA hour each span touches. Demo (fast-forward) jobs
ran at submission, so they have no realised saving to verify and are skipped. A job is graded
again while EIA may still revise its hours.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pandas as pd

from .. import db
from .model import TARGET, load
from .regions import Region, UnsupportedLocation, region_for

HOUR = pd.Timedelta(hours=1)
REVISION_WINDOW = pd.Timedelta(days=3)  # matches refresh.OVERLAP: EIA revises recent hours


def _ts(iso: str) -> pd.Timestamp:
    t = pd.Timestamp(iso)
    return t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC")


def hour_ending(iso: str) -> pd.Timestamp:
    """The EIA hour (labelled by its end, UTC) that contains this moment."""
    return _ts(iso).floor("h") + HOUR


def span_intensity(start: pd.Timestamp, seconds: float, intensity: pd.Series) -> float | None:
    """Time-weighted mean intensity over [start, start + seconds], or None if an hour is missing."""
    end = start + pd.Timedelta(seconds=max(float(seconds), 1.0))
    total = weight = 0.0
    h = start.floor("h") + HOUR
    while h - HOUR < end:
        overlap = (min(end, h) - max(start, h - HOUR)).total_seconds()
        if overlap > 0:
            if h not in intensity.index:
                return None
            total += float(intensity[h]) * overlap
            weight += overlap
        h += HOUR
    return total / weight if weight else None


def run_start(job: dict) -> pd.Timestamp:
    """When the job really started: finish minus runtime, falling back to its planned start."""
    if job.get("completed_at") and job.get("duration_sec"):
        return _ts(job["completed_at"]) - pd.Timedelta(seconds=float(job["duration_sec"]))
    return _ts(job["scheduled_start_iso"])


def grade(job: dict, intensity: pd.Series) -> dict | None:
    """Verified fields for one completed job, or None if it cannot be graded yet (or ever)."""
    if job.get("fast_forward"):
        return None
    seconds = float(job.get("duration_sec") or 1.0)
    base = span_intensity(_ts(job["created_at"]), seconds, intensity)
    run = span_intensity(run_start(job), seconds, intensity)
    if base is None or run is None:
        return None
    kwh = float(job.get("actual_wh") or 0.0) / 1000.0
    return {
        "verified_baseline_gco2_kwh": round(base, 1),
        "verified_gco2_kwh": round(run, 1),
        "verified_saved_gco2_total": round(kwh * (base - run), 6),
        "verified_percent_reduction": round((1 - run / base) * 100, 2) if base > 0 else 0.0,
    }


def _settled(job: dict, data_end: pd.Timestamp) -> bool:
    """Graded already, and its hours are older than EIA's revision window."""
    seconds = pd.Timedelta(seconds=float(job.get("duration_sec") or 0))
    last = max(_ts(job["created_at"]), run_start(job)) + seconds
    return bool(job.get("verified_at")) and last < data_end - REVISION_WINDOW


def verify_jobs(db_path=None, data: dict[str, pd.Series] | None = None) -> list[str]:
    """Grade every completed real job whose hours are published; return the ids whose grade changed.
    `data` maps region key -> intensity series (tests)."""
    changed, cache = [], dict(data or {})
    for job in db.list_jobs(status="COMPLETED", db_path=db_path):
        if job.get("fast_forward"):
            continue
        try:
            region: Region = region_for(job["lat"], job["lon"])
        except UnsupportedLocation:
            continue
        if region.key not in cache:
            cache[region.key] = load(region)[TARGET]
        series = cache[region.key]
        if _settled(job, series.index.max()):
            continue
        fields = grade(job, series)
        if fields and any(job.get(k) != v for k, v in fields.items()):
            fields["verified_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            db.update_job(job["id"], db_path=db_path, **fields)
            changed.append(job["id"])
    return changed


if __name__ == "__main__":
    print(verify_jobs())
