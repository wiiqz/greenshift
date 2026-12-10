# WattWindow

Give it a command and a deadline. WattWindow runs the command in the cleanest hour the Texas power grid will have before then.

The same job causes more or less CO2e depending on when it runs. Over the past year, wind and solar made 55% of the power on the Texas grid (ERCOT) between noon and 1 PM. Between 8 and 9 PM, gas and coal made 64%.

**Does it work?** We replayed June 1 to December 9, 2026, months the model never trained on. A one-hour job was submitted every hour, the model chose when to run it using day-ahead weather forecasts, and we scored that choice with the power plants that actually ran.

| Deadline | CO2e cut | Best possible |
|---|---|---|
| 8 hours | 11.8% | 13.3% |
| 12 hours | 17.2% | 18.8% |
| 24 hours | 24.5% | 26.7% |

Reproduce it with `python -m wattwindow.carbon.evaluate`.

WattWindow only delays a job when the forecast says the later hour is at least 12 g CO2e/kWh cleaner. Smaller differences are mostly forecast error. On the same months, this kept the cut the same and more than halved the jobs that ended up dirtier than starting right away: 13.3% to 4.0% with a 4-hour deadline, and 6.6% to 3.6% with 24 hours. We chose the 12 on January to May 2026, before the test months.

The model keeps learning. Every day the API downloads the newest grid hours from EIA and the Open-Meteo forecasts made for them, then retrains (`wattwindow refresh` does it by hand). Once EIA publishes the hours a job ran in, its receipt is checked against what the grid really burned.

**Try it live:** [wattwindow-one.vercel.app](https://wattwindow-one.vercel.app) (dashboard at [/app/](https://wattwindow-one.vercel.app/app/)). It uses the hosted API at [wattwindow-api.vercel.app](https://wattwindow-api.vercel.app/api/health), which forecasts from live Open-Meteo weather. The hosted copy is read-only: it never runs commands, so to schedule real jobs, run WattWindow on your own machine (below).

## Run it
You need Python 3.11 or newer and Node 22.12 or newer. No API keys.

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
uvicorn wattwindow.api.server:app --host 127.0.0.1 --port 8000
```

In a second terminal:

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173 for the landing page, or go straight to the dashboard at http://localhost:5173/app/. The first forecast takes a few seconds because the model trains when it is first used. If the API isn't running, the dashboard shows a recorded forecast and simulated jobs, both labelled as sample data.

`POST /api/jobs` runs shell commands on your computer, so keep the API on `127.0.0.1`.

On Windows (PowerShell), create the environment with `py -m venv .venv` and activate it with `.venv\Scripts\Activate.ps1`. If `pip install` fails with a long-path error, create the virtual environment in a short folder such as `C:\venvs\wattwindow`.

Run the tests with `pytest`.

## Command line
The same scheduler wraps any command:

```bash
wattwindow run --by 08:00 python train.py       # waits for the cleanest hour that finishes by 8 AM, then runs it
wattwindow run --hours 12 make test              # deadline as hours from now
wattwindow run --urgent ./backup.sh              # latency-critical: runs now, no deferral
wattwindow run --by 14:00 --fast-forward python examples/sample_workload.py   # demo: runs now, saving is projected
wattwindow forecast                              # the next 24 hours and the cleanest window
wattwindow queue                                 # every job and its saving
wattwindow report -o impact.md                   # Markdown impact report from the job ledger
```

Each finished job prints an Impact Receipt with the grid intensity now and in the chosen window, the job's energy, and the CO2e it avoided. While a job waits, pressing Ctrl+C leaves it queued, and the API's worker runs it on time.

## How it works
| Part | Where |
|---|---|
| Carbon model and clean-hour scheduler, trained on real grid data | `wattwindow/carbon/` |
| API, job runner, energy readings, database, command line | `wattwindow/` |
| Landing page | `web/src/landing/` |
| Dashboard | `web/app/`, `web/src/` |

## Limitations
- Texas only. We tried California, but the model did worse there than assuming today repeats yesterday.
- We use the grid's average carbon intensity. The true effect of moving one job depends on which power plant responds to it.
- Most of the cut comes from being willing to wait. A fixed timetable that always picks the usually cleanest hour gets 22.9% with a 24-hour deadline.
- 3.6% of jobs with a 24-hour deadline still ended up in a dirtier hour than if they had started right away.
- Energy per job is estimated from processor load. If the computer has an NVIDIA power sensor, its reading for the graphics card is added.
- Demo mode runs a job immediately, so its saving is projected.

## Credits
- Hourly generation by fuel: U.S. Energy Information Administration, [form EIA-930](https://www.eia.gov/electricity/gridmonitor/), public domain
- Weather forecasts: [Open-Meteo](https://open-meteo.com/), CC BY 4.0, including ECMWF IFS forecasts ([ECMWF open data](https://www.ecmwf.int/en/forecasts/datasets/open-data), CC BY 4.0)
- Emission factors: [IPCC AR5 WG3 Annex III](https://www.ipcc.ch/site/assets/uploads/2018/02/ipcc_wg3_ar5_annex-iii.pdf), Table A.III.2
- Car emissions: [U.S. EPA](https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle)
- Typefaces: Red Hat Display and Red Hat Text, SIL Open Font License
- The time ruler, slider and switch are adapted from [Bencho](https://github.com/cabralorenzo/bencho) by Lorenzo Cabra, MIT ([licence](web/public/LICENSE-bencho.txt))
- Built with help from Claude Code
