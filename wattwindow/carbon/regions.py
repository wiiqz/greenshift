"""The power grids we have a trained model for (only ERCOT so far), and where their weather matters.

A grid's carbon intensity depends on weather where its wind and solar farms are, and on
temperature where its people are, so each region lists several sites instead of one point.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Site:
    key: str
    lat: float
    lon: float


@dataclass(frozen=True)
class Region:
    key: str
    name: str
    eia_code: str
    timezone: str
    sites: tuple[Site, ...]
    # Rough (lat_min, lat_max, lon_min, lon_max) boxes. Any match counts; `excludes` wins.
    boxes: tuple[tuple[float, float, float, float], ...]
    excludes: tuple[tuple[float, float, float, float], ...] = ()


ERCOT = Region(
    key="ercot",
    name="ERCOT (Texas)",
    eia_code="ERCO",
    timezone="America/Chicago",
    sites=(
        Site("sweetwater", 32.47, -100.41),   # West Texas wind
        Site("panhandle", 35.20, -101.40),    # Panhandle wind
        Site("gulf_coast", 27.20, -97.80),    # South Texas coastal wind
        Site("pecos", 31.40, -103.50),        # Permian Basin solar
        Site("hill_country", 31.10, -98.70),  # Central Texas solar
        Site("dallas", 32.78, -96.80),        # demand
        Site("houston", 29.76, -95.37),       # demand
        Site("san_antonio", 29.42, -98.49),   # demand
    ),
    boxes=((25.8, 34.6, -103.1, -94.5), (30.6, 32.0, -104.9, -103.1)),
    # Beaumont and the far east of Texas are on MISO/SPP, not ERCOT.
    excludes=((29.5, 31.2, -94.6, -93.5), (32.2, 33.6, -94.95, -94.0)),
)

# California was tried and dropped. CAISO's reported gas output changed level several times from
# December 2025, and our best model (MAE 47 on validation) lost to "same hour yesterday" (27).

REGIONS: dict[str, Region] = {r.key: r for r in (ERCOT,)}


class UnsupportedLocation(ValueError):
    """No trained model covers these coordinates."""


def _inside(box: tuple[float, float, float, float], lat: float, lon: float) -> bool:
    return box[0] <= lat <= box[1] and box[2] <= lon <= box[3]


def region_for(lat: float, lon: float) -> Region:
    for region in REGIONS.values():
        if any(_inside(b, lat, lon) for b in region.excludes):
            continue
        if any(_inside(b, lat, lon) for b in region.boxes):
            return region
    raise UnsupportedLocation(
        "WattWindow only has a model for the ERCOT grid, which covers most of Texas. "
        f"{lat:.2f}, {lon:.2f} is outside it."
    )
