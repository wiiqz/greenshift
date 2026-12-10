# WattWindow dashboard: design spec

**Reading this as:** an Operate dashboard for students and researchers with compute jobs that can wait, with a precise language, on its own tokens.
**The one question:** when should my job run, and how much CO2e does waiting avoid?
**Strong panel:** the 24-hour carbon forecast. Each bar is a quarter hour. The chosen hour is yellow, and it moves as you change the deadline.

## World
Control room, dispatch board, strip chart, Gulf sky, noon sun, wind farm, transmission line, quarter-hour meter.

## Tokens
| Role | Value | Why |
|---|---|---|
| Ground | `#F3F9F6` | Wada trio 163's turquoise green, tinted to a screen ground |
| Base | `#00506A` | Trio 163's Antwerp blue, darkened until text passes on it. Strong panel, primary button, selection |
| Accent | `#FFDD00` | Trio 163's yellow. **Only ever means the clean window** |
| Ink / mute | `#0B2E3A` / `#4C626B` | Base hue, near-black and mid |
| Type | Red Hat Text | Drawn for software interfaces. Its tabular figures change only the digits; Schibsted Grotesk, tried first, also widened points and colons ("12 : 15"). System mono for commands and logs only |
| Scale | 14 px x 1.2: 12, 14, 16.8, 20.2, 24.2, 29 | `product-ui.md` section 3 |
| Motion | 160-200 ms, state changes only | No load choreography |

## Element plan
| Element | Where | Why |
|---|---|---|
| `forecast-strip` (kind: data) | Schedule | The meter's quarter hours, with the noon sun picked out |
| `deadline-slider` (kind: control) | Schedule | Moves the window on the strip under the hand |

Moments: dragging the deadline and watching the yellow hour jump.

## Where the skill overrides `FRONTEND_SPEC.md`
| Spec | Built | Rule |
|---|---|---|
| Dark slate and emerald | Light, blue and yellow | Owner: light themes |
| Carbon, solar and wind on one chart | Three charts on one time axis | dataviz: never two y-scales |
| Zap + Leaf logo | A strip with one lit bar | ai-tells |
| Devpost drawer | Method page | Inline before modal |
| `max(50, ...)` floor on savings | The backtest's real average | Rule 12 |
| "Verified" receipts | "Projected" or "Realised", "measured" or "estimated" | Rule 12 |
| "Transcode" preset that only prints a message | A real 4K H.265 encode | Rule 12 |
| San Francisco preset | Dallas | We have no model that works for California |

## Facts the copy may use
| Claim | Value | Source |
|---|---|---|
| Model error, R², hours, backtest | from `meta.validation` | `data/carbon/metrics.json`, reproducible |
| Noon 55% wind and solar, 8 PM 64% gas and coal | past 8,760 hours to Dec 9, 2026 | `data/carbon/ercot.csv.gz`, hourly shares averaged |
| Car emissions | 400 g CO2 per mile | EPA, Greenhouse Gas Emissions from a Typical Passenger Vehicle |
| Emission factors | per fuel | IPCC AR5 WG3 Annex III, Table A.III.2 |
| Power per machine | 77 W, adjustable | Assumption, stated in the UI: 12 W idle + 65 W processor, the same figure `telemetry` and `wattwindow report` use. Replaces the spec's 250 W, which has no source |

## Checks, Dec 10, 2026
**Run and passing:** build and types; `smoke-test` on all three views (plain, MOBILE, REDUCED, NOGL); `tells-scan --profile product` 1.5; `contrast-pairs`; `layout-defects`; `page-checks`; `break-test`; widths 320 to 1920 and 200% text; keyboard pass; README followed word for word in a fresh clone; a demo job, a queued job, a failed job and an unsupported location against the live API.

**Tells kept, with reasons**
- 10.9, small text over budget: an Operate surface needs its axis, unit and column labels (`product-ui.md` section 3).
- dataviz `validate_palette` on yellow and light blue over the panel: colour-blind separation, normal vision and contrast pass. Its lightness and chroma rules fail, but they are for telling several series apart, and this is one series with one highlight.
- 33.5, soft 404: the Vite dev server answers every path with the app. There are no paths to miss, because views use the hash.

**Not run:** finish review by a fresh agent, the owner's eye, Safari, Firefox, real phones, Lighthouse, and screens for very long job lists and the backup model.
