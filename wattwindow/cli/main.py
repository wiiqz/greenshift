"""WattWindow command-line interface (Typer + Rich).

    wattwindow train-model
    wattwindow forecast
    wattwindow run --by 08:00 [--fast-forward] <command...>
    wattwindow queue
    wattwindow report [--output report.md]
    wattwindow serve
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional

import typer
from rich import box
from rich.console import Console, Group
from rich.panel import Panel
from rich.table import Table
from rich.text import Text

from .. import __version__, config, db, ml_forecaster, scheduler
from ..meteomatics import DATA_SOURCE_LIVE, DATA_SOURCE_OPEN_METEO, iso_z, parse_iso, utc_now

for _stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

app = typer.Typer(
    help="WattWindow: run delay-tolerant compute in the cleanest grid window and get a measured Impact Receipt.",
    no_args_is_help=True,
    add_completion=False,
)
console = Console()

CO2 = "gCO₂e"


# --------------------------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------------------------
def parse_deadline(by: Optional[str], hours: Optional[float], now: datetime | None = None) -> datetime:
    """``--by HH:MM`` (next local occurrence) or ISO timestamp, else ``--hours`` (default 8)."""
    now = now or utc_now()
    if by:
        text = by.strip()
        try:
            hh, mm = text.split(":")
            if len(text) <= 5:
                local_now = now.astimezone()
                target = local_now.replace(hour=int(hh), minute=int(mm), second=0, microsecond=0)
                if target <= local_now:
                    target += timedelta(days=1)
                return target.astimezone(timezone.utc)
        except ValueError:
            pass
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError as exc:
            raise typer.BadParameter(f"--by must be HH:MM or an ISO timestamp, got {by!r}") from exc
        if dt.tzinfo is None:
            dt = dt.astimezone()  # naive -> local time
        return dt.astimezone(timezone.utc)
    return now + timedelta(hours=hours if hours is not None else 8.0)


def join_command(parts: List[str]) -> str:
    if len(parts) == 1:
        return parts[0]
    if os.name == "nt":
        return subprocess.list2cmdline(parts)
    import shlex

    return shlex.join(parts)


def fmt_local(iso: str | None) -> str:
    if not iso:
        return "-"
    return parse_iso(iso).astimezone().strftime("%a %H:%M")


def source_label(data_source: str | None) -> Text:
    if data_source == DATA_SOURCE_LIVE:
        return Text("LIVE METEOMATICS", style="bold green")
    if data_source == DATA_SOURCE_OPEN_METEO:
        return Text("LIVE OPEN-METEO", style="bold green")
    return Text("CACHED ERCOT PROFILE", style="bold yellow")


def receipt_panel(job: dict) -> Panel:
    data_source = job.get("data_source")
    fast_forward = bool(job.get("fast_forward"))
    grid = Table.grid(padding=(0, 2))
    grid.add_column(style="dim", justify="right")
    grid.add_column()
    status_style = "bold green" if job["status"] == "COMPLETED" else "bold red"
    grid.add_row("Job", f"{job['id'][:12]}  [{status_style}]{job['status']}[/]")
    grid.add_row("Command", Text(job["command"]))
    grid.add_row("Location", f"{job['lat']:.2f}, {job['lon']:.2f}")
    grid.add_row("Data Source", source_label(data_source))
    grid.add_row("Deadline", fmt_local(job["deadline_iso"]))
    grid.add_row("Clean Window", f"{fmt_local(job['scheduled_start_iso'])} local "
                                 f"({job['scheduled_start_iso']})")
    grid.add_row("", "")
    grid.add_row("Immediate Intensity", f"[red]{job['baseline_gco2_kwh']:.1f}[/] {CO2}/kWh")
    grid.add_row("Clean Window Intensity", f"[green]{job['scheduled_gco2_kwh']:.1f}[/] {CO2}/kWh")
    grid.add_row("", "")
    method = job.get("energy_method") or "estimated"
    energy = f"{job['actual_wh']:.6f} Wh"
    if job.get("avg_watts") is not None:
        energy += f"  (avg {job['avg_watts']:.1f} W over {job.get('duration_sec') or 0:.1f} s)"
    method_note = ("NVIDIA power sensor + CPU model" if method == "measured"
                   else "CPU utilisation x TDP model")
    grid.add_row(f"Energy ({method})", energy)
    grid.add_row("", Text(method_note, style="dim"))
    word = "Projected" if fast_forward else "Net"
    grid.add_row("Immediate Run", f"{job['baseline_gco2_total']:.6f} {CO2}")
    grid.add_row("Clean-Window Run", f"{job['actual_gco2_total']:.6f} {CO2}")
    grid.add_row(f"{word} Avoided", f"[bold green]{job['saved_gco2_total']:.6f} {CO2}[/]")
    grid.add_row(f"{word} Reduction", f"[bold green]{job['percent_reduction']:.2f} %[/]")
    parts: list = [grid]
    if fast_forward:
        parts.append(Text("\nFast-forward demo: the job ran now, so these savings are PROJECTED. Its energy is "
                          "accounted at the chosen clean window's forecast intensity.", style="dim italic"))
    return Panel(Group(*parts), title="[bold]WattWindow Impact Receipt[/]", border_style="green",
                 box=box.DOUBLE, expand=False)


# --------------------------------------------------------------------------------------------
# Commands
# --------------------------------------------------------------------------------------------
@app.command()
def refresh() -> None:
    """Pull the newest ERCOT grid hours and their Open-Meteo forecasts, then retrain the carbon model."""
    from ..carbon.refresh import refresh as run_refresh

    with console.status("Downloading the newest EIA-930 hours and Open-Meteo forecasts, then retraining..."):
        result = run_refresh()
    table = Table(title="Carbon model refresh", box=box.SIMPLE_HEAVY)
    table.add_column("")
    table.add_column("Value", justify="right")
    table.add_row("New hours added", str(result["new_hours"]))
    table.add_row("Recent hours re-checked", str(result["rechecked_hours"]))
    table.add_row("Data now runs through (UTC)", result["data_through"])
    if "model" in result:
        table.add_row("Model retrained at (UTC)", result["model"].get("trained_at", "-"))
        table.add_row("Hours it learned from", str(result["model"].get("training_hours", "-")))
    table.add_row("Receipts checked against real grid data", str(result.get("receipts_verified", 0)))
    console.print(table)
    console.print("[dim]The API server does this by itself every WATTWINDOW_REFRESH_HOURS (default 24). "
                  "Published accuracy stays on the fixed June 1 - Dec 9, 2026 test window.[/]")


@app.command("train-model")
def train_model() -> None:
    """Train the synthetic fallback model (used only when live weather is unavailable) and save it."""
    with console.status("Training the fallback model on 180 days of synthetic ERCOT-like data..."):
        metrics = ml_forecaster.train_and_save()
    table = Table(title="Carbon Forecaster: chronological holdout (SYNTHETIC ERCOT-like data)", box=box.SIMPLE_HEAVY)
    table.add_column("Metric")
    table.add_column("Value", justify="right")
    table.add_row("MAE (synthetic)", f"{metrics['mae']:.2f} {CO2}/kWh")
    table.add_row("R² (synthetic)", f"{metrics['r2']:.4f}")
    table.add_row("Naive (same hour yesterday) MAE", f"{metrics['naive_same_hour_yesterday_mae']:.2f}")
    table.add_row("Train rows", str(metrics["train_rows"]))
    table.add_row("Test rows", str(metrics["test_rows"]))
    table.add_row("Train period", f"{metrics['train_start'][:10]} -> {metrics['train_end'][:10]}")
    table.add_row("Test period", f"{metrics['test_start'][:10]} -> {metrics['test_end'][:10]}")
    console.print(table)
    console.print(f"Saved to [bold]{config.get_model_dir()}[/]")
    console.print("[dim]These scores come from synthetic data generated from a known equation. They show the model "
                  "recovers that equation; they are not real-grid forecast accuracy.[/]")


@app.command()
def forecast(
    lat: float = typer.Option(config.DEFAULT_LAT, help="Latitude (ERCOT / Texas only)"),
    lon: float = typer.Option(config.DEFAULT_LON, help="Longitude (ERCOT / Texas only)"),
    every: int = typer.Option(4, help="Show every Nth 15-minute slot"),
) -> None:
    """Show the 24-hour carbon-intensity forecast and the cleanest window."""
    with console.status("Fetching weather and predicting grid intensity..."):
        try:
            fc = scheduler.build_forecast(lat, lon)
        except ValueError as exc:
            raise typer.BadParameter(str(exc)) from exc
    meta, opt = fc["meta"], fc["optimal_window"]
    table = Table(title=f"24 h forecast for {lat:.2f}, {lon:.2f}", box=box.SIMPLE)
    for col in ("Local time", "Solar W/m²", "Wind m/s", "Temp °C", f"{CO2}/kWh", "Score"):
        table.add_column(col, justify="right")
    for slot in fc["slots"][:: max(1, every)]:
        g = slot["predicted_gco2_kwh"]
        style = "green" if g < 250 else "yellow" if g < 380 else "red"
        table.add_row(fmt_local(slot["timestamp"]), f"{slot['global_rad_w']:.0f}",
                      f"{slot['wind_speed_100m_ms']:.1f}", f"{slot['temp_2m_c']:.1f}",
                      f"[{style}]{g:.1f}[/]", f"{slot['renewable_score']:.0f}")
    console.print(table)
    console.print(Text.assemble("Data source: ", source_label(meta["data_source"])))
    if meta.get("fallback_reason"):
        console.print(f"[dim]({meta['fallback_reason']})[/]")
    console.print(f"Cleanest window: [bold green]{fmt_local(opt['start'])}[/] at {opt['avg_gco2_kwh']:.1f} "
                  f"{CO2}/kWh vs {opt['immediate_gco2_kwh']:.1f} now ([bold]{opt['percent_cleaner']:.1f}% cleaner[/])")


@app.command(context_settings={"allow_extra_args": True, "ignore_unknown_options": True,
                               "allow_interspersed_args": False})
def run(
    command: List[str] = typer.Argument(..., help="The command to run, e.g. python train.py"),
    by: Optional[str] = typer.Option(None, "--by", help="Deadline: HH:MM (next occurrence, local) or ISO timestamp"),
    hours: Optional[float] = typer.Option(None, "--hours", help="Deadline as hours from now (default 8)"),
    lat: float = typer.Option(config.DEFAULT_LAT, "--lat", help="Latitude (ERCOT / Texas only)"),
    lon: float = typer.Option(config.DEFAULT_LON, "--lon", help="Longitude (ERCOT / Texas only)"),
    fast_forward: bool = typer.Option(False, "--fast-forward", help="Demo: simulate the wait and run now"),
    urgent: bool = typer.Option(False, "--urgent", help="Latency-critical: run immediately, no deferral"),
) -> None:
    """Schedule COMMAND into the lowest-carbon window before the deadline and run it."""
    cmd = join_command(command)
    deadline = utc_now() if urgent else parse_deadline(by, hours)
    with console.status("Forecasting the next 24 h of grid carbon intensity..."):
        job = scheduler.schedule_job(cmd, iso_z(deadline), lat, lon, fast_forward=fast_forward)
    data_source = job.get("data_source")
    start = parse_iso(job["scheduled_start_iso"])
    console.print(
        f"Planned [bold]{job['id'][:12]}[/]: clean window [bold green]{fmt_local(job['scheduled_start_iso'])}[/] "
        f"({job['scheduled_gco2_kwh']:.1f} vs {job['baseline_gco2_kwh']:.1f} {CO2}/kWh now), "
        f"deadline {fmt_local(job['deadline_iso'])}. Source: ",
        source_label(data_source),
    )

    lines: list[str] = []

    def echo(line: str) -> None:
        lines.append(line)
        console.print(f"[dim]  │ {line}[/]", highlight=False)

    if fast_forward:
        with console.status(f"Fast-forwarding to the {fmt_local(job['scheduled_start_iso'])} clean window..."):
            final = scheduler.execute_job(job["id"], simulated_wait_sec=scheduler.FAST_FORWARD_WAIT_SEC,
                                          on_line=echo)
    else:
        wait = (start - utc_now()).total_seconds()
        if wait > 0:
            try:
                with console.status("") as status:
                    while (remaining := (start - utc_now()).total_seconds()) > 0:
                        h, rem = divmod(int(remaining), 3600)
                        status.update(f"Waiting for the clean window at {fmt_local(job['scheduled_start_iso'])} "
                                      f"({h}h {rem // 60:02d}m {rem % 60:02d}s). Ctrl+C leaves it queued.")
                        time.sleep(min(1.0, remaining))
            except KeyboardInterrupt:
                console.print("[yellow]Left queued.[/] A running `wattwindow serve` worker will execute it on time.")
                raise typer.Exit(0)
        console.print("[green]Clean window reached; running.[/]")
        final = scheduler.execute_job(job["id"], on_line=echo)

    if final is None or final["status"] not in ("COMPLETED", "FAILED"):
        console.print("[yellow]Another WattWindow process claimed this job; see `wattwindow queue`.[/]")
        raise typer.Exit(0)
    console.print(receipt_panel(final))
    if final["status"] == "FAILED":
        raise typer.Exit(1)


@app.command()
def queue(limit: int = typer.Option(50, help="Maximum rows")) -> None:
    """List jobs stored in SQLite."""
    jobs = db.list_jobs(limit=limit)
    if not jobs:
        console.print("No jobs yet. Try: [bold]wattwindow run --by 08:00 --fast-forward python examples/sample_workload.py[/]")
        return
    table = Table(title="WattWindow jobs", box=box.SIMPLE_HEAVY)
    for col, just in (("ID", "left"), ("Status", "left"), ("Command", "left"), ("Window", "right"),
                      ("Deadline", "right"), ("Now g/kWh", "right"), ("Window g/kWh", "right"),
                      ("Wh", "right"), (f"Saved {CO2}", "right"), ("Cut %", "right")):
        table.add_column(col, justify=just)  # type: ignore[arg-type]
    colors = {"COMPLETED": "green", "FAILED": "red", "RUNNING": "cyan", "QUEUED": "yellow"}
    for j in jobs:
        cmd = j["command"] if len(j["command"]) <= 40 else j["command"][:37] + "..."
        table.add_row(j["id"][:8], f"[{colors.get(j['status'], 'white')}]{j['status']}[/]", Text(cmd),
                      fmt_local(j["scheduled_start_iso"]), fmt_local(j["deadline_iso"]),
                      f"{j['baseline_gco2_kwh']:.1f}", f"{j['scheduled_gco2_kwh']:.1f}",
                      f"{j['actual_wh']:.4f}", f"{j['saved_gco2_total']:.5f}", f"{j['percent_reduction']:.1f}")
    console.print(table)
    s = db.impact_summary()
    console.print(f"Completed {s['completed_jobs']}/{s['total_jobs']} | {s['total_wh']:.3f} Wh | "
                  f"avoided [bold green]{s['saved_gco2_total']:.4f} {CO2}[/] | avg cut {s['avg_percent_reduction']:.1f}%")


def build_report_markdown() -> str:
    s = db.impact_summary()
    try:
        from .. import carbon

        real = carbon.live.metrics()
    except Exception:  # real-data model unavailable (e.g. dataset missing)
        real = None
    m = ml_forecaster.get_metrics()
    completed = [j for j in db.list_jobs(status="COMPLETED")]
    machine_watts = config.IDLE_BASE_WATTS + config.CPU_TDP_WATTS
    weekly_kwh = config.CAMPUS_MACHINES * config.CAMPUS_HOURS_PER_WEEK * machine_watts / 1000.0
    bt8 = (real or {}).get("backtest", {}).get("8h")
    if bt8:
        delta_g_per_kwh = bt8["run_now_gco2_kwh"] - bt8["scheduled_gco2_kwh"]
        delta_source = (f"average gap in the real-data backtest for an 8-hour deadline "
                        f"({bt8['run_now_gco2_kwh']:.1f} run-now vs {bt8['scheduled_gco2_kwh']:.1f} scheduled, "
                        f"{bt8['jobs']:,} simulated jobs)")
    elif completed:
        deltas = [j["baseline_gco2_kwh"] - j["scheduled_gco2_kwh"] for j in completed]
        delta_g_per_kwh = sum(deltas) / len(deltas)
        delta_source = f"mean forecast intensity gap across {len(completed)} completed WattWindow jobs"
    else:
        fc = scheduler.build_forecast(config.DEFAULT_LAT, config.DEFAULT_LON)
        delta_g_per_kwh = fc["optimal_window"]["immediate_gco2_kwh"] - fc["optimal_window"]["avg_gco2_kwh"]
        delta_source = "current 24 h forecast (no completed jobs yet)"
    ff_jobs = sum(1 for j in completed if j.get("fast_forward"))
    ff_note = (f"\n\n_{ff_jobs} of {len(completed)} completed jobs were fast-forward demos: they ran immediately, "
               "so their avoided emissions are **projected** from the chosen window's forecast intensity, "
               "not realised._" if ff_jobs else "")
    methods = sorted({j.get("energy_method") or "estimated" for j in completed}) or ["estimated"]
    weekly_kg = weekly_kwh * delta_g_per_kwh / 1000.0
    yearly_t = weekly_kg * 52 / 1000.0

    if real:
        wf = real.get("walk_forward_monthly")
        wf_row = (f"| **WattWindow model, retrained monthly** (R^2 {wf['r2']:.3f}, bias {wf['bias']:+.1f}); "
                  f"the live model is refitted on all data up to the latest refresh | **{wf['mae']:.1f}** |\n"
                  if wf else "")
        bt = real.get("backtest", {})
        ft = real.get("backtest_fixed_timetable", {})
        bt_rows = "\n".join(
            f"| {h} | {bt[h]['percent_saved']:.1f}% | {bt[h]['percent_saved_with_perfect_foresight']:.1f}% "
            f"| {ft.get(h, {}).get('percent_saved', float('nan')):.1f}% | {bt[h]['percent_of_jobs_made_dirtier']:.1f}% |"
            for h in ("4h", "8h", "12h", "24h") if h in bt
        )
        model_section = f"""## Forecasting model (real ERCOT grid data, chronological holdout)
