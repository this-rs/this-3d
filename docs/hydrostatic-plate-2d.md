# A vertical hydrostatic plate on a 2D basin

`@this-rs/3d/hydrostatic-plate` exports `createHydrostaticPlate2D`.
It evolves one horizontal rectangular **bed plate** constrained to move
only vertically, in an otherwise flat, closed, strictly wet basin.
The plate is a one-degree-of-freedom mass with a vertical preload,
linear spring and damper, not a free rigid body from World.

```js
import {createHydrostaticPlate2D} from '@this-rs/3d/hydrostatic-plate';

const basin = createHydrostaticPlate2D({
  nx: 13, nz: 9, dx: 0.2, dz: 0.25, gravity: 10, density: 1000,
  depth: Array(13 * 9).fill(0.65),
  plate: {
    footprint: [0.36, 0.48, 1.23, 1.19], // [x0,z0,x1,z1] in metres
    mass: 90, stiffness: 15000, damping: 1100, preload: 4915.05,
  },
});
const receipt = basin.step(0);
const checkpoint = basin.checkpoint();
```

The grid starts at the lower corner (0,0). Arrays are row-major
`x + nx*z`; depth is in m and discharges in m²/s. Preload is an
upward force in N; mass in kg, stiffness in N/m and damping in N·s/m.
Each overlapping cell uses its exact rectangular area fraction `f_i`
in both the raster bed `b_i = f_i*y` and the downward hydrostatic
force `ρ g dx dz Σ f_i h_i`. Positive displacement is upward. The
displaced volume relative to the zero-bed datum is signed
`plateArea*y`. Raising the plate raises the area's integral of
free-surface elevation by the displaced volume, while the actual
water volume `dx dz Σ h_i` remains constant up to roundoff.
It is not a depth or horizontal momentum injection. To initialize
an already raised plate at rest, supply depth measured from
its raster bed, not a flat **depth**.

One accepted 60 Hz tick evaluates the hydrostatic force at the
committed depth, updates the plate velocity from the net force
(support minus weight and water load), then drifts the plate once
with that new velocity. The staged water fluxes use the single
midpoint bed of that stroke for the **whole tick**, even if the
water solver needs multiple CFL substeps. The endpoint bed and both
new states then publish together. This split has no pressure feedback
within the tick, added-mass term or iterative FSI solve. The plate and
the basin are two sides of a [coupling network](coupling-network.md):
`exchange()` returns what passed between them, impulse and swept volume. Support-rate
bounds are admission limits, not a stability proof; upward motion
can reduce downward load, altering the effective stiffness.

Water work is a **diagnostic**: trapezoidal initial/endpoint hydrostatic
load times stroke. Plate fluid work is minus the lagged initial load
times the same stroke. Their signed sum is `exchangeResidual`, the
work mismatch of those two quadratures, not a conservation proof or
a correction fed back into either solver. Neither the work estimate
nor this model is a full mechanical energy ledger.

Grid: 3–256 cells per axis, ≤16,384 total; dx/dz .01–4 m; gravity
.001–100 m/s²; water density 1–25,000 kg/m³; each side of the
footprint ≥1 mm, fully inside the closed basin. Mass .1–100,000 kg,
stiffness 0–10⁶ N/m, damping 0–10⁵ N·s/m and preload 0–10⁷ N, with
`stiffness*dt²/mass ≤ 0.1`, `damping*dt/mass ≤ 0.5`.
Displacement/rest stroke is limited to ±1 m, speed ±0.9 m/s.
Out-of-range motion, invalid wet depth and CFL exhaustion reject the
whole tick. No hidden mechanical stop or dry-state clipping.
Snapshots bind the same producer and authored configuration, not
authenticity. Restore with the same initial input plus the checkpoint;
when storing as JSON explicitly convert water typed arrays with
`(_key, v) => v instanceof Float64Array ? Array.from(v) : v`.

