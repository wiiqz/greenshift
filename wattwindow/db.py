"""SQLite persistence (WAL mode) shared by the CLI processes and the FastAPI server.

Every operation opens its own short-lived connection, so the module is safe to call from any
thread. WAL journaling lets readers and one writer work concurrently; a process-wide lock
serialises writes from threads of the same process, and a 30 s busy timeout covers writers in
other processes.
"""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    command TEXT NOT NULL,
    deadline_iso TEXT NOT NULL,
    scheduled_start_iso TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    baseline_gco2_kwh REAL NOT NULL,
    scheduled_gco2_kwh REAL NOT NULL,
    actual_wh REAL NOT NULL DEFAULT 0.0,
    baseline_gco2_total REAL NOT NULL DEFAULT 0.0,
    actual_gco2_total REAL NOT NULL DEFAULT 0.0,
    saved_gco2_total REAL NOT NULL DEFAULT 0.0,
    percent_reduction REAL NOT NULL DEFAULT 0.0,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    stdout_tail TEXT NOT NULL DEFAULT '',
    energy_method TEXT NOT NULL DEFAULT 'estimated',
    fast_forward INTEGER NOT NULL DEFAULT 0,
    data_source TEXT,
    duration_sec REAL,
    avg_watts REAL,
    verified_baseline_gco2_kwh REAL,
    verified_gco2_kwh REAL,
    verified_saved_gco2_total REAL,
    verified_percent_reduction REAL,
    verified_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_status_start ON jobs(status, scheduled_start_iso);
CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at);
"""

JOB_COLUMNS = (
    "id",
    "command",
    "deadline_iso",
    "scheduled_start_iso",
    "status",
    "lat",
    "lon",
    "baseline_gco2_kwh",
    "scheduled_gco2_kwh",
    "actual_wh",
    "baseline_gco2_total",
    "actual_gco2_total",
    "saved_gco2_total",
    "percent_reduction",
    "created_at",
    "completed_at",
    "stdout_tail",
    "energy_method",
    "fast_forward",
    "data_source",
    "duration_sec",
    "avg_watts",
    "verified_baseline_gco2_kwh",
    "verified_gco2_kwh",
    "verified_saved_gco2_total",
    "verified_percent_reduction",
    "verified_at",
)
# Columns added after the original spec DDL; init_db() adds them to older databases.
MIGRATIONS = {
    "energy_method": "TEXT NOT NULL DEFAULT 'estimated'",
    "fast_forward": "INTEGER NOT NULL DEFAULT 0",
    "data_source": "TEXT",
    "duration_sec": "REAL",
    "avg_watts": "REAL",
    # Filled in later from what the grid actually burned (EIA-930), see carbon/verify.py.
    "verified_baseline_gco2_kwh": "REAL",
    "verified_gco2_kwh": "REAL",
    "verified_saved_gco2_total": "REAL",
    "verified_percent_reduction": "REAL",
    "verified_at": "TEXT",
}
VALID_STATUSES = ("QUEUED", "RUNNING", "COMPLETED", "FAILED")

_WRITE_LOCK = threading.RLock()
_INITIALISED: set[str] = set()
_INIT_LOCK = threading.Lock()


def _path(db_path: str | Path | None) -> Path:
    return Path(db_path) if db_path is not None else config.get_db_path()


def connect(db_path: str | Path | None = None) -> sqlite3.Connection:
    """Open a configured connection (WAL, synchronous=NORMAL, row dicts)."""
    path = _path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    return conn


def init_db(db_path: str | Path | None = None) -> Path:
    """Create the schema if needed and return the resolved database path."""
    path = _path(db_path)
    with _WRITE_LOCK:
        conn = connect(path)
        try:
            conn.executescript(SCHEMA)
            existing = {row[1] for row in conn.execute("PRAGMA table_info(jobs)")}
            for column, ddl in MIGRATIONS.items():
                if column not in existing:
                    conn.execute(f"ALTER TABLE jobs ADD COLUMN {column} {ddl}")
            conn.commit()
        finally:
            conn.close()
    with _INIT_LOCK:
        _INITIALISED.add(str(path.resolve()))
    return path


def _ensure_init(path: Path) -> None:
    if str(path.resolve()) not in _INITIALISED:
        init_db(path)


@contextmanager
def _session(db_path: str | Path | None = None, write: bool = False) -> Iterator[sqlite3.Connection]:
    path = _path(db_path)
    _ensure_init(path)
    lock = _WRITE_LOCK if write else None
    if lock:
        lock.acquire()
    conn = connect(path)
    try:
        yield conn
        if write:
            conn.commit()
    except Exception:
        if write:
            conn.rollback()
        raise
    finally:
        conn.close()
        if lock:
            lock.release()


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def insert_job(job: dict[str, Any], db_path: str | Path | None = None) -> dict[str, Any]:
    missing = [c for c in ("id", "command", "deadline_iso", "scheduled_start_iso", "status", "lat",
                           "lon", "baseline_gco2_kwh", "scheduled_gco2_kwh", "created_at") if c not in job]
    if missing:
        raise ValueError(f"job is missing required fields: {missing}")
    if job["status"] not in VALID_STATUSES:
        raise ValueError(f"invalid status {job['status']!r}")
    cols = [c for c in JOB_COLUMNS if c in job]
    placeholders = ", ".join("?" for _ in cols)
    with _session(db_path, write=True) as conn:
        conn.execute(
            f"INSERT INTO jobs ({', '.join(cols)}) VALUES ({placeholders})",
            [job[c] for c in cols],
        )
    created = get_job(job["id"], db_path)
    assert created is not None
    return created


def update_job(job_id: str, db_path: str | Path | None = None, **fields: Any) -> dict[str, Any] | None:
    unknown = set(fields) - set(JOB_COLUMNS) - {"id"}
    if unknown:
        raise ValueError(f"unknown job fields: {sorted(unknown)}")
    if "id" in fields:
        raise ValueError("job id cannot be changed")
    if "status" in fields and fields["status"] not in VALID_STATUSES:
        raise ValueError(f"invalid status {fields['status']!r}")
    if fields:
        assignments = ", ".join(f"{k} = ?" for k in fields)
        with _session(db_path, write=True) as conn:
            conn.execute(f"UPDATE jobs SET {assignments} WHERE id = ?", [*fields.values(), job_id])
    return get_job(job_id, db_path)


def claim_job(job_id: str, db_path: str | Path | None = None) -> bool:
    """Atomically move a job from QUEUED to RUNNING. Returns False if someone else claimed it."""
    with _session(db_path, write=True) as conn:
        cur = conn.execute(
            "UPDATE jobs SET status = 'RUNNING' WHERE id = ? AND status = 'QUEUED'", (job_id,)
        )
        return cur.rowcount == 1


def get_job(job_id: str, db_path: str | Path | None = None) -> dict[str, Any] | None:
    with _session(db_path) as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    return _row_to_dict(row)


def find_job_by_prefix(prefix: str, db_path: str | Path | None = None) -> dict[str, Any] | None:
    with _session(db_path) as conn:
        rows = conn.execute("SELECT * FROM jobs WHERE id LIKE ? LIMIT 2", (prefix + "%",)).fetchall()
    return dict(rows[0]) if len(rows) == 1 else None


def list_jobs(status: str | None = None, limit: int | None = None,
              db_path: str | Path | None = None) -> list[dict[str, Any]]:
    sql = "SELECT * FROM jobs"
    params: list[Any] = []
    if status:
        sql += " WHERE status = ?"
        params.append(status)
    sql += " ORDER BY created_at DESC, rowid DESC"
    if limit:
        sql += " LIMIT ?"
        params.append(int(limit))
    with _session(db_path) as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


def due_jobs(now_iso: str, db_path: str | Path | None = None) -> list[dict[str, Any]]:
    """QUEUED jobs whose scheduled start is at or before ``now_iso`` (all timestamps are UTC 'Z')."""
    with _session(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM jobs WHERE status = 'QUEUED' AND scheduled_start_iso <= ? "
            "ORDER BY scheduled_start_iso ASC",
            (now_iso,),
        ).fetchall()
    return [dict(r) for r in rows]


def impact_summary(db_path: str | Path | None = None) -> dict[str, Any]:
    """Aggregate impact. Energy and emission totals count COMPLETED jobs only."""
    with _session(db_path) as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_jobs,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_jobs,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN actual_wh END), 0.0) AS total_wh,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN baseline_gco2_total END), 0.0)
                    AS baseline_gco2_total,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN actual_gco2_total END), 0.0)
                    AS actual_gco2_total,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN saved_gco2_total END), 0.0)
                    AS saved_gco2_total,
                COALESCE(AVG(CASE WHEN status = 'COMPLETED' THEN percent_reduction END), 0.0)
                    AS avg_percent_reduction,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND verified_at IS NOT NULL THEN 1 ELSE 0 END), 0)
                    AS verified_jobs,
                COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN verified_saved_gco2_total END), 0.0)
                    AS verified_saved_gco2_total
            FROM jobs
            """
        ).fetchone()
    data = dict(row)
    return {
        "total_jobs": int(data["total_jobs"]),
        "completed_jobs": int(data["completed_jobs"]),
        "total_wh": round(float(data["total_wh"]), 6),
        "baseline_gco2_total": round(float(data["baseline_gco2_total"]), 6),
        "actual_gco2_total": round(float(data["actual_gco2_total"]), 6),
        "saved_gco2_total": round(float(data["saved_gco2_total"]), 6),
        "avg_percent_reduction": round(float(data["avg_percent_reduction"]), 2),
        "verified_jobs": int(data["verified_jobs"]),
        "verified_saved_gco2_total": round(float(data["verified_saved_gco2_total"]), 6),
    }
