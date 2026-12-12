# Frozen private saturated feasibility regression

Base: `3bdc59644a4a49b090d9c5a9d3149b8928e5f2e9`; this specification and
the copied inputs and proofs precede any new checker or replay measurements.
The values are **already-known exploratory results**, frozen as regressions,
not predictions made before their discovery. `HISTORICAL-PREMEASURE.md` records
the earlier diagnostic's original predeclaration; `MANIFEST.sha256` records
the original artifacts, including the unvendored optimizer and checker hashes.
The historical input paths are provenance only, never runtime inputs.

The ten immutable packets comprise three n=8 saturated lattice witnesses,
three matching theta=1 rejection controls, three nonsaturated C=0.5 controls,
and the S0-B control. Pressure fields are prescribed historical data: do not
regenerate CG, change quantum 2^-52, costs or ceilings, repair witnesses,
retry, or use a zero-field fallback. Exact ideal rational optima, independently
rounded ideal values, and theta-product-realizable lattice values are distinct;
the lattice optimum is not asserted optimal outside its restricted network.

Numerical experimental ceilings (not physical tolerances), SI m³ per step:
W <= 1e-8; Wmax <= 1e-8*h³; P and E <= 64*2^-52;
D <= 1e-8 + 64*2^-52; L <= 2e-8 + 64*2^-52. The existing
32-epsilon certificate quality gate and all 890 previous packets remain intact.
Independent checking must validate packet bytes, metadata, complete unique face
identities and integer prices, exact primal balance, residual reduced costs,
all six metrics and reported upper bounds, CFL and donor inventory prechecks,
rollback sentinels, theta product rounding, zero drift and E, and all positive
phase faces. Bounds are not to be relaxed when a test fails.

Freeze these negative tests before their first execution: packet and proof hash
corruption; duplicate and missing face IDs; flipped endpoint; invalid theta and
one-bit product mismatch; bad q and primal balance; noninteger price; negative
residual reduced cost; and failed budget. Separate integrity-stage rejection
from semantic-validator rejection after the integrity stage. Preserve receiver,
cycle and bottleneck controls including the zero-withholding infeasible cut.

Private test and qualification code only: no production changes, public/direct-q
API, solver, optimizer, dependency, pressure, transport, or harness modifications.
No general-C, n16/n32, momentum, interface, energy, duration, refinement or
physical basin claim. Hydrostatic splitting cannot recover an already lost
2^-60 predictor perturbation; the h versus h/2 geometry question remains open.