Checks include two fractional grid phases at the same physical area,
a pre-raised equilibrium, a standalone staged fluid control and
first-step signed force/work, and a constant-pressure mechanical
control. In the 13×9 test, the ±165 N preload shift produces a pressure
response of about 80 N and flow along both axes. At 200 ticks the coupled
plate moves about ±16.11 mm, versus ±11.00 mm ignoring the evolving
load. Both trends are for this raster and fixture, not a resolution
claim. The signed paired-work residual is about −0.024 J and the
water-volume error stays below 2×10⁻¹³ m³. Serialize/restore reproduces
each receipt and state exactly for the same build. No claim for
drying, steep free surfaces, general FSI or CFD, native 3D, or
real-time throughput.

## Optional coupling refinement

Set `couplingSubsteps` to 2, 4 or 8 to re-evaluate the fluid load and
the mechanical support between equal internal stages of the same
public 60 Hz tick. The default 1 is the original split. Each stage
uses its own constant midpoint bed for that stage's water CFL
substeps, and its own committed-at-stage-start pressure. This does
not introduce implicit coupling or pressure feedback at every
water CFL interval. The outer step stages everything before commit.

The receipt's initial load, support and net force still refer to the
start of the outer tick; endpoint load/pose and net stroke refer to its
end. The two work terms sum their stage contributions, and their sum
is still the signed quadrature mismatch, not a closed energy balance.
`substeps` totals the water CFL substeps, not the chosen number of
coupling stages. An accepted tick uses at most 256 water CFL substeps
across all stages. If a standalone stage pushes the total above that
cap, the complete tick rejects; worst-case pre-rejection work is 511
water substeps (255 previously staged plus a standalone stage's
own cap of 256). The chosen refinement is bound to the checkpoint.
The original outer-timestep support and stroke bounds still apply.

Validation separates two references: (1) with a plate spanning the
whole basin, the water stays uniform, and the damped mechanical
oscillator and pressure work have closed forms; (2) a partial plate
with a ±1 N preload perturbation uses independent RK4 integration
of the continuous-time **linearized, fixed-grid** shallow-water and
mechanical equations. At 0.25 s on the 13×9 fixture, refinement 1→8
decreased absolute displacement error from about 1.09 µm to 0.166 µm,
endpoint pressure-load error from 0.0299 N to 0.00363 N, and
feedback-only work error from 0.419 µJ to 0.0593 µJ, on either sign.
Feedback-only work subtracts baseline load times stroke; total
pressure work is dominated by that baseline. This is a fixed-grid
small-perturbation temporal test, not continuum spatial convergence
or a guarantee of monotone error at all times. Volume, equal replay,
and late-stage rejection are checked separately.

## Spatial benchmark

Run `node --test web/test/hydrostatic-plate-2d-spatial.test.mjs`.
This witness keeps the 2.4×2 m basin, 0.73×0.61 m footprint, 0.65 m
initial depth and mechanics fixed, with two distinct fractional
placements and both signs of a 1 N perturbation about balanced preload.
It varies the water grid from 12×10 to 96×80. In contrast with the
fixed-grid temporal check above, its reference does not discretize the
product's spatial fluxes. It solves the small-amplitude continuum
equations in reflecting cosine modes, using closed-form rectangle
overlap integrals. For nonzero mode (n,m), the depth coefficient obeys
`h_nm'' = -ω_nm² (h_nm + f_nm*y)`, where `f_nm` is the footprint
coefficient and `ω_nm² = gH[(nπ/Lx)² + (mπ/Lz)²]`. The zero mode is
constant. Modal pressure feeds the plate equation, and feedback work
integrates the load anomaly against plate velocity.

At 0.4 s, the absolute X-mode error decreases from 0.337–0.409 µm to
0.083–0.096 µm; Z mode from 0.144–0.207 µm to 0.055–0.071 µm. Load
error falls from 0.179–0.194 N to 0.017–0.019 N and feedback-only work
error from 6.53–6.88 µJ to 0.68–0.77 µJ. Work is measured against the
same baseline load times stroke as in the temporal check. No favourable
phase is assumed: at the second placement the coarse-to-middle Z error
actually rises slightly. A throwaway mutant omitting the Z-direction bed
flux fails the witness. Total-water-volume error is below 3×10⁻¹³ m³;
plate/work signs and exact mid-run serialized resume also pass.

