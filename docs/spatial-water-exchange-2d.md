# Prescribed 2D water/World exchange

`@this-rs/3d/spatial-water-exchange` exports
`createSpatialWaterExchange2D`. The host commands a horizontal impulse
to the water; one isolated unit cube in a private zero-gravity World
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
This is one-way **prescription** of the exchange with reciprocal
application, not a computed drag law, displacement, buoyancy,
collision/free-surface coupling, 3D fluid dynamics, or a real-time
throughput design.
