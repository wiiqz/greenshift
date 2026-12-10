"""Grade finished jobs against what the grid actually burned.

A receipt is written the moment a job finishes, so it can only use the forecast. EIA publishes
each hour's real generation a day or two later. Once both hours a receipt depends on are in
the data (when the job was queued, and when it was scheduled to run), this fills in the
`verified_*` fields from the measured carbon intensity of those hours.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pandas as pd

from .. import db
from .model import TARGET, load
from .regions import Region, UnsupportedLocation, region_for


def hour_ending(iso: str) -> pd.Timestamp:
    """The EIA hour (labelled by its end, UTC) that contains this moment."""
    t = pd.Timestamp(iso)
    t = t.tz_localize("UTC") if t.tzinfo is None else t.tz_convert("UTC")
    return t.floor("h") + pd.Timedelta(hours=1)


def grade(job: dict, intensity: pd.Series) -> dict | None:
    """Verified fields for one completed job, or None while EIA has not published its hours."""
    base_hour, run_hour = hour_ending(job["created_at"]), hour_ending(job["scheduled_start_iso"])
    if base_hour not in intensity.index or run_hour not in intensity.index:
        return None
    base, run = float(intensity[base_hour]), float(intensity[run_hour])
    kwh = float(job.get("actual_wh") or 0.0) / 1000.0
    return {
        "verified_baseline_gco2_kwh": round(base, 1),
        "verified_gco2_kwh": round(run, 1),
        "verified_saved_gco2_total": round(kwh * (base - run), 6),
        "verified_percent_reduction": round((1 - run / base) * 100, 2) if base > 0 else 0.0,
        "verified_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def verify_jobs(db_path=None, data: dict[str, pd.Series] | None = None) -> list[str]:
    """Fill in verified fields for every completed, not-yet-verified job whose hours are published.
    Returns the ids it graded. `data` maps region key -> intensity series (tests)."""
    graded, cache = [], dict(data or {})
    for job in db.list_jobs(status="COMPLETED", db_path=db_path):
        if job.get("verified_at"):
            continue
        try:
            region: Region = region_for(job["lat"], job["lon"])
        except UnsupportedLocation:
            continue
        if region.key not in cache:
            cache[region.key] = load(region)[TARGET]
        fields = grade(job, cache[region.key])
        if fields:
            db.update_job(job["id"], db_path=db_path, **fields)
            graded.append(job["id"])
    return graded


if __name__ == "__main__":
    print(verify_jobs())