Trained on {real['train']['hours']:,} hours ({real['train']['from'][:10]} to {real['train']['to'][:10]}) and tested once on {real['test']['hours']:,} later hours it never saw ({real['test']['from'][:10]} to {real['test']['to'][:10]}).

| Forecaster | MAE (gCO2e/kWh) |
|---|---|
| **WattWindow model, trained once** (R^2 {real['r2']:.3f}, bias {real['bias']:+.1f}) | **{real['mae']:.1f}** |
{wf_row}| Same hour yesterday | {real['mae_same_hour_yesterday']:.1f} |
| Fixed monthly timetable | {real['mae_fixed_timetable']:.1f} |

**Backtest:** a one-hour job submitted every hour of the test period; the model chose when it ran, and the choice was scored against the real generation mix.

| Deadline | CO2e cut | Best possible | Fixed timetable | Jobs made dirtier |
|---|---|---|---|---|
{bt_rows}

Reproduce with `python -m wattwindow.carbon.evaluate`.
"""
    else:
        model_section = f"""## Forecasting model (SYNTHETIC fallback)
The real-data model was unavailable, so this report describes the fallback. Its holdout MAE ({m['mae']:.2f}) and R^2 ({m['r2']:.4f}) are measured on synthetic data generated from a known equation; they show the model recovers that equation and are **not** real-grid accuracy.
"""

    rows = "\n".join(
        f"| `{j['id'][:8]}` | `{j['command'][:48]}` | {j['baseline_gco2_kwh']:.1f} | {j['scheduled_gco2_kwh']:.1f} "
        f"| {j['actual_wh']:.5f} | {j['saved_gco2_total']:.6f} | {j['percent_reduction']:.1f}%{' (projected)' if j.get('fast_forward') else ''} |"
        for j in completed[:10]
    ) or "| - | - | - | - | - | - | - |"

    return f"""# WattWindow: Impact Report

