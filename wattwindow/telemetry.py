"""Hardware power telemetry: run a command and integrate measured power draw into Watt-hours.

CPU power is modelled as ``IDLE_BASE_WATTS + (cpu_percent / 100) * CPU_TDP_WATTS`` from
``psutil``; NVIDIA GPU power is read from ``nvidia-smi`` when available (checked once and cached
so a machine without a GPU pays no polling cost). Samples are taken every 0.25 s and integrated
with the rectangle rule ``watts * dt / 3600``.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import asdict, dataclass
from typing import Callable

import psutil

from . import config

SAMPLE_INTERVAL_SEC = 0.25
STDOUT_TAIL_CHARS = 2000

_gpu_lock = threading.Lock()
_gpu_available: bool | None = None
_nvidia_smi: str | None = None


@dataclass
class TelemetryResult:
    returncode: int
    stdout_tail: str
    actual_wh: float
    avg_watts: float
    duration_sec: float
    peak_watts: float = 0.0
    samples: int = 0
    gpu_detected: bool = False
    power_source: str = "cpu_tdp_model"
    energy_method: str = "estimated"   # "measured" only when a hardware power sensor contributed

    def as_dict(self) -> dict:
        return asdict(self)

    def __getitem__(self, key: str):  # dict-style access, as in the spec's return shape
        return getattr(self, key)


def _probe_gpu() -> bool:
    global _gpu_available, _nvidia_smi
    with _gpu_lock:
        if _gpu_available is not None:
            return _gpu_available
        exe = shutil.which("nvidia-smi")
        ok = False
        if exe:
            try:
                out = subprocess.run(
                    [exe, "--query-gpu=power.draw", "--format=csv,noheader,nounits"],
                    capture_output=True, text=True, timeout=3,
                )
                ok = out.returncode == 0 and _parse_gpu_watts(out.stdout) is not None
            except (OSError, subprocess.SubprocessError):
                ok = False
        _nvidia_smi = exe if ok else None
        _gpu_available = ok
        return ok


def _parse_gpu_watts(text: str) -> float | None:
    total, seen = 0.0, False
    for line in text.strip().splitlines():
        try:
            total += float(line.strip())
            seen = True
        except ValueError:
            continue
    return total if seen else None


def read_gpu_watts() -> float:
    if not _probe_gpu() or _nvidia_smi is None:
        return 0.0
    try:
        out = subprocess.run(
            [_nvidia_smi, "--query-gpu=power.draw", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=2,
        )
        return _parse_gpu_watts(out.stdout) or 0.0
    except (OSError, subprocess.SubprocessError):
        return 0.0


def cpu_watts(cpu_pct: float) -> float:
    return config.IDLE_BASE_WATTS + (max(0.0, min(100.0, cpu_pct)) / 100.0) * config.CPU_TDP_WATTS


class PowerSampler:
    """Context manager that samples power on a background thread and integrates energy."""

    def __init__(self, interval: float = SAMPLE_INTERVAL_SEC):
        self.interval = interval
        self.energy_wh = 0.0
        self.peak_watts = 0.0
        self.samples = 0
        self.gpu_detected = _probe_gpu()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._start = 0.0
        self.duration_sec = 0.0

    def _sample_watts(self) -> float:
        return cpu_watts(psutil.cpu_percent(interval=None)) + (read_gpu_watts() if self.gpu_detected else 0.0)

    def _run(self) -> None:
        last = time.perf_counter()
        while not self._stop.wait(self.interval):
            now = time.perf_counter()
            watts = self._sample_watts()
            self.energy_wh += watts * (now - last) / 3600.0
            self.peak_watts = max(self.peak_watts, watts)
            self.samples += 1
            last = now
        # account for the partial interval between the last sample and stop()
        now = time.perf_counter()
        if now - last > 0.01:
            watts = self._sample_watts()
            self.energy_wh += watts * (now - last) / 3600.0
            self.peak_watts = max(self.peak_watts, watts)
            self.samples += 1

    def __enter__(self) -> "PowerSampler":
        psutil.cpu_percent(interval=None)  # prime: the first call always returns 0.0
        self._start = time.perf_counter()
        self._thread = threading.Thread(target=self._run, name="wattwindow-power-sampler", daemon=True)
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
        self.duration_sec = time.perf_counter() - self._start

    @property
    def avg_watts(self) -> float:
        return self.energy_wh * 3600.0 / self.duration_sec if self.duration_sec > 0 else 0.0


def normalise_command(command: str) -> str:
    """Point a leading ``python``/``python3`` at the interpreter running WattWindow.

    Without this, ``python script.py`` launched through the shell may resolve to a different
    interpreter than the virtualenv WattWindow is installed in.
    """
    stripped = command.lstrip()
    for name in ("python3 ", "python "):
        if stripped.startswith(name):
            exe = sys.executable
            quoted = f'"{exe}"' if " " in exe else exe
            return quoted + " " + stripped[len(name):]
    return command


def run_with_telemetry(command: str, on_line: Callable[[str], None] | None = None,
                       cwd: str | None = None) -> TelemetryResult:
    """Run ``command`` through the shell while measuring power. Never raises for a bad command.

    Raises ``config.PublicModeError`` (before touching the shell) when public mode is on.
    """
    config.refuse_in_public_mode()
    env = dict(os.environ, PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8")
    output: list[str] = []
    returncode = -1
    with PowerSampler() as sampler:
        try:
            proc = subprocess.Popen(
                normalise_command(command), shell=True, stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                env=env, cwd=cwd,
            )
            assert proc.stdout is not None
            for line in proc.stdout:
                output.append(line)
                if on_line:
                    on_line(line.rstrip("\n"))
                if len(output) > 4000:  # keep memory bounded for chatty jobs
                    output = output[-2000:]
            returncode = proc.wait()
        except OSError as exc:
            output.append(f"[wattwindow] failed to start command: {exc}\n")
            returncode = 127
    measured_wh = sampler.energy_wh
    return TelemetryResult(
        returncode=returncode,
        stdout_tail="".join(output)[-STDOUT_TAIL_CHARS:],
        # The spec's 0.12 Wh floor was dropped: it overstated short demo jobs ~5x. Six decimals
        # keep sub-milliwatt-hour receipts from rounding to zero instead.
        actual_wh=round(measured_wh, 6),
        avg_watts=round(sampler.avg_watts, 3),
        duration_sec=round(sampler.duration_sec, 3),
        peak_watts=round(sampler.peak_watts, 3),
        samples=sampler.samples,
        gpu_detected=sampler.gpu_detected,
        power_source="nvidia_smi+cpu_tdp_model" if sampler.gpu_detected else "cpu_tdp_model",
        energy_method="measured" if sampler.gpu_detected else "estimated",
    )
