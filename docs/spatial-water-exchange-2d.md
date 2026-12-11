# 2D water/World exchange

`@this-rs/3d/spatial-water-exchange` exports
`createSpatialWaterExchange2D`. The host commands a horizontal impulse
to the water (or enables local drag); one isolated unit cube in a private zero-gravity World
takes the opposite impulse at its centre of mass. SI units throughout.

```js
import {createSpatialWaterExchange2D} from '@this-rs/3d/spatial-water-exchange';

const model = await createSpatialWaterExchange2D({
  nx: 5, nz: 5, dx: 1, dz: 1, density: 1000, bodyMass: 2,
  initialBodyPosition: [0.30, 0.60], depth: Array(25).fill(0.6),
});
try {
  const receipt = await model.step(0, [0.25, -0.10]); // water [Jx,Jz], N·s
  const checkpoint = model.checkpoint();
} finally {
  model.dispose();
}
```

Grid cell centre coordinates are
`((i + 0.5 - nx/2)*dx, (j + 0.5 - nz/2)*dz)` in metres;
array index is `i+nx*j`. The basin is flat, reflecting, strictly wet
(depth at least 1 µm); no periodic seam, wet/dry selection, terrain,
external World, or arbitrary other bodies. Both the actual pre-step and
actual post-step projected COM must be within the half-open rectangle
from the first cell centres (included) to the last centres (excluded).
Only a complete interior four-centre stencil is used, including nominally
zero-weight corners. No wrap, extrapolation, or dropping neighbours.
Opt out of the source with `step(tick)`; it still advances both parts.

On each of the four adjacent centres, a bilinear weight computed from
the pre-step **actual** COM scales the same input vector, and discharge
increments are `weight * J / (density * dx * dz)`. The weights sum to
one and their position-weighted sum is the projected COM. Therefore the
source update alone has zero net horizontal impulse and zero net planar
moment (convention `x*pz - z*px`) about any origin in exact arithmetic.
For local cell centres (0,0), (1,0), (0,1), (1,1) and COM (.30,.60), the
weights are approximately (.28,.12,.42,.18). In the worked example,
a nearest-centre update instead creates a spurious moment of about
−0.07 kg·m²/s. The zero-moment accounting applies at the source, not to
the state after transport: the shallow-water fluxes and reflective
wall pressure can redistribute momentum or react on the basin.

An advance stages a fluid source then an autonomous fluid flux step
and a speculative restored World step. Neither is published unless
both succeed. The common public clock is the integer 60 Hz World tick.
The inner autonomous fluid clock records only the last private stage
(0 at initial creation or 1/60 s afterwards); use the public clock.
Snapshots are trusted same-build checkpoints binding both producers,
authored configuration and clocks, with detached state. No migration or
attestation. Both the initial and next World COM are checked; a body
going out of the interior rejects rather than wrapping.

Bounds: 3–256 cells per axis and 16,384 total; cell dimensions .001–4 m;
density 1–25,000 kg/m³; body mass .01–25,000 kg; horizontal impulse norm
≤10,000 N·s; body speed ≤100 m/s. Initial and staged water also obey the
strict standalone solver bounds, including CFL budget. A per-cell
discharge update whose measured storage error exceeds 10⁻⁸ of the full
component impulse is rejected. Each measured Rapier body component
must agree with the requested component within the smaller of 1% of its
magnitude and `8*2^-23 * mass * max(|v_before|, |v_predicted|, |J/mass|)`.
A requested zero requires no measured change on that axis. Commands
too small to be representable can reject with no state change; the
receipt reports the actual measured body impulse. Conservation is not
claimed bit-exact across the f64 fluid and f32 World.

Tests reconstruct the post-source water fields independently, advance
the standalone solver, and compare the transported fields; check both
signs and an actual body impulse; exercise no-source baseline,
exact moving checkpoint resume, and rejected speculative steps.
This module is not a displacement or buoyancy model, collision or
free-surface coupling, 3D fluid dynamics, or a real-time throughput design.

## Automatic local horizontal drag

Set `dragCoefficient` to opt in (0–1,000 kg/s) and call
`model.step(tick)` with no vector. Passing a vector, even zero, is an
error in this mode. A coefficient of zero gives the baseline, but
checkpoint identity still distinguishes it from manual mode. Omitting
the option keeps the prescribed/zero source behaviour above.

Freeze the actual body mass `M`, wet cell masses `m_i = ρ dx dz h_i`,
and actual COM interpolation weights `w_i` for the *source split*.
For horizontal slip `s = v_body - Σ w_i v_i` and scalar mobility
`K = 1/M + Σ w_i²/m_i`, the water impulse is
`J = (1 - exp(-dragCoefficient * K * dt)) * s/K`. The transpose of
sampling scatters `w_i J` to the cells and the World receives `-J`.
In exact arithmetic the split source preserves horizontal momentum
and planar moment, shrinks slip by `exp(-dragCoefficient * K * dt)`
without reversing it, and changes kinetic energy by
`-(1 - exp(-2 * dragCoefficient * K * dt)) * |s|²/(2K)`.
This is frozen local linear relaxation, not calibrated fluid resistance.

Finite precision matters near co-motion: the water uses f64 and the
World uses f32. The existing per-component impulse storage and body
checks still apply, and automatic mode also rejects a positive measured
source kinetic-energy change in the fixed World frame. It computes
this from each actual momentum change times the corresponding mean of
pre/post source velocities, without subtracting total energies.
Commands close to co-motion may therefore fail atomically, not be
clipped or silently converted to a different source. Exactly equal
local velocity gives zero source impulse. The exact no-overshoot result
describes the analytic split, not arbitrary rounding at zero slip.
Neither that result nor the measured check applies after pressure/flux
transport or to other reference frames with rounded net momentum.

The nonuniform-depth test uses an independent frozen-mass oracle:
15 and 1,000 kg/s retain respectively 0.882381 and 0.000238 of the
pre-source slip (energy losses 0.114839 and 0.518686 J on that fixture).
Standalone post-source transport, equal velocity, both components,
same-configuration replay and rejected bounds are tested separately.