_Generated {iso_z(utc_now())} by `wattwindow report` (v{__version__}). Every number below is read from the local SQLite job ledger and the model's saved holdout metrics._

## Problem
Delay-tolerant compute (ML training, rendering, CI suites, backups) runs the moment it is submitted, often during the ERCOT evening peak (5-9 PM CST) when solar output falls off and natural-gas peaker plants ramp up. Meanwhile, cleaner solar and wind windows a few hours away go unused.

## Intended users
University students, ML researchers, indie developers and campus compute labs whose jobs have flexible deadlines (for example "finish before 8:00 AM").

## Approach
`wattwindow run --by 08:00 <command>` intercepts the job and pulls a 24-hour, 15-minute weather forecast from Open-Meteo for sites across the Texas grid. A `HistGradientBoostingRegressor`, trained on what ERCOT actually generated (EIA-930 hourly generation by fuel x IPCC AR5 lifecycle emission factors), predicts the grid's carbon intensity for each slot. WattWindow then runs the job in the cleanest hour that still finishes by the deadline, measures its power draw (`psutil` CPU utilisation x TDP model, plus `nvidia-smi` GPU power when present) and writes an Impact Receipt. If Open-Meteo is unreachable it falls back to a model trained on synthetic data, and the receipt says so.

## Measured impact (job ledger)
| Metric | Value |
|---|---|
| Jobs submitted | {s['total_jobs']} |
| Jobs completed | {s['completed_jobs']} |
| Energy | {s['total_wh']:.6f} Wh |
| Run-immediately emissions | {s['baseline_gco2_total']:.6f} gCO2e |
| WattWindow emissions | {s['actual_gco2_total']:.6f} gCO2e |
| **Emissions avoided** | **{s['saved_gco2_total']:.6f} gCO2e** |
| **Average reduction per job** | **{s['avg_percent_reduction']:.2f} %** |
| Energy method | {', '.join(methods)} (estimated = CPU utilisation x TDP model) |{ff_note}

