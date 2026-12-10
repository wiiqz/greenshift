"""FastAPI server (port 8000) consumed by the React dashboard in ``web/``.

Run: ``uvicorn wattwindow.api.server:app --host 127.0.0.1 --port 8000``

Security note: ``POST /api/jobs`` executes shell commands by design. CORS is therefore limited
to the local dashboard origins by default (override with ``WATTWINDOW_CORS_ORIGINS``), and the
server should be bound to 127.0.0.1 unless you trust everyone on the network.

Public mode (``WATTWINDOW_PUBLIC=1``, used for the hosted demo): the API is read-only. Every
non-read request (including ``POST /api/jobs``) gets 403 from a middleware before routing, the
handler and the scheduler refuse again, and the job worker and data refresher never start.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .. import __version__, carbon, config, db, ml_forecaster, scheduler
from ..meteomatics import iso_z, utc_now

log = logging.getLogger(__name__)


class JobCreate(BaseModel):
    command: str = Field(..., min_length=1, max_length=2000)
    deadline_hours: float = Field(8.0, ge=0.0, le=168.0)
    fast_forward: bool = True
    lat: float = Field(config.DEFAULT_LAT, ge=-90.0, le=90.0)
    lon: float = Field(config.DEFAULT_LON, ge=-180.0, le=180.0)


class Job(BaseModel):
    id: str
    command: str
    deadline_iso: str
    scheduled_start_iso: str
    status: str
    lat: float
    lon: float
    baseline_gco2_kwh: float
    scheduled_gco2_kwh: float
    actual_wh: float
    baseline_gco2_total: float
    actual_gco2_total: float
    saved_gco2_total: float
    percent_reduction: float
    created_at: str
    completed_at: str | None = None
    stdout_tail: str
    energy_method: str = "estimated"      # "measured" (hardware sensor) or "estimated" (CPU TDP model)
    fast_forward: bool = False            # True: ran immediately; savings are projected, not realised
    data_source: str | None = None        # weather source used to plan this job
    duration_sec: float | None = None
    avg_watts: float | None = None
    # Graded against the intensity the grid actually had (EIA-930), once those hours are published.
    verified_baseline_gco2_kwh: float | None = None
    verified_gco2_kwh: float | None = None
    verified_saved_gco2_total: float | None = None
    verified_percent_reduction: float | None = None
    verified_at: str | None = None


class ImpactSummary(BaseModel):
    total_jobs: int
    completed_jobs: int
    total_wh: float
    baseline_gco2_total: float
    actual_gco2_total: float
    saved_gco2_total: float
    avg_percent_reduction: float
    verified_jobs: int = 0                   # receipts graded against real EIA-930 intensity
    verified_saved_gco2_total: float = 0.0


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    ml_forecaster.ensure_model()
    if config.is_public_mode():
        # Read-only demo (serverless): no job worker, no background refresher.
        app.state.worker = None
        app.state.refresher = None
        yield
        return
    worker = scheduler.JobWorker()
    worker.start()
    app.state.worker = worker
    # Keep the carbon model learning: pull new grid hours + Open-Meteo forecasts and retrain.
    hours = carbon.refresh.refresh_hours()
    refresher = carbon.refresh.Refresher(hours) if hours > 0 else None
    if refresher:
        refresher.start()
    app.state.refresher = refresher
    try:
        yield
    finally:
        worker.stop()
        if refresher:
            refresher.stop()


app = FastAPI(title="WattWindow API", version=__version__, lifespan=lifespan)

_READ_METHODS = {"GET", "HEAD", "OPTIONS"}


def _public_forbidden() -> JSONResponse:
    return JSONResponse(status_code=403, content={"detail": config.PUBLIC_MODE_MESSAGE})


@app.middleware("http")
async def public_read_only(request: Request, call_next):
    """In public mode refuse every write before routing or body parsing happens."""
    if config.is_public_mode() and request.method.upper() not in _READ_METHODS:
        return _public_forbidden()
    return await call_next(request)


_origins = config.get_cors_origins()
app.add_middleware(  # added last, so it wraps the guard and the 403 still carries CORS headers
    CORSMiddleware,
    allow_origins=_origins,
    allow_methods=["GET", "POST", "OPTIONS"] if config.is_public_mode() else ["*"],
    allow_headers=["*"],
)


def _job_out(job: dict[str, Any]) -> dict[str, Any]:
    out = {k: job.get(k) for k in Job.model_fields}
    out["fast_forward"] = bool(out.get("fast_forward"))
    out["energy_method"] = out.get("energy_method") or "estimated"
    return out


@app.get("/api/health")
def health() -> dict[str, Any]:
    worker = getattr(app.state, "worker", None)
    return {
        "status": "ok",
        "version": __version__,
        "worker_alive": bool(worker and worker.alive),
        "db_path": str(config.get_db_path().name),
        "model": _real_model_summary(),
        "fallback_model": {**ml_forecaster.get_metrics(), "training_data": "synthetic_ercot_like",
                           "note": "Used only when live weather is unavailable. Scores are measured on "
                                   "synthetic data and are not real-grid accuracy."},
        "meteomatics_configured": config.get_meteomatics_credentials() is not None,
    }


def _real_model_summary() -> dict[str, Any] | None:
    """Holdout scores of the carbon model trained on real ERCOT data (None if it cannot load)."""
    try:
        m = carbon.live.metrics()
    except Exception:  # dataset missing or model failed to train
        log.exception("real carbon model unavailable")
        return None
    return {
        "training_data": carbon.live.training_data(),
        "region": m["region"],
        "test_hours": m["test"]["hours"],
        "mae": m["mae"],
        "r2": m["r2"],
        "mae_same_hour_yesterday": m["mae_same_hour_yesterday"],
        "mae_fixed_timetable": m["mae_fixed_timetable"],
        # The live model itself: when it was last fitted and the newest hour it learned from.
        "live": carbon.model.status(carbon.ERCOT),
        "auto_refresh": (app.state.refresher.summary()
                         if getattr(app.state, "refresher", None) else {"every_hours": 0}),
    }


@app.get("/api/forecast")
def get_forecast(
    lat: float = Query(config.DEFAULT_LAT, ge=-90.0, le=90.0),
    lon: float = Query(config.DEFAULT_LON, ge=-180.0, le=180.0),
) -> dict[str, Any]:
    try:
        return scheduler.build_forecast(lat, lon)
    except carbon.UnsupportedLocation as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/jobs", response_model=list[Job])
def list_jobs() -> list[dict[str, Any]]:
    return [_job_out(j) for j in db.list_jobs()]


@app.get("/api/jobs/{job_id}", response_model=Job)
def get_job(job_id: str) -> dict[str, Any]:
    job = db.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return _job_out(job)


@app.post("/api/jobs", response_model=Job)
def create_job(body: JobCreate) -> dict[str, Any]:
    if config.is_public_mode():  # second line of defence behind the middleware
        raise HTTPException(status_code=403, detail=config.PUBLIC_MODE_MESSAGE)
    deadline_iso = iso_z(utc_now() + timedelta(hours=body.deadline_hours))
    try:
        job = scheduler.schedule_and_maybe_run(
            body.command, deadline_iso, lat=body.lat, lon=body.lon, fast_forward=body.fast_forward
        )
    except config.PublicModeError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _job_out(job)


@app.get("/api/impact-summary", response_model=ImpactSummary)
def impact_summary() -> dict[str, Any]:
    return db.impact_summary()
