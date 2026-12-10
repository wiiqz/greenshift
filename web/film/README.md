# Rendered scenes on the landing page

Both are modelled and lit by script in Blender 5.2 (Cycles), from the same data the page shows.

| Scene | Script | Goes to |
|---|---|---|
| The shot from the hero to the year: 120 frames | `scene.py` | `public/film/` |
| The printer and its receipt: 44 frames of printing, then 60 of window light crossing the paper | `receipt.py` | `public/receipt/` |

**The shot.** The wall is the hero's light, drawn with the hero's own formula. The floor is the past year: 8,760 blocks, one per hour, as tall as that hour's grams of CO2e per kWh. At the end the blocks sink flat and take the live chart's colours, so the chart can take over without a cut.

```sh
node film/ramp.mjs                                             # the chart's colours and range, for scene.py
blender -b --python film/scene.py -- seq /tmp/shot 120         # about 15 s a frame on an M5
film/convert.sh /tmp/shot
PLAYWRIGHT=<path to playwright-core> node film/receipt.mjs     # prints the receipt's face to receipt.png
blender -b --python film/receipt.py -- seq /tmp/receipt
film/convert-receipt.sh /tmp/receipt
blender -b --python film/receipt.py -- slips /tmp/slip.png      # blank paper for the replayed jobs
```

`replay.py` is not a scene: it picks the 36 replayed jobs shown in Results (every 127th job of the published backtest) and writes `src/landing/data/replay.json`. It stops if its totals differ from `data/carbon/metrics.json`.

```sh
.venv/bin/python web/film/replay.py                            # from the repository root
```

Run the scripts again when `year.json`, `recorded-forecast.json`, the hero's light or the chart's colours change.

`RedHatMono-500.ttf` is Red Hat Mono (SIL Open Font License), saved from the `@fontsource-variable/red-hat-mono` package.