Recent completed jobs:

| Job | Command | Now gCO2e/kWh | Window gCO2e/kWh | Wh | Avoided gCO2e | Cut |
|---|---|---|---|---|---|---|
{rows}

## Scaled projection: one campus lab
Assumptions: {config.CAMPUS_MACHINES} lab machines x {config.CAMPUS_HOURS_PER_WEEK:.0f} h/week of deferrable compute at {machine_watts:.0f} W each ({config.IDLE_BASE_WATTS:.0f} W idle + {config.CPU_TDP_WATTS:.0f} W CPU TDP) = {weekly_kwh:,.1f} kWh/week. The intensity gap is {delta_g_per_kwh:.1f} gCO2e/kWh, the {delta_source}.

- **{weekly_kg:,.1f} kg CO2e avoided per week**
- **{yearly_t:,.2f} t CO2e avoided per year**

These figures come from the formula above and were not measured at campus scale.

{model_section}
## Tools used
Python 3.11+, Open-Meteo forecasts (shortwave radiation, 100 m wind, 2 m temperature), U.S. EIA-930 hourly generation by fuel, IPCC AR5 lifecycle emission factors, scikit-learn (`HistGradientBoostingRegressor`), pandas/NumPy, psutil, nvidia-smi, SQLite (WAL mode), Typer and Rich, FastAPI and Uvicorn, and a React/TypeScript/Tailwind/Recharts dashboard. The Meteomatics Weather API client is built in but was not used because the hackathon login expired.

