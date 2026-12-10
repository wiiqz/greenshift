# WattWindow: design spec
Two pages: the landing page at `/` (Persuade) and the dashboard at `/app/` (Operate).

# Landing page

**Reading this as:** a launch page for students and researchers whose compute can wait, with a bright, physical language, leaning on one picture: a window.
**The one idea:** the name is the interface. The window in the word lets the light fall on the cleanest hour.
## Hero spec
- **Message:** WattWindow holds your work until the Texas grid is at its cleanest, then starts it before your deadline.
- **Type-led.** "Wait for the window" at 12.4vw. The second o opens to 1.85 em, full of yellow, and a yellow shaft falls from it onto 12:15 PM. Then the yellow draws back to its own hour and the o shows the sky of the hours behind it.
- **Stage:** 48 slats across one day. Each shows the recorded forecast for its half hour: the cleaner the hour, the higher and whiter the light.
- **Onset, 2.2 s, cause before effect:** the light rises, `train.py` walks from midnight to 12:15 PM with the time above it, its arrival opens the o, and the light falls on it. Nothing blocks the button or the scroll.
- **At rest:** two more jobs from the dashboard's presets, `pytest -q` and `ffmpeg`, walk in one after the other, the first at 6 s, and stack in the same beam. Then it stays still.
- **Still:** reduced motion shows the last frame.

## The shot: hero to year
One rendered camera move, scrubbed by native scroll and reversible (`film/`, Blender Cycles, 120 frames). The hero's wall turns out to stand in a room. Its floor is the past year: 8,760 blocks, one per hour, whose heights are the measured data. `train.py` comes down the beam and walks over the days, each day's cleanest hour lights up behind it, and the camera rises until the floor lies flat as the live chart.
- **Seams:** frame 0 lies on the live hero and the last frame lies on the live chart, at any desktop size. Text, light and chart are live before and after.
- **Weight:** 7.0 MB at 1920 px or 3.8 MB at 1200 px, keyframes first. Phones get the 1200 px set up to frame 73, where their version ends.
- **Still:** three frames that change with the scroll, on a shorter stage. If the frames fail to load, or without JavaScript, the hero is one screen and the year follows it.

## What moves by itself
Each piece is caused by something, ends by itself, stops for good when the visitor touches its section, and obeys Pause motion. One queue (`src/landing/lib/baton.js`) plays these one at a time, while their section is on screen:

| Section | What happens, and why | Length | Rests on |
|---|---|---|---|
| Year | the reading strip visits four days: a Saturday when noon was no help, the year's cleanest hour, a spring day with a 3x swing, the year's dirtiest hour | 19 s, once | Nov 29, 7 PM |
| Try | the clock winds back from 9 PM to 6 PM: the start stays at 12:15 PM, the saving changes | 4.8 s, once | 9 PM |
| Lab | the machines drop to 12 W and wait, then start in a wave | 15.6 s, once | all running |
| Close | the command line takes another command, then the first one again | 4.5 s, once | `python train.py` |

Outside the queue: the hero's two later jobs; the receipt, which prints when its panel lands, then window light crosses it three times; and the replayed jobs in Results, which sort themselves through the four deadlines in 8 s as soon as their chart is on screen, even while scrolling, so nobody reads an unsorted pile.

