import os

# Tests must not start the background data refresh (it downloads from EIA and Open-Meteo).
os.environ.setdefault("WATTWINDOW_REFRESH_HOURS", "0")