## Limitations
- Texas (ERCOT) only. A California model did worse than assuming today repeats yesterday, so it was dropped.
- This is the grid's average carbon intensity. The true effect of moving one job depends on which power plant responds (the marginal unit), which is not modelled.
- Most of the cut comes from being willing to wait: a fixed timetable that always picks the usually cleanest hour gets most of the saving, and the model adds a little on top.
- Some jobs end up in a dirtier hour than if they had started right away (see "Jobs made dirtier" above).
- Without a physical wall wattmeter, energy is estimated from CPU utilisation x TDP unless an NVIDIA power sensor is present.
- In `--fast-forward` demo mode the job runs immediately, so its saving is projected from the chosen window's forecast.
- Latency-critical workloads (`--urgent`) cannot be deferred.
"""


@app.command()
def report(output: Optional[Path] = typer.Option(None, "--output", "-o", help="Also write the Markdown to a file")) -> None:
    """Print a Devpost-ready Markdown impact report."""
    md = build_report_markdown()
    sys.stdout.write(md)
    sys.stdout.flush()
    if output:
        output.write_text(md, encoding="utf-8")
        console.print(f"\n[green]Wrote {output}[/]")


@app.command()
def serve(host: str = typer.Option("127.0.0.1", help="Bind address (0.0.0.0 exposes job execution to your network)"),
          port: int = typer.Option(8000)) -> None:
    """Start the FastAPI server and background job worker."""
    import uvicorn

    uvicorn.run("wattwindow.api.server:app", host=host, port=port)


if __name__ == "__main__":
    app()
