"""Receipts are graded against the intensity the grid actually had, once EIA publishes it."""
import pandas as pd

from wattwindow import db
from wattwindow.carbon import verify


def _job(**kw):
    job = dict(id="j1", command="echo", deadline_iso="2026-12-10T16:00:00Z",
               scheduled_start_iso="2026-12-10T14:15:00Z", status="COMPLETED", lat=29.69, lon=-95.88,
               baseline_gco2_kwh=345.3, scheduled_gco2_kwh=291.9, actual_wh=1000.0,
               created_at="2026-12-10T13:25:21.862Z", stdout_tail="")
    job.update(kw)
    return job


def _intensity(values: dict):
    return pd.Series({pd.Timestamp(k, tz="UTC"): v for k, v in values.items()})


def test_hour_ending_maps_a_moment_to_its_eia_hour():
    assert verify.hour_ending("2026-12-10T14:15:00Z") == pd.Timestamp("2026-12-10 15:00", tz="UTC")
    assert verify.hour_ending("2026-12-10T14:00:00Z") == pd.Timestamp("2026-12-10 15:00", tz="UTC")


def test_grade_uses_real_intensity_of_both_hours():
    s = _intensity({"2026-12-10 14:00": 400.0, "2026-12-10 15:00": 300.0})
    g = verify.grade(_job(), s)
    assert g["verified_baseline_gco2_kwh"] == 400.0 and g["verified_gco2_kwh"] == 300.0
    assert g["verified_saved_gco2_total"] == 100.0          # 1 kWh x (400 - 300) g
    assert g["verified_percent_reduction"] == 25.0


def test_not_graded_until_eia_publishes_the_hours():
    assert verify.grade(_job(), _intensity({"2026-12-10 14:00": 400.0})) is None


def test_verify_jobs_updates_once_and_counts_in_the_summary(tmp_path):
    path = tmp_path / "w.db"
    db.init_db(path)
    db.insert_job(_job(), db_path=path)
    db.insert_job(_job(id="j2", status="QUEUED"), db_path=path)
    data = {"ercot": _intensity({"2026-12-10 14:00": 400.0, "2026-12-10 15:00": 300.0})}
    assert verify.verify_jobs(db_path=path, data=data) == ["j1"]
    assert verify.verify_jobs(db_path=path, data=data) == []          # already graded
    job = db.get_job("j1", db_path=path)
    assert job["verified_gco2_kwh"] == 300.0 and job["verified_at"]
    summary = db.impact_summary(db_path=path)
    assert summary["verified_jobs"] == 1 and summary["verified_saved_gco2_total"] == 100.0
