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
within the tick, added-mass term or iterative FSI solve. Support-rate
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
