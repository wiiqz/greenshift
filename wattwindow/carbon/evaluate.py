"""Score the model, and the scheduling it drives, on months it has never seen.

    python -m wattwindow.carbon.evaluate

Trains on July 2024 - May 2026 and tests on June 2026 onward. The backtest pretends a one-hour
job is submitted at every hour of the test period, lets the model pick its start time from
day-ahead weather forecasts, then scores that choice with what the grid actually burned.
"""
from __future__ import annotations

import json

import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score

from .dataset import OUT
from .model import EXTRA, MOVE_MARGIN, TARGET, features, fit, load, predict
from .regions import ERCOT, Region

TRAIN_END = pd.Timestamp("2026-06-01", tz="UTC")
# Last hour of the published test period. The live service keeps appending newer hours to the
# data files; the reported scores stay on this fixed window so they always reproduce.
TEST_END = pd.Timestamp("2026-12-09 06:00", tz="UTC")
DEADLINES = (4, 8, 12, 24)


def backtest(actual: pd.Series, score: pd.Series, hours: int, margin: float = 0.0) -> dict[str, float]:
    """Start each job in the hour with the lowest `score` among the next `hours` hours, unless
    that is less than `margin` below the score for running now (then it runs now)."""
    a, s = actual.asfreq("h"), score.asfreq("h")
    future_a = np.column_stack([a.shift(-h) for h in range(hours)])
    future_s = np.column_stack([s.shift(-h) for h in range(hours)])
    ok = ~(np.isnan(future_a).any(axis=1) | np.isnan(future_s).any(axis=1))
    future_a, future_s = future_a[ok], future_s[ok]
    now = future_a[:, 0]
    pick = future_s.argmin(axis=1)
    if margin:
        pick = np.where(future_s[:, 0] - future_s.min(axis=1) >= margin, pick, 0)
    chosen = future_a[np.arange(len(now)), pick]
    best = future_a.min(axis=1)
    return {
        "jobs": int(len(now)),
        "run_now_gco2_kwh": round(float(now.mean()), 1),
        "scheduled_gco2_kwh": round(float(chosen.mean()), 1),
        "percent_saved": round(float(1 - chosen.mean() / now.mean()) * 100, 1),
        "percent_saved_with_perfect_foresight": round(float(1 - best.mean() / now.mean()) * 100, 1),
        "percent_of_jobs_made_dirtier": round(float((chosen > now).mean()) * 100, 1),
    }


def walk_forward(data: pd.DataFrame, region: Region, start: pd.Timestamp = TRAIN_END) -> pd.Series:
    """Retrain at the start of every test month on all earlier hours, then forecast that month.

    This is how the live model is used: it is refitted on everything up to the latest data each
    time the dataset is refreshed, so recent changes on the grid (new solar, batteries, a gas
    plant's outage season) reach it within a month instead of never."""
    test = data[data.index >= start]
    parts = []
    for month in pd.date_range(start, test.index.max(), freq="MS"):
        chunk = test[(test.index >= month) & (test.index < month + pd.offsets.MonthBegin(1))]
        if len(chunk):
            model = fit(data[data.index < month], region, extra=EXTRA)
            parts.append(pd.Series(predict(model, chunk, region), index=chunk.index))
    return pd.concat(parts)


def evaluate(region: Region = ERCOT) -> dict:
    data = load(region)
    data = data[data.index <= TEST_END]
    train, test = data[data.index < TRAIN_END], data[data.index >= TRAIN_END]
    model = fit(train, region, extra=EXTRA)
    actual = test[TARGET]
    predicted = pd.Series(predict(model, test, region), index=test.index)
    # The same model without the ECMWF inputs: what the live service falls back to.
    single = pd.Series(predict(fit(train, region), test, region), index=test.index)

    yesterday = data[TARGET].asfreq("h").shift(24).reindex(test.index)
    has_yesterday = yesterday.notna()
    # A fixed timetable: the average for this month and hour in the training years.
    table = train.groupby([train.index.month, train.index.hour])[TARGET].mean()
    timetable = pd.Series([table[(t.month, t.hour)] for t in test.index], index=test.index)

    return {
        "region": region.name,
        "train": {"from": str(train.index[0]), "to": str(train.index[-1]), "hours": len(train)},
        "test": {"from": str(test.index[0]), "to": str(test.index[-1]), "hours": len(test)},
        "mae": round(mean_absolute_error(actual, predicted), 1),
        "r2": round(r2_score(actual, predicted), 3),
        "bias": round(float((predicted - actual).mean()), 1),
        "extra_weather_models": list(EXTRA),
        "mae_without_extra_weather_models": round(mean_absolute_error(actual, single), 1),
        # The fallback model's full scorecard, shown instead of the main one when ECMWF is missing.
        "without_extra_weather_models": {
            "mae": round(mean_absolute_error(actual, single), 1),
            "r2": round(r2_score(actual, single), 3),
            "bias": round(float((single - actual).mean()), 1),
            "backtest": {f"{h}h": backtest(actual, single, h) for h in DEADLINES},
        },
        "mae_same_hour_yesterday": round(
            mean_absolute_error(actual[has_yesterday], yesterday[has_yesterday]), 1),
        "mae_fixed_timetable": round(mean_absolute_error(actual, timetable), 1),
        "backtest": {f"{h}h": backtest(actual, predicted, h) for h in DEADLINES},
        "backtest_fixed_timetable": {f"{h}h": backtest(actual, timetable, h) for h in DEADLINES},
        "walk_forward_monthly": _walk_forward_scores(data, actual, region),
    }


def _walk_forward_scores(data: pd.DataFrame, actual: pd.Series, region: Region) -> dict:
    predicted = walk_forward(data, region).reindex(actual.index)
    return {
        "note": "Retrained on all earlier hours at the start of each test month.",
        "mae": round(mean_absolute_error(actual, predicted), 1),
        "r2": round(r2_score(actual, predicted), 3),
        "bias": round(float((predicted - actual).mean()), 1),
        "backtest": {f"{h}h": backtest(actual, predicted, h) for h in DEADLINES},
        # What the live scheduler does: same model, but it only delays a job when the forecast
        # promises at least MOVE_MARGIN g/kWh less than running now.
        "backtest_with_move_margin": {
            "move_margin_gco2_kwh": MOVE_MARGIN,
            "chosen_on": "Jan-May 2026 walk-forward (before the test window)",
            **{f"{h}h": backtest(actual, predicted, h, MOVE_MARGIN) for h in DEADLINES},
        },
    }


if __name__ == "__main__":
    result = evaluate()
    (OUT / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))