## Element plan
Intensity: Required plan (a dashboard's marketing page), above its 4 to 8 because the brief asked for at least 10
Moments: home: frame-scrubber, card-motion

| Element | Page / section | Template | Why it is earned here | Phone · reduced motion |
|---|---|---|---|---|
| ★ gm-light | home / hero | templates/gradient-map | the forecast as light through a window's slats | lower light, same day · last frame; no WebGL: the ramp as a CSS gradient |
| I7-C2 | home / hero | templates/replicas/I7-C2 | the o of "window" is the window | three lines, o opens to the margin · open from the start |
| I4-C10 | home / hero and close | templates/hover-kit | the button turns to say what happens next: set a deadline | first tap follows the link · faces swap |
| MO-06 | home / nav | templates/replicas/MO | the bar takes the tone of the hour it is over, night or day | menu sheet · instant |
| frame-scrubber | home / shot | templates/frame-scrubber | the window's light falls on a year of real hours (kind: 3D) | ends on the lit year · three stills |
| I7-B9 | home / shot | templates/replicas/I7-B9 | a job's footprint fills in as the camera moves | on the dark floor · all ink |
| I3-23 | home / year | templates/record-mosaic | a year of hours, one cell each; the noon sun draws a yellow line | turned: hours across, days down · drawn at once |
| time-scrubber | home / try | templates/handfeel/elements/time-scrubber | the clock you turn to the moment you press run | ruler centred, strip below · no coast |
| ui-morph | home / job | templates/ui-morph | one job is one shape: button, wait, run, and the front of a rendered printer that prints the receipt | stage sticks on top · a strip of stills |
| card-motion | home / results | templates/card-motion | 36 real replayed jobs sort themselves by what waiting saved them (kind: cards) | smaller stage · the 24 hour arrangement |
| arrow-list | home / results | templates/arrow-list | the four deadlines, as words you can press (kind: list) | a four-way switch · same |
| wake-slider | home / lab | templates/handfeel/elements/wake-slider | a lab's machines as a row of meter bars | fewer bars · value only, no wake |
| E61 | home / questions | templates/reading/questions.html | straight answers about the grid, limits included | accordion · no slide |
| I6-A2 | home / close | templates/replicas/I6-A2 | the Gulf sky: night levels out and the window opens | steeper curve · last frame |
| pt-vt | all / page change | templates/page-transitions/view-transitions | a window blind lifts from one page to the other | same · plain load |
| I3-08 | home / nav | templates/visitor-controls | one switch for everything that moves by itself, like a breaker | in the menu · starts paused |

## Wireframe (one loud thing per view)
```
hero      LOUD    night blue   WAIT FOR THE WIND[====]W, light, train.py
shot      LOUD    night → day  the light falls on a year of hours; the statement inks in
year      quiet   ground       365 x 24 cells, yellow = cleanest hour of each day
try       medium  base blue    the clock you drag, the forecast strip, the answer
job       medium  ground       one shape through four states, then the printer
results   LOUD    ground       36 replayed jobs re-sort as the deadline grows
lab       medium  sunken       wake slider, tonnes a year
questions quiet   ground       list and pane
close     medium  night → day  horizon levels, last button, footer
```

## Not built, and why
Pricing, sign-up, changelog, testimonials, logos and an offer with a named person: there are none to show.

# Dashboard

**Reading this as:** an Operate dashboard for students and researchers with compute jobs that can wait, with a precise language, on its own tokens.
**The one question:** when should my job run, and how much CO2e does waiting avoid?
**Strong panel:** the 24-hour carbon forecast. Each bar is a quarter hour. The chosen hour is one yellow column through the carbon, sun and wind charts and the deadline slider, and it moves as you change the deadline.
**Shape:** a bento of 12 columns and 6 rows that fills a desktop screen. Forecast, New job, job card, Grid now, CO2e avoided, Jobs. Jobs opens over the whole grid and closes back into its tile. On phones it is one column in the order of use.
**One job is one card:** the command leaves the form as a card, waits or runs in the job tile with the two grid figures it was chosen by, and the receipt prints over it, line for line. The total moves after that.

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
| Motion | 100-420 ms, caused by an action or a new state | No load choreography. The only loops: the strip's slats brighten and dim by at most 8% over 8 s, and a line passes while a job runs. Both obey Pause motion and reduced motion |

## Dashboard elements
| Element | Where | Why |
|---|---|---|
| `forecast-strip` (kind: data) | Schedule | The meter's quarter hours, with the noon sun picked out |
| `deadline-slider` (kind: control) | Schedule | Moves the window on the strip under the hand, then settles on the hour |
| Job card (kind: cards) | Schedule | One job from command to receipt, in one place |
| Jobs tile (kind: list) | Schedule | Four rows that open into the full table with each job's output |
| Backtest table (kind: data) | Impact | Picking a deadline changes the headline and the campus estimate with it |
| Receipts (kind: cards) | Impact | The same print as the job card; new ones print when they are first seen |

Moments: dragging the deadline and watching the yellow hour jump; a job turning into its receipt.

## Where the skill overrides `FRONTEND_SPEC.md`
| Spec | Built | Rule |
|---|---|---|
| Dark slate and emerald | Light, blue and yellow | Owner: light themes |
| Carbon, solar and wind on one chart | Three charts on one time axis | dataviz: never two y-scales |
| Zap + Leaf logo | A strip with one lit bar | ai-tells |
| Devpost drawer | Method page | Inline before modal |
| `max(50, ...)` floor on savings | The backtest's real average | Rule 12 |
| "Verified" receipts | "Projected saving" or "Saving", and "measured", "estimated" or "placeholder" energy | Rule 12 |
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
**Production build, both pages:** types; `smoke-test` (plain, MOBILE, REDUCED, NOGL); `layout-defects` 0 FAIL on the landing page and Schedule.
**Landing:** `element-check` in the same four modes; `page-checks` 0 FAIL; 60 frames a second through the shot at 1440x900 in headless Chrome; menu links, a direct link to `#year`, pausing halfway through the shot, missing frames and no JavaScript.
**Dashboard:** the job card waiting, running and done at six sizes from 320 to 1920 px; keyboard and shortcuts; a sweep of 26 widths; loading, failed, backup-model and sample states; three real demo jobs against an API with its own database.

**Tells kept, with reasons**
- Landing, weighted 3 (the limit is 2). 10.2: the deadline list is data, four deadlines and their measured cuts. 28.3 and 30.4: the hero's time axis and the hour ticks label real hours. 28.6: the closing title is cut by the horizon, which is the section's idea.
- Landing, `motion-check` 1 FAIL, "frozen slide" on the close: its horizon starts below the screen, so what slides in is plain night with its words.
- Dashboard, weighted 1. 10.9, small text over budget: an Operate surface needs its axis, unit and column labels (`product-ui.md` section 3).
- dataviz `validate_palette` on yellow and light blue over the panel: colour-blind separation, normal vision and contrast pass. Its lightness and chroma rules fail, but they are for telling several series apart, and this is one series with one highlight.

**Known gaps**
- `break-test` fails on the landing page for swapped-in headline text, right-to-left and 200% text, and on the dashboard for right-to-left. The site is in English only.
- Text doubled by the browser's font setting still runs past some tiles on a 320 px phone.

**Not run:** the owner's eye, Safari, Firefox, real phones, a screen reader, Lighthouse.
