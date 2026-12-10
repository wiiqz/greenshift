"""Optimal clean-window selection, job execution, Impact Receipts and the background worker."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from . import carbon, config, db, meteomatics, ml_forecaster, telemetry
from .meteomatics import iso_z, parse_iso, utc_now

log = logging.getLogger(__name__)

FAST_FORWARD_WAIT_SEC = 2.5
# A queued job that starts later than this after its planned start (for example because the
# server was down) no longer ran in its clean window, so it is credited with no saving.
LATE_GRACE = timedelta(minutes=15)
WORKER_POLL_SEC = 10.0


# --------------------------------------------------------------------------------------------
# Forecast + window selection
# --------------------------------------------------------------------------------------------
def build_forecast(lat: float, lon: float, now: datetime | None = None) -> dict[str, Any]:
    """The GET /api/forecast response.

    Uses the model trained on real ERCOT generation (``wattwindow.carbon``). If its weather service
    is down, falls back to the synthetic model, and ``meta`` says so. Raises ``UnsupportedLocation``
    (a ValueError) outside ERCOT, where neither model would mean anything.
    """
    try:
        return carbon.build_forecast(lat, lon, now=now)
    except carbon.WeatherUnavailable as exc:
        log.warning("real-data carbon model unavailable, using the synthetic one: %s", exc)
        forecast = _synthetic_forecast(lat, lon, now)
        reasons = (str(exc), forecast["meta"].get("fallback_reason"))
        forecast["meta"]["fallback_reason"] = "; ".join(r for r in reasons if r)
        return forecast


def _synthetic_forecast(lat: float, lon: float, now: datetime | None = None) -> dict[str, Any]:
    weather = meteomatics.get_weather_forecast(lat, lon, now=now)
    slots = ml_forecaster.predict_slots(weather["slots"])
    metrics = ml_forecaster.get_metrics()
    choice = find_optimal_slot(slots, slots[-1]["timestamp"])
    best = choice["best_slot"]
    start = parse_iso(best["timestamp"])
    return {
        "meta": {
            "lat": lat,
            "lon": lon,
            "data_source": weather["data_source"],
            "model_mae": round(float(metrics["mae"]), 2),
            "model_r2": round(float(metrics["r2"]), 3),
            # The bundled model's MAE/R2 are measured on synthetic ERCOT-like data (they show the
            # model recovers its generating equation, not real-grid accuracy).
            "model_training_data": metrics.get("training_data", "synthetic_ercot_like"),
            "fallback_reason": weather.get("fallback_reason"),
            "generated_at": iso_z(utc_now()),
        },
        "optimal_window": {
            "start": best["timestamp"],
            "end": iso_z(start + timedelta(minutes=config.SLOT_MINUTES)),
            "avg_gco2_kwh": best["predicted_gco2_kwh"],
            "immediate_gco2_kwh": choice["baseline_gco2_kwh"],
            "percent_cleaner": choice["percent_cleaner"],
        },
        "slots": slots,
    }


def find_optimal_slot(slots: list[dict[str, Any]], deadline_iso: str) -> dict[str, Any]:
    """Pick the lowest-intensity slot starting at or before the deadline.

    Slot 0 is "run immediately" and is always eligible. Ties go to the earliest slot.
    """
    if not slots:
        raise ValueError("no forecast slots")
    baseline = float(slots[0]["predicted_gco2_kwh"])
    deadline = parse_iso(deadline_iso)
    eligible = [s for s in slots if parse_iso(s["timestamp"]) <= deadline] or [slots[0]]
    best = min(eligible, key=lambda s: (s["predicted_gco2_kwh"], s["timestamp"]))
    scheduled = float(best["predicted_gco2_kwh"])
    pct = round((baseline - scheduled) / baseline * 100.0, 2) if baseline > 0 else 0.0
    return {
        "best_slot": best,
        "baseline_gco2_kwh": baseline,
        "scheduled_gco2_kwh": scheduled,
        "percent_cleaner": max(0.0, pct),
        "eligible_slots": len(eligible),
    }


def compute_impact(actual_wh: float, baseline_gco2_kwh: float, scheduled_gco2_kwh: float) -> dict[str, float]:
    baseline_total = round((actual_wh / 1000.0) * baseline_gco2_kwh, 6)
    actual_total = round((actual_wh / 1000.0) * scheduled_gco2_kwh, 6)
    saved = round(max(0.0, baseline_total - actual_total), 6)
    pct = round((saved / baseline_total * 100.0) if baseline_total > 0 else 0.0, 2)
    return {
        "baseline_gco2_total": baseline_total,
        "actual_gco2_total": actual_total,
        "saved_gco2_total": saved,
        "percent_reduction": pct,
    }


# --------------------------------------------------------------------------------------------
# Job lifecycle
# --------------------------------------------------------------------------------------------
def schedule_job(command: str, deadline_iso: str, lat: float, lon: float,
                 now: datetime | None = None, fast_forward: bool = False) -> dict[str, Any]:
    """Forecast, choose the clean window and persist a QUEUED job."""
    config.refuse_in_public_mode()
    command = command.strip()
    if not command:
        raise ValueError("command must not be empty")
    now = now or utc_now()
    deadline_iso = iso_z(parse_iso(deadline_iso))
    forecast = build_forecast(lat, lon, now=now)
    # Same rule as the dashboard: the cleanest hour that still finishes by the deadline.
    first = parse_iso(forecast["slots"][0]["timestamp"])
    hours_left = (parse_iso(deadline_iso) - first).total_seconds() / 3600.0
    plan = carbon.choose_window(forecast["slots"], hours_left)
    job = {
        "id": uuid.uuid4().hex,
        "command": command,
        "deadline_iso": deadline_iso,
        "scheduled_start_iso": iso_z(plan.start),
        "status": "QUEUED",
        "lat": float(lat),
        "lon": float(lon),
        "baseline_gco2_kwh": plan.baseline_gco2_kwh,
        "scheduled_gco2_kwh": plan.scheduled_gco2_kwh,
        # millisecond precision keeps ORDER BY created_at stable for jobs created in one second
        "fast_forward": 1 if fast_forward else 0,
        "data_source": forecast["meta"]["data_source"],
        "created_at": now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
    }
    return db.insert_job(job)


def execute_job(job_id: str, simulated_wait_sec: float = 0.0,
                on_line: Callable[[str], None] | None = None,
                now: datetime | None = None) -> dict[str, Any] | None:
    """Claim a QUEUED job, run it under telemetry and write its Impact Receipt.

    Returns the final job dict, or the current row unchanged if another process claimed it first.
    A non-demo job that starts more than ``LATE_GRACE`` after its planned start still runs, but
    it is accounted at the run-now intensity (no saving) and its output says why.
    """
    config.refuse_in_public_mode()  # before claiming: a public demo never runs anything
    if not db.claim_job(job_id):
        return db.get_job(job_id)
    job = db.get_job(job_id)
    assert job is not None
    try:
        if simulated_wait_sec > 0:
            time.sleep(simulated_wait_sec)
        started = now or utc_now()
        planned = parse_iso(job["scheduled_start_iso"])
        late = not job.get("fast_forward") and started > planned + LATE_GRACE
        result = telemetry.run_with_telemetry(job["command"], on_line=on_line)
        window_gco2 = job["baseline_gco2_kwh"] if late else job["scheduled_gco2_kwh"]
        impact = compute_impact(result.actual_wh, job["baseline_gco2_kwh"], window_gco2)
        status = "COMPLETED" if result.returncode == 0 else "FAILED"
        tail = result.stdout_tail
        if late:
            tail = (f"[wattwindow] Started {iso_z(started)}, after its planned window at "
                    f"{job['scheduled_start_iso']} (deadline {job['deadline_iso']}). "
                    "No saving is claimed for this run.\n" + tail)
        final = db.update_job(
            job_id,
            status=status,
            actual_wh=result.actual_wh,
            scheduled_gco2_kwh=window_gco2,
            completed_at=iso_z(utc_now()),
            stdout_tail=tail,
            energy_method=result.energy_method,
            duration_sec=result.duration_sec,
            avg_watts=result.avg_watts,
            **impact,
        )
        assert final is not None
        final["telemetry"] = {k: v for k, v in result.as_dict().items() if k != "stdout_tail"}
        return final
    except Exception as exc:  # keep the row consistent even on unexpected errors
        log.exception("job %s crashed", job_id)
        return db.update_job(job_id, status="FAILED", completed_at=iso_z(utc_now()),
                             stdout_tail=f"[wattwindow] internal error: {exc}")


def schedule_and_maybe_run(command: str, deadline_iso: str, lat: float = config.DEFAULT_LAT,
                           lon: float = config.DEFAULT_LON, fast_forward: bool = False,
                           on_line: Callable[[str], None] | None = None) -> dict[str, Any]:
    """Queue a job; with ``fast_forward`` simulate the wait (2.5 s) and run it right away.

    In fast-forward mode the job physically runs now, but its emissions are accounted at the
    forecast intensity of the chosen clean window (that is the counterfactual being demoed).
    """
    config.refuse_in_public_mode()
    job = schedule_job(command, deadline_iso, lat, lon, fast_forward=fast_forward)
    if not fast_forward:
        return job
    return execute_job(job["id"], simulated_wait_sec=FAST_FORWARD_WAIT_SEC, on_line=on_line) or job


# --------------------------------------------------------------------------------------------
# Background worker (started by the FastAPI app)
# --------------------------------------------------------------------------------------------
class JobWorker:
    """Polls for QUEUED jobs whose scheduled start has arrived and runs each on its own thread."""

    def __init__(self, poll_interval: float = WORKER_POLL_SEC):
        self.poll_interval = poll_interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._active: set[str] = set()
        self._lock = threading.Lock()

    @property
    def alive(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self) -> None:
        config.refuse_in_public_mode()
        if self.alive:
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="wattwindow-worker", daemon=True)
        self._thread.start()

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=timeout)

    def run_due_jobs_once(self, now: datetime | None = None) -> list[str]:
        config.refuse_in_public_mode()
        started = []
        for job in db.due_jobs(iso_z(now or utc_now())):
            with self._lock:
                if job["id"] in self._active:
                    continue
                self._active.add(job["id"])
            threading.Thread(target=self._run_one, args=(job["id"],), daemon=True,
                             name=f"wattwindow-job-{job['id'][:8]}").start()
            started.append(job["id"])
        return started

    def _run_one(self, job_id: str) -> None:
        try:
            execute_job(job_id)
        finally:
            with self._lock:
                self._active.discard(job_id)

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.run_due_jobs_once()
            except Exception:  # never let the worker die
                log.exception("worker poll failed")
            self._stop.wait(self.poll_interval)
