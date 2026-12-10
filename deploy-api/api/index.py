"""Vercel entry point: the WattWindow API as a public, read-only demo.

Public mode is forced here (not read from the project settings), so this deployment can never
schedule or run a command. Writable state lives in /tmp, the only writable path on Vercel.
"""

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["WATTWINDOW_PUBLIC"] = "1"
os.environ["WATTWINDOW_REFRESH_HOURS"] = "0"
os.environ.setdefault("WATTWINDOW_DB_PATH", "/tmp/wattwindow.db")
os.environ.setdefault("WATTWINDOW_MODEL_DIR", "/tmp/wattwindow-models")

from wattwindow import db  # noqa: E402
from wattwindow.api.server import app  # noqa: E402

# Serverless platforms may not run the ASGI lifespan; make sure the empty job table exists.
db.init_db()

__all__ = ["app"]
