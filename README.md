# WattWindow

Give it a command and a deadline. WattWindow runs the command in the cleanest hour the Texas power grid will have before then.

The same job causes more or less CO2e depending on when it runs. Over the past year, wind and solar made 55% of the power on the Texas grid (ERCOT) between noon and 1 PM. Between 8 and 9 PM, gas and coal made 64%.

**Does it work?** We replayed June 1 to December 9, 2026, months the model never trained on. A one-hour job was submitted every hour, the model chose when to run it using day-ahead weather forecasts, and we scored that choice with the power plants that actually ran.

| Deadline | CO2e cut | Best possible |
|---|---|---|
| 8 hours | 11.6% | 13.3% |
| 12 hours | 17.0% | 18.8% |
| 24 hours | 24.3% | 26.7% |

Reproduce it with `python -m wattwindow.carbon.evaluate`.

## Run it
You need Python 3.11 or newer and Node 22 or newer. No API keys.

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

Open http://localhost:5173. The first forecast takes a few seconds because the model trains when it is first used. If the API isn't running, the dashboard shows a recorded forecast and simulated jobs, both labelled as sample data.

`POST /api/jobs` runs shell commands on your computer, so keep the API on `127.0.0.1`.

Run the tests with `pytest`.

## How it works
| Part | Where |
|---|---|
| Carbon model and clean-hour scheduler, trained on real grid data | `wattwindow/carbon/` |
| API, job runner, energy readings, database, command line | `wattwindow/` |
| Dashboard | `web/` |

## Limitations
- Texas only. We tried California, but the model did worse there than assuming today repeats yesterday.
- We use the grid's average carbon intensity. The true effect of moving one job depends on which power plant responds to it.
- Most of the cut comes from being willing to wait. A fixed timetable that always picks the usually cleanest hour gets 22.9% with a 24-hour deadline.
- 7.8% of jobs with a 24-hour deadline ended up in a dirtier hour than if they had started right away.
- Energy per job is estimated from processor load unless the computer has an NVIDIA power sensor.
- Demo mode runs a job immediately, so its saving is projected.

## Credits
- Hourly generation by fuel: U.S. Energy Information Administration, [form EIA-930](https://www.eia.gov/electricity/gridmonitor/), public domain
- Weather forecasts: [Open-Meteo](https://open-meteo.com/), CC BY 4.0
- Emission factors: [IPCC AR5 WG3 Annex III](https://www.ipcc.ch/site/assets/uploads/2018/02/ipcc_wg3_ar5_annex-iii.pdf), Table A.III.2
- Car emissions: [U.S. EPA](https://www.epa.gov/greenvehicles/greenhouse-gas-emissions-typical-passenger-vehicle)
- Typeface: Red Hat Text, SIL Open Font License
- Built with help from Claude Code
