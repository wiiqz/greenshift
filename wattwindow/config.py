"""Environment loader and default constants.

Paths (database, model artifacts) are resolved against the project root so the CLI and the
FastAPI server share the same files no matter which directory they are launched from.
Environment variables are read lazily through the ``get_*`` helpers so tests can override them.
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

PACKAGE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PACKAGE_DIR.parent

# Project-root .env first, then the current directory; real environment variables always win.
load_dotenv(PROJECT_ROOT / ".env", override=False)
load_dotenv(Path.cwd() / ".env", override=False)


def _float_env(name: str, default: float) -> float:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


# --- Spec defaults ---------------------------------------------------------------------------
DEFAULT_LAT = _float_env("DEFAULT_LAT", 29.69)    # Fulshear / Houston TX, ERCOT Coast zone
DEFAULT_LON = _float_env("DEFAULT_LON", -95.88)
CPU_TDP_WATTS = _float_env("CPU_TDP_WATTS", 65.0)
IDLE_BASE_WATTS = _float_env("IDLE_BASE_WATTS", 12.0)
DB_PATH = "wattwindow.db"
MODEL_DIR = "models"

# --- Forecast / grid constants -------------------------------------------------------------------
GRID_TIMEZONE = os.getenv("GRID_TIMEZONE", "America/Chicago")  # ERCOT operates on Central time
METEOMATICS_BASE_URL = "https://api.meteomatics.com"
METEOMATICS_PARAMETERS = "global_rad:W,wind_speed_100m:ms,t_2m:C"
FORECAST_SLOTS = 96          # 24 h at 15-minute resolution
SLOT_MINUTES = 15
HTTP_TIMEOUT_SEC = 8
FORECAST_CACHE_SEC = 600     # reuse a live forecast for 10 minutes
FAILURE_CACHE_SEC = 300      # after a failed live call, use the fallback for 5 minutes

# --- Institutional projection used by `wattwindow report` ------------------------------------
CAMPUS_MACHINES = 500
CAMPUS_HOURS_PER_WEEK = 15.0

DEFAULT_CORS_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)


def _resolve(path_str: str) -> Path:
    path = Path(path_str).expanduser()
    return path if path.is_absolute() else PROJECT_ROOT / path


def get_db_path() -> Path:
    return _resolve(os.getenv("WATTWINDOW_DB_PATH", DB_PATH))


def get_model_dir() -> Path:
    return _resolve(os.getenv("WATTWINDOW_MODEL_DIR", MODEL_DIR))


def get_meteomatics_credentials() -> tuple[str, str] | None:
    user = os.getenv("METEOMATICS_USER", "").strip()
    password = os.getenv("METEOMATICS_PASS", "").strip()
    if not user or not password:
        return None
    return user, password


# --- Public (read-only) demo mode ----------------------------------------------------------------
# WATTWINDOW_PUBLIC=1 turns the API into a read-only demo: POST /api/jobs answers 403, the job
# worker and the data refresher never start, and nothing in the scheduler will run a command.
PUBLIC_CORS_ORIGINS = ("https://wattwindow-one.vercel.app",)
PUBLIC_MODE_MESSAGE = ("This public demo does not run commands. "
                       "Install WattWindow to schedule real jobs.")


def is_public_mode() -> bool:
    return os.getenv("WATTWINDOW_PUBLIC", "").strip().lower() in {"1", "true", "yes", "on"}


class PublicModeError(PermissionError):
    """Raised by any code path that would run a command while public mode is on."""

    def __init__(self, message: str = PUBLIC_MODE_MESSAGE):
        super().__init__(message)


def refuse_in_public_mode() -> None:
    if is_public_mode():
        raise PublicModeError()


def get_cors_origins() -> list[str]:
    raw = os.getenv("WATTWINDOW_CORS_ORIGINS", "").strip()
    if not raw:
        return list(PUBLIC_CORS_ORIGINS if is_public_mode() else DEFAULT_CORS_ORIGINS)
    return [origin.strip() for origin in raw.split(",") if origin.strip()]
