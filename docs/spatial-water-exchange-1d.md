# Experimental spatial water exchange

`@this-rs/3d/spatial-water-exchange` owns one real dynamic World cube and
a flat, periodic, unit-width 1D shallow-water reach. The impulse is
either supplied by a trusted host or computed from local linear drag.
The adapter sends it to the water cell
under the cube's pre-step center and sends an equal and opposite wrench to
the cube through the public World API. The body coordinate remains
unwrapped; only the mapping to the periodic water grid wraps. The single
body starts at (0, 2, 0), above the fixed floor in zero gravity; no other
bodies, contacts, controllers, or external fields can be authored.

```js
import { createSpatialWaterExchange1D } from '@this-rs/3d/spatial-water-exchange';

const model = await createSpatialWaterExchange1D({
  bodyMass: 2, initialBodyVelocity: 2, cellWidth: 0.2, density: 1000,
  depth: Array(81).fill(1),
});
try {
  const receipt = await model.step(0, 1.25);
  console.log(receipt.cell, model.state().bodyVelocity); // 40, 1.375 m/s
} finally {
  model.dispose();
}
```

The public clock is the common World tick at 60 Hz, with displayed time
defined as tick × (1/60 s), not repeated addition of a fluid clock.
The autonomous water solver advances one interval from time zero inside
each stage; no hidden water time accumulates between ticks or after restore.
Each async step stages
the autonomous water update from detached arrays, then advances an independent
World restored from the current snapshot. It publishes only after both
succeed and the isolated body still has no off-axis motion and the expected
streamwise momentum change within a floating-point tolerance. Readers see
the prior pair while staging. A competing or stale step is rejected. An
error during staging, including after mutation of the speculative World,
leaves the live pair untouched. This full copy-per-tick strategy is an
experimental correctness reference, not a real-time throughput design.

Run `node web/examples/spatial-water-exchange.mjs` after installing the
web dependencies to measure it. Two local Mac ARM64 / Node 24 runs of
the 81-cell witness (10 warm-up, then 100 timed steps) took 17–22 ms p50
and 54–62 ms p95 per staged tick, against a 16.7 ms real-time budget.
The World snapshot byte buffer was 5,004 bytes; the two water arrays
were 1,296 bytes. These are serialized payload sizes, not heap or peak
memory usage. Each step temporarily holds both Worlds plus water
staging buffers.

The admitted domain is 3–256 cells, width 0.001–4 m each, density 1–25,000
kg/m³, cube mass 0.01–25,000 kg, signed speed at most 100 m/s, and signed
impulse at most 10,000 N·s. Any explicitly supplied impulse (including
zero) requires the selected cell to be wet, and water CFL and speed bounds
still apply. In manual mode, omit the impulse to advance both solvers with no coupling force,
including over dry cells. Trusted same-build
`checkpoint()` contains the World snapshot and both water arrays;
restore using the same options plus the complete paired `snapshot`.
Snapshots are not authenticated, do not accept hostile input, and carry
no cross-version or distributed retention guarantee.

In the 81-cell witness, the cube starts with 4 kg·m/s, transferring
1.25 N·s to one cell. The real body retains 2.75 kg·m/s and the water
receives 1.25 kg·m/s in its channel integral, to floating-point rounding.
The receipt distinguishes the intended World impulse from the actual
body momentum change measured from Rapier's f32 velocity;
volume is unchanged. The pulse reaches cells initially untouched by the
source; a no-exchange control stays still in the fluid. In the 100-tick
timed witness, maximum residual versus expected total momentum was
8.9×10⁻¹⁶ kg·m/s, and maximum volume drift was 2.5×10⁻¹⁴ m³. Paired continuation
from tick 30 reproduces accepted receipts and state, and a fault-injected
staged World with vertical gravity rejects without partial publication.

## Optional local drag

Set `dragCoefficient` in [0, 1000] kg/s and call `step(atTick)` without
an impulse. Explicit impulse input is rejected in this mode, even zero.
For an already-wet sampled cell (depth at least 10⁻⁶ m), the source split
uses its pre-step velocity `q/h` and mass `density × h × cellWidth × 1 m`,
and the body's actual Rapier mass and world-X speed. For those two fixed
masses `M` and `m`, linear drag of strength `k` decays relative speed by
`exp(−k × (1/m + 1/M) × Δt)`. The source uses the exact integrated
exchange for this isolated pair, then the ordinary shallow-water flux
moves the perturbed water. The same receipt and staged-commit path are
used as for host-directed impulses; checkpoints bind the chosen mode
and coefficient.

Zero drag, equal represented speeds, and a sampled cell below the wet
threshold produce no reaction for that tick; water fluxes still advance.
The comparison uses actual solver values, not authored f64 decimal equality
with Rapier's f32 speed. There is no relative-speed deadband. A tiny
computed impulse can be smaller than the change representable in the
body's f32 velocity; the receipt reports requested and measured body
impulses separately. The continuous local source law dissipates relative
kinetic energy. This is not a monotonic energy claim for rounded body
state or the subsequent finite-volume wave transport.

The one-tick witness starts from actual f32(0.1) m/s on the body and
−0.3 m/s in a 0.7 m deep cell. It computes +0.049239745 N·s for the
water; the body actually transfers 0.049239755 N·s and slows to
0.075380124 m/s. An independent analytic source and flux-only
transport reproduce the split. Reversing the speeds reverses the impulse.
Over 30 ticks, compared with k=0, the perturbation reaches cells five
away from the source; total momentum drift stays below 3×10⁻⁷ kg·m/s
in that fixture, and paired restore reproduces accepted receipts.

There is no buoyancy, immersion check, displaced volume, interfaces,
or geometric hydrodynamic drag. The cell is selected only by streamwise
body position. This does not claim reciprocal free-surface physics for
general scenes, transverse movement, or 2D/3D CFD.
