"""Should the live model be trained on Meteomatics weather instead of Open-Meteo forecasts?

    python -m wattwindow.carbon.dataset --meteomatics     # once, needs a Meteomatics login
    python -m wattwindow.carbon.evaluate_meteomatics

Uses the same chronological split and model settings as `evaluate.py`, on the hours both
datasets share, and scores three models on June 2026 onward:

1. current:              trained and tested on Open-Meteo day-ahead forecasts (what runs today).
2. meteomatics_on_meteomatics: trained and tested on Meteomatics weather. Meteomatics history
   is its analysis of what happened, so this is an upper bound, not live accuracy.
3. meteomatics_on_forecasts:   trained on Meteomatics, tested on the day-ahead forecasts the
   scheduler would really see. This is the honest live score.

The Meteomatics model replaces the current one only if (3) has a lower MAE than (1) and its
backtest saves at least as much CO2e at every deadline. Writes `metrics_meteomatics.json`.
"""
from __future__ import annotations

import json

import pandas as pd
from sklearn.metrics import mean_absolute_error, r2_score

from .dataset import OUT
from .evaluate import DEADLINES, TRAIN_END, backtest
from .model import EXTRA, TARGET, fit, has_extra, load, predict
from .regions import ERCOT, Region


def _score(model, inputs: pd.DataFrame, actual: pd.Series, region: Region) -> dict:
    predicted = pd.Series(predict(model, inputs, region), index=inputs.index)
    return {
        "mae": round(mean_absolute_error(actual, predicted), 1),
        "r2": round(r2_score(actual, predicted), 3),
        "bias": round(float((predicted - actual).mean()), 1),
        "backtest": {f"{h}h": backtest(actual, predicted, h) for h in DEADLINES},
    }


def compare(meteomatics: pd.DataFrame, forecasts: pd.DataFrame, region: Region = ERCOT,
            train_end: pd.Timestamp = TRAIN_END, **overrides) -> dict:
    hours = meteomatics.index.intersection(forecasts.index)
    mm, om = meteomatics.loc[hours], forecasts.loc[hours]
    actual = om.loc[om.index >= train_end, TARGET]
    train = lambda df: df[df.index < train_end]       # noqa: E731
    test = lambda df: df[df.index >= train_end]       # noqa: E731

    # "current" is the model live today: with the ECMWF inputs when the data has them.
    extra = EXTRA if has_extra(om, region) else ()
    current = fit(train(om), region, extra=extra, **overrides)
    meteo = fit(train(mm), region, **overrides)
    scores = {
        "current": _score(current, test(om), actual, region),
        "meteomatics_on_meteomatics": _score(meteo, test(mm), actual, region),
        "meteomatics_on_forecasts": _score(meteo, test(om), actual, region),
    }
    live, now = scores["meteomatics_on_forecasts"], scores["current"]
    saves_more = all(live["backtest"][k]["percent_saved"] >= now["backtest"][k]["percent_saved"]
                     for k in now["backtest"])
    switch = live["mae"] < now["mae"] and saves_more
    return {
        "region": region.name,
        "shared_hours": len(hours),
        "train_to": str(train(om).index.max()),
        "test": {"from": str(actual.index.min()), "to": str(actual.index.max()), "hours": len(actual)},
        **scores,
        "decision": "switch_to_meteomatics" if switch else "keep_open_meteo",
        "reason": (
            "Meteomatics-trained model beats the current one on day-ahead forecast inputs and "
            "saves at least as much at every deadline." if switch else
            "On the day-ahead forecasts the scheduler really uses, the Meteomatics-trained model "
            "does not beat the current one on both MAE and CO2e saved, so the current model stays."),
    }


def main(region: Region = ERCOT) -> dict:
    result = compare(load(region, "meteomatics"), load(region), region)
    (OUT / "metrics_meteomatics.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


if __name__ == "__main__":
    print(json.dumps(main(), indent=2))
