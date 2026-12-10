"""Continuous learning: new hours are appended, revised hours replaced, the model hot-swapped."""
import threading

import pandas as pd
import pytest

from wattwindow.carbon import dataset, evaluate, live, model, refresh
from wattwindow.carbon.regions import ERCOT


def _frame(start, n, value, col="gco2_kwh"):
    idx = pd.date_range(start, periods=n, freq="h", tz="UTC", name="hour_end_utc")
    return pd.DataFrame({col: [float(value)] * n}, index=idx)


@pytest.fixture
def files(monkeypatch, tmp_path):
    monkeypatch.setattr(dataset, "OUT", tmp_path)
    monkeypatch.setattr(refresh, "_frozen", lambda: pd.Timestamp("2026-11-01", tz="UTC"))
    old = _frame("2026-12-01", 48, 300)
    refresh._write(old.copy(), dataset.dataset_path(ERCOT))
    refresh._write(_frame("2026-12-01", 48, 5, "wind_ec_pecos"), refresh._ecmwf_path(ERCOT))
    return tmp_path


def test_merge_appends_and_newer_readings_win(monkeypatch):
    monkeypatch.setattr(refresh, "_frozen", lambda: pd.Timestamp("2026-11-01", tz="UTC"))
    old, new = _frame("2026-12-01", 4, 1), _frame("2026-12-01 02:00", 4, 2)
    merged = refresh._merge(old, new)
    assert len(merged) == 6 and merged.index.is_monotonic_increasing
    assert merged["gco2_kwh"].tolist() == [1, 1, 2, 2, 2, 2]


def test_refresh_appends_new_hours(files, monkeypatch):
    base = _frame("2026-12-02 12:00", 24, 280)      # 12 re-checked + 12 new hours
    ec = _frame("2026-12-02 12:00", 24, 7, "wind_ec_pecos")
    monkeypatch.setattr(refresh, "new_hours", lambda region, since: (base, ec))
    result = refresh.refresh(ERCOT, retrain=False)
    after = refresh._read(dataset.dataset_path(ERCOT))
    assert result["new_hours"] == 12 and result["rechecked_hours"] == 12
    assert len(after) == 60 and after.index.is_unique
    assert after.loc["2026-12-02 12:00+00:00", "gco2_kwh"] == 280   # revised hour replaced
    assert len(refresh._read(refresh._ecmwf_path(ERCOT))) == 60
    assert result["data_through"] == "2026-12-03T11:00:00Z"


def test_nothing_new_leaves_files_alone(files, monkeypatch):
    path = dataset.dataset_path(ERCOT)
    before = path.read_bytes()
    empty = pd.DataFrame()
    monkeypatch.setattr(refresh, "new_hours", lambda region, since: (empty, empty))
    result = refresh.refresh(ERCOT)
    assert result["new_hours"] == 0 and "model" not in result
    assert path.read_bytes() == before


def test_retrain_swaps_models_without_dropping_the_old_ones(monkeypatch):
    model.reset()
    gen = iter(range(100))
    monkeypatch.setattr(model, "_fit_live", lambda region, weather, extra: (
        f"model-{next(gen)}", {"trained_at": "t", "trained_through": "x", "training_hours": 1}))
    first = model.trained(ERCOT, "open_meteo", model.EXTRA)
    assert model.trained(ERCOT, "open_meteo", model.EXTRA) is first          # cached
    status = model.retrain(ERCOT)
    second = model.trained(ERCOT, "open_meteo", model.EXTRA)
    assert second != first and status["training_hours"] == 1
    model.reset()


def test_refresher_survives_a_failed_refresh(monkeypatch):
    ran = threading.Event()

    def boom(region):
        ran.set()
        raise ConnectionError("EIA down")
    monkeypatch.setattr(refresh, "refresh", boom)
    r = refresh.Refresher(hours=1)
    r.start()
    assert ran.wait(5)
    r.stop()
    r.join(5)
    assert not r.is_alive()
    assert "EIA down" in r.summary()["last_error"]


def test_refresh_hours_env(monkeypatch):
    monkeypatch.setenv("WATTWINDOW_REFRESH_HOURS", "6")
    assert refresh.refresh_hours() == 6
    monkeypatch.setenv("WATTWINDOW_REFRESH_HOURS", "nonsense")
    assert refresh.refresh_hours() == 24


def test_published_scores_stay_on_a_fixed_window():
    assert evaluate.TEST_END == pd.Timestamp("2026-12-09 06:00", tz="UTC")


def test_reset_caches_rereads_past_year():
    live._past_year(ERCOT)
    assert live._past_year.cache_info().currsize == 1
    live.reset_caches()
    assert live._past_year.cache_info().currsize == 0


def test_rechecked_hours_with_no_revision_leave_the_file_byte_identical(files, monkeypatch):
    path = dataset.dataset_path(ERCOT)
    before = path.read_bytes()
    same = refresh._read(path).iloc[-24:].copy()
    monkeypatch.setattr(refresh, "new_hours", lambda region, since: (same, same.iloc[:0]))
    result = refresh.refresh(ERCOT, retrain=False)
    assert result["new_hours"] == 0 and result["rechecked_hours"] == 24
    assert path.read_bytes() == before


def test_the_published_test_window_is_never_rewritten():
    # real freeze point: TEST_END. A revised reading for an hour inside it is ignored.
    old = _frame("2026-12-09 04:00", 3, 300)             # 04:00, 05:00, 06:00 (= TEST_END)
    new = _frame("2026-12-09 05:00", 3, 999)             # revises 05:00 + 06:00, adds 07:00
    merged = refresh._merge(old, new)
    assert merged["gco2_kwh"].tolist() == [300, 300, 300, 999]


def test_write_leaves_no_temp_files(tmp_path):
    path = tmp_path / "x.csv.gz"
    refresh._write(_frame("2026-12-01", 3, 1), path)
    refresh._write(_frame("2026-12-01", 4, 2), path)
    assert [f.name for f in tmp_path.iterdir()] == ["x.csv.gz"]
    assert len(refresh._read(path)) == 4
