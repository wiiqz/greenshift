import os
import tempfile

# Tests must not start the background data refresh (it downloads from EIA and Open-Meteo),
# and must never touch the project's real job database.
os.environ.setdefault("WATTWINDOW_REFRESH_HOURS", "0")
os.environ["WATTWINDOW_DB_PATH"] = os.path.join(tempfile.mkdtemp(prefix="wattwindow-tests-"), "test.db")
