# WattWindow: design spec
Two pages: the landing page at `/` (Persuade) and the dashboard at `/app/` (Operate).

# Landing page

**Reading this as:** a launch page for students and researchers whose compute can wait, with a bright, physical language, leaning on one picture: a window.
**The one idea:** the name is the interface. The window in the word lets the light fall on the cleanest hour.
## Hero spec
- **Message:** WattWindow holds your work until the Texas grid is at its cleanest, then starts it before your deadline.
- **Type-led.** "Wait for the window" at 12.4vw. The second o opens to 1.85 em and fills yellow, and a yellow shaft falls from it onto 12:15 PM.
- **Stage:** 48 slats across one day. Each shows the recorded forecast for its half hour: the cleaner the hour, the higher and whiter the light.
- **Onset:** the light rises in 1.2 s while the o opens. `train.py` slides from midnight to the clean hour. Nothing blocks the button or the scroll.
- **Still:** reduced motion shows the last frame.

## Element plan
Intensity: Required plan (a dashboard's marketing page), above its 4 to 8 because William asked for at least 10
Moments: home: gm-light, I3-23

| Element | Page / section | Template | Why it is earned here | Phone · reduced motion |
|---|---|---|---|---|
| ★ gm-light | home / hero | templates/gradient-map | the forecast as light through a window's slats | lower light, same day · last frame; no WebGL: the ramp as a CSS gradient |
| I7-C2 | home / hero | templates/replicas/I7-C2 | the o of "window" is the window | three lines, o opens to the margin · open from the start |
| I4-C10 | home / hero and close | templates/hover-kit | the button turns to say what happens next: set a deadline | first tap follows the link · faces swap |
| MO-06 | home / nav | templates/replicas/MO | the bar takes the tone of the hour it is over, night or day | menu sheet · instant |
| I7-B9 | home / statement | templates/replicas/I7-B9 | a job's footprint fills in as the day passes | full width · all ink |
| I3-23 | home / year | templates/record-mosaic | a year of hours, one cell each; the noon sun draws a yellow line | turned: hours across, days down · drawn at once |
| time-scrubber | home / try | templates/handfeel/elements/time-scrubber | the clock you turn to the moment you press run | ruler centred, strip below · no coast |
| ui-morph | home / job | templates/ui-morph | one job is one shape: button, wait, run, receipt | stage sticks on top · a strip of stills |
| I4-S2 | home / results | templates/enter-kinds | meter readings appear in the order you read them | rows stack · all there at once |
| wake-slider | home / lab | templates/handfeel/elements/wake-slider | a lab's machines as a row of meter bars | fewer bars · value only, no wake |
| E61 | home / questions | templates/reading/questions.html | straight answers about the grid, limits included | accordion · no slide |
| I6-A2 | home / close | templates/replicas/I6-A2 | the Gulf sky: night levels out and the window opens | steeper curve · last frame |
| pt-vt | all / page change | templates/page-transitions/view-transitions | a window blind lifts from one page to the other | same · plain load |
| I3-08 | home / nav | templates/visitor-controls | one switch for everything that moves by itself, like a breaker | in the menu · starts paused |

## Wireframe (one loud thing per view)
```
hero      LOUD    night blue   WAIT FOR THE WIND[====]W, light, train.py
statement quiet   ground       inks in under the scroll
year      LOUD    ground       365 x 24 cells, yellow = cleanest hour of each day
try       medium  base blue    the clock you drag, the forecast strip, the answer
job       LOUD    ground       one shape through four states
results   quiet   ground       four deadlines, cut against best possible
lab       medium  sunken       wake slider, tonnes a year
questions quiet   ground       list and pane
close     medium  night → day  horizon levels, last button, footer
```

## Not built, and why
Pricing, sign-up, changelog, testimonials, logos and an offer with a named person: there are none to show.

# Dashboard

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

## Dashboard elements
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
| Cleanest hour started between 8 AM and 4 PM on 95% of days | Dec 9, 2025 to Dec 8, 2026, 365 days | `web/src/landing/data/year.json`, measured generation from EIA-930 |
| Hero: cleanest hour 12:15 PM, 32% below midnight | forecast recorded Dec 10, 2026 | `web/src/api/recorded-forecast.json` |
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
