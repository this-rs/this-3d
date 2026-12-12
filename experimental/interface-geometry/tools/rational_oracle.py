#!/usr/bin/env python3
"""Independent exact-rational inclusion/exclusion oracle; no third-party deps.

Unlike production (polygon integrals), this evaluates the truncated-power
formula using Fraction arithmetic, including tiny normal products. The inputs
are the exact binary64 values consumed by Rust, not their decimal intentions.
Run with --check to reproduce the tracked fixture byte for byte.
"""
from fractions import Fraction as Q
from itertools import combinations
from pathlib import Path
import sys


def volume(normal, offset):
    scale = max(map(abs, normal))
    weights = [Q.from_float(abs(x / scale)) for x in normal if x != 0]
    t = Q.from_float(offset)
    degree = len(weights)
    result = Q(0)
    for size in range(degree + 1):
        for subset in combinations(weights, size):
            height = max(t - sum(subset), Q(0))
            result += (-1) ** size * height ** degree
    divisor = 1
    for i, weight in enumerate(weights, 1):
        divisor *= i * weight
    return float(result / divisor)


def fixture():
    normals = [(0., 0., 1.), (0., 1., 1.), (1., 1., 1.), (1., 2., 3.),
               (2., 3., 7.), (2. ** -40, 2. ** -20, 1.),
               (1e-150, 1e-80, 1.), (0., 2. ** -500, 1.),
               (2. ** -1022, 1., 1.), (1., -2., 3.)]
    state = 0xC0FFEE
    for _ in range(80):
        values = []
        for _ in range(3):
            state = (1664525 * state + 1013904223) & 0xFFFFFFFF
            values.append(float(1 + state % 127))
        normals.append(tuple(values))
    rows = ["# nx,ny,nz,corner_offset,exact_rational_fraction_rounded_to_f64"]
    for normal in normals:
        w = sorted(abs(x / max(map(abs, normal))) for x in normal)
        support = (w[0] + w[1]) + w[2]
        offsets = [support * k / 64 for k in (0, 1, 2, 7, 16, 31, 32, 33, 48, 63, 64)]
        # All topology transitions, plus fixed near-corner volume witnesses.
        offsets += [w[0], w[1], w[0] + w[1], w[2], 1e-6, support - 1e-6]
        for t in offsets:
            expected = volume(normal, t)
            rows.append(",".join(repr(x) for x in (*normal, t, expected)))
    return "\n".join(rows) + "\n"


if __name__ == "__main__":
    path = Path(__file__).resolve().parents[1] / "tests" / "rational-oracle.csv"
    result = fixture()
    if sys.argv[1:] == ["--check"]:
        if path.read_text() != result:
            raise SystemExit("oracle fixture is not reproducible")
    elif not sys.argv[1:]:
        path.write_text(result)
    else:
        raise SystemExit("usage: rational_oracle.py [--check]")
    print(f"exact-rational oracle: {len(result.splitlines()) - 1} cases")
