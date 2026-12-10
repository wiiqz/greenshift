"""~3.5 s of real NumPy linear algebra so CPU power visibly spikes during telemetry sampling.

Usage: python examples/sample_workload.py
"""

import time

import numpy as np

N = 800
ITERATIONS = 15


def main() -> None:
    rng = np.random.default_rng(7)
    start = time.perf_counter()
    a = rng.standard_normal((N, N))
    checksum = 0.0
    print(f"WattWindow sample workload: {ITERATIONS} iterations of {N}x{N} float64 linear algebra", flush=True)
    for i in range(1, ITERATIONS + 1):
        sym = a @ a.T / N                      # symmetric positive semi-definite matrix
        eigvals, _ = np.linalg.eigh(sym)        # full eigendecomposition
        b = sym @ a                             # dense matmul
        a = b / np.linalg.norm(b) * N           # renormalise to keep values bounded
        checksum += float(eigvals[-1])
        print(f"  iter {i:02d}/{ITERATIONS}  top eigenvalue={eigvals[-1]:10.3f}  "
              f"elapsed={time.perf_counter() - start:5.2f}s", flush=True)
    print(f"done in {time.perf_counter() - start:.2f}s  checksum={checksum:.3f}", flush=True)


if __name__ == "__main__":
    main()