For each sign and placement, changing the finest product grid from
4 to 8 temporal subdivisions changes each reported observable by less
than half its finest spatial-reference discrepancy. Changing the modal
reference from 48 to 72 modes per direction (and 900 to 1200 integration
steps) likewise moves each observable less than half that discrepancy.
These sensitivity comparisons are not exact error partitions; the
reference's feedback-work sensitivity itself approaches that half-error
threshold. This supports a bounded low-amplitude convergence witness,
not an inferred spatial order, sharp-edge validation, or accuracy
certification for other sites, loads or times.

## Reciprocal dynamic check with two disjoint plates

`createHydrostaticPlatePair2D` uses one common closed basin, with two disjoint
rectangles that may not share a raster cell. The two mechanical updates see
one committed pressure field at each coupling stage; the water, both plates
and their work ledgers publish together. This does not model two immersed
free rigid bodies. See the [static, rollback and replay controls](../web/test/hydrostatic-plate-pair-2d.test.mjs).

Run the independent dynamic check from the repository root:

```sh
node --test web/test/hydrostatic-plate-pair-spatial.test.mjs
```

The 2.8 × 1.8 m basin starts with uniform 0.65 m depth. The rectangles have
their fixed physical coordinates at every resolution; the nearer and
farther edge gaps along X are 0.25 m and 1.15 m. For each placement, apply
±1 N from balanced preload to either plate and measure the other at 0.6 s.
A separate continuum small-amplitude reference expands the linearized
reflecting-basin equations in cosine modes with exact rectangle overlaps.
Both plate displacements drive each depth mode, and both plate equations use
its pressure. No product raster, finite-volume flux or coupling step is used
by the reference. The continuum receiver load anomalies at that endpoint are 12.36–14.07 mN
for the near gap and 9.93–11.00 mN for the far gap, in absolute value.
Receiver feedback work subtracts baseline load times stroke
from the product water-work diagnostic, not from a closed energy ledger.

| Receiver error, 14×9 → 112×72 | Near gap | Far gap |
| --- | ---: | ---: |
| Displacement (µm) | 0.2915 → 0.1753 | 0.2407 → 0.0793 |
| Pressure load (mN) | 1.071–1.203 → 0.409–0.428 | 1.887–1.994 → 0.089–0.102 |
| Feedback work (nJ) | 18.80–20.41 → 7.31–7.92 | 0.971–1.092 → 0.421–0.469 |

At the finest grid the pressure-load errors are 3.04–3.31% (near) and
0.81–1.03% (far) of the corresponding continuum load anomalies. The table
compares the final displacement/load sample and work integrated to that
sample; it is not a comparison of the full pressure or motion waveform.

These regression gates were set after exploratory evaluation of the same
fixture; they are not blinded predictions. The near displacement error
first increases at 28×18 and load error is not monotone there either. At the
finest grid and this time, interchanging the actuated plate changes receiver
displacement by less than 0.1 nm; the pressure and work magnitudes need not
match between unlike receivers. Across the accepted runs, volume drift is
below 3×10⁻¹³ m³ and cumulative paired-work mismatch is below 8×10⁻⁸ J.
The latter measures a difference between two quadratures, not total energy
error. A balanced negative control remains stationary. Exact serialized
resume is checked at the intermediate grid, and a disposable mutant that
freezes the receiver pressure fails the dynamic response check.

Varying modal truncation from 42 to 58 modes per direction and RK4 resolution
from 864 to 1,152 steps moves each receiver observable by less than half the
finest product discrepancy in this fixture. This is a joint sensitivity check,
not separate temporal and spatial error bounds. The measured near/far
contrast applies at this endpoint only; no universal spatial order, sharp-edge
validation, distance law, physical energy closure, or general FSI is claimed.
