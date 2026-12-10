"""The 36 slips in "Tested on 4,591 hours": every 127th job of the published 24-hour backtest, planned with all four deadlines.

  python web/film/replay.py      from the project's virtual environment; writes web/src/landing/data/replay.json and nothing else
"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
from wattwindow.carbon.dataset import OUT                                      # noqa: E402
from wattwindow.carbon.evaluate import DEADLINES, TARGET, TRAIN_END, backtest  # noqa: E402
from wattwindow.carbon.model import features, fit, load                        # noqa: E402
from wattwindow.carbon.regions import ERCOT                                    # noqa: E402

EVERY, FIRST = 127, 64   # starts in the middle of the first 127, so neither end of the period is favoured
LONGEST = max(DEADLINES)

data = load(ERCOT)
test = data[data.index >= TRAIN_END]
model = fit(data[data.index < TRAIN_END], ERCOT)
actual = test[TARGET]
predicted = pd.Series(model.predict(features(test, ERCOT)), index=test.index)

published = json.loads((OUT / "metrics.json").read_text())["backtest"]
for hours in DEADLINES:
    assert backtest(actual, predicted, hours) == published[f"{hours}h"], f"{hours}h does not match metrics.json"

# the jobs of the 24-hour backtest: the hours with a full day of data after them
a, p = actual.asfreq("h"), predicted.asfreq("h")
after = np.column_stack([a.shift(-h) for h in range(LONGEST)])
guess = np.column_stack([p.shift(-h) for h in range(LONGEST)])
whole = ~(np.isnan(after).any(axis=1) | np.isnan(guess).any(axis=1))
after, guess = after[whole], guess[whole]
starts = (a.index[whole] - pd.Timedelta(hours=1)).tz_convert(ERCOT.timezone)   # the index is each hour's end


def plan(job: int, hours: int) -> dict:
    wait = int(guess[job, :hours].argmin())
    now, then = after[job, 0], after[job, wait]
    ran = starts[job] + pd.Timedelta(hours=wait)
    return {"ran": f"{ran:%Y-%m-%dT%H:00}", "grams": round(float(then)), "less": round(float(1 - then / now) * 100, 1)}


jobs = [
    {"submitted": f"{starts[i]:%Y-%m-%dT%H:00}", "grams": round(float(after[i, 0])),
     "plans": {f"{hours}h": plan(i, hours) for hours in DEADLINES}}
    for i in range(FIRST - 1, len(after), EVERY)
]
out = ROOT / "web/src/landing/data/replay.json"
out.write_text(json.dumps({"of": len(after), "every": EVERY, "first": FIRST, "jobs": jobs}, separators=(",", ":")) + "\n")
print(f"{len(jobs)} of {len(after):,} jobs, {out.stat().st_size / 1024:.0f} KB in {out.relative_to(ROOT)}")
