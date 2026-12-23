# A hydrostatic plate under a reflecting 1D reach

`@this-rs/3d/hydrostatic-plate` is a narrow headless co-simulation: one
prescribed-footprint bed patch beneath a strictly wet, unit-width reflecting
reach. The patch can occupy a full cell or a physical interval across cells.
It can only translate vertically against a linear spring, preload and damper.
The supported water columns push it down, and the patch raises or lowers the
bed seen by the conservative fluid solver. No fluid depth or discharge source
is injected, and no mesh or body world is created.

```js
import {createHydrostaticPlate1D} from '@this-rs/3d/hydrostatic-plate';

const model = createHydrostaticPlate1D({
  cellWidth: 0.25, // metres, 1 m span
  gravity: 9.81, density: 1000,
  depth: Array(41).fill(0.6),
  plate: {interval: [5, 5.25], mass: 50, preload: 1982, stiffness: 8000, damping: 500},
});
const receipt = model.step(0);
const checkpoint = model.checkpoint();
```

Use either `plate.cell` (legacy zero-based index of one full cell) or
`plate.interval: [start,end]`, not both. Interval coordinates are physical
metres from the left reflecting wall, with `0 ≤ start < end ≤ n Δx`, and are
fixed as the grid is refined. At a fractional edge the bed elevation in
cell i is its authored base plus `fᵢ z`, where `fᵢ` is the covered fraction
of that cell. The bed increment is `fᵢ Δz`; with a one-metre span this
displaces the geometric volume `(end−start) Δz` rather than whole touched
cells, without changing the amount of water.

At the start of each accepted tick `Δt = 1/60 s`, compute the generalized
downward fluid load `Fwater = ρ g Σ Δx fᵢ hᵢ` from the committed columns.
The same weights are used for pressure and bed motion. The solver's generic
`actuatedDownwardLoad` diagnostic counts each touched cell in full and is
not used here. With upward displacement `z`, velocity `v`, weight `mg`, rest displacement `z₀`, and
upward preload `P`, the net upward load is
`P − k (z − z₀) − c v − mg − Fwater`. Based on that start-of-tick load,
update velocity by `Δt Fnet / m` and use the new velocity for displacement.
The shallow-water solver then starts from the committed cell-average depth
and discharge with the actual prior bed, advancing one whole tick with the
weighted linear ramp over the footprint. Commit both states only if both
stages pass.

This is staggered, not iterated: the pressure force is sampled once per
accepted tick and uses the updated water column on the next tick, **not**
at every water CFL substep. The plate and the water are two sides of a
[coupling network](coupling-network.md): `exchange()` returns what passed
between them since the model was made, the impulse of the load and the volume
the plate has swept, and what the account of the plate missed. The figures of
this page are those the model had when it had a step of its own. The receipt exposes the start-of-tick force
balance, the accepted stroke and the signed water-side hydrostatic work
computed by the bed-ramp quadrature. Raising the bed does positive work on
the water; lowering it does negative work. The discrete water work
quadrature is not necessarily equal to the negative work of the frozen
water load on the plate. It is not a claim of exact coupled energy or
vertical momentum conservation, no numerical added-mass validation, and no
qualification of vertical flow, three-dimensional pressure, dry interfaces,
moving unrestricted bodies, or immersive CFD. The closed reflecting solver
preserves the water volume within its numerical precision.

Bounds: 3–256 cells, `Δx` 0.01–4 m, fluid density 1–25,000 kg/m³, gravity
0.001–100 m/s², initial depth 10⁻⁶–10⁴ m and solver-admissible discharge, and
authored bed elevations ±100 m. Plate mass 0.1–100,000 kg, rest/initial
displacement and accepted stroke position within ±1 m, speed within
±0.9 m/s, upward preload 0–10⁷ N, stiffness 0–10⁶ N/m, damping 0–10⁵ N·s/m.
Require `k Δt²/m ≤ 0.1` and `c Δt/m ≤ 0.5`; these are fixed-tick input
guards, not a general stability guarantee. A predicted out-of-range pose
or solver failure rejects the tick; the engine does not clamp motion,
deposit extra water, or silently apply a hard stop. Time is derived from
the integer tick (up to 1,000,000), not from accumulated local ramp clocks.

Snapshots are trusted same-producer states with matching complete authored
inputs, including the choice of cell or exact interval. Use the receipt's
`atTick` to replay a run; there is no additional per-tick host force input. Restoring retains both committed
states and accumulated water work exactly. The wrapper constructs a separate
small water solver with a local ramp on every attempted tick; it makes
copies for staging/atomicity and is not a zero-allocation or throughput
claim. The model exposes no native, signed device, or renderer validation.

Keep the original authored options (including the original initial
`depth`, `discharge`, and plate configuration) for restore. Do not feed the
checkpoint water back as the authored input. For binary local transfer,
`structuredClone(checkpoint)` preserves the typed arrays. For JSON, encode
both arrays explicitly; stringifying a `Float64Array` directly produces an
object with numbered keys, not a compatible array:

```js
const encoded = JSON.stringify({
  ...checkpoint,
  water: {
    depth: Array.from(checkpoint.water.depth),
    discharge: Array.from(checkpoint.water.discharge),
  },
});
const snapshot = JSON.parse(encoded);
snapshot.water.depth = Float64Array.from(snapshot.water.depth);
snapshot.water.discharge = Float64Array.from(snapshot.water.discharge);
const resumed = createHydrostaticPlate1D({ ...originalOptions, snapshot });
```

The public-entry tests use a uniform preloaded plate that is exactly
immobile versus the independent reflecting base solver. Two signed
one-tick loads check the independent mechanical update, the LLF mass
exchange at the stepped faces and water work; the next tick must read the
new pressure. A separate nonuniform-bed trial checks exact restore with
nonzero waves and work, and atomic rejection of unsafe motion or an
exhausted water CFL budget.

### Fractional edges and grid refinement

Let `ℓ=end−start`, `L=nΔx`, and `H` be the original uniform depth.
In a fixed-volume still-water configuration with plate displacement `z`,
the cell depth is `hᵢ = H + (ℓ/L − fᵢ) z`. The discrete slope of load with
respect to displacement is
`ρg (ℓ²/L − Σ Δx fᵢ²)`. The ideal sharp-footprint slope is
`ρg (ℓ²/L − ℓ)`. Their difference is nonnegative and at most
`ρg Δx/2` for two fractional edge cells. Grid-aligned footprints match
the sharp slope; refinement reduces the error bound, not necessarily
every measured error monotonically as edge phase changes.

At `L=8 m`, `H=0.6 m`, `ℓ=1.30 m`, `ρ=1000 kg/m³`, both authored
phases [3.17, 4.47] and [3.295, 4.595] give 7,651.8 N at zero displacement
with 16 cells. Whole-cell counting would instead give 8,829 or 11,772 N.
For the first phase, the 16/32/64/128-cell held slopes are −9,303.31,
−9,887.99, −10,174.44 and −10,404.00 N/m, versus the sharp −10,680.64 N/m.
Tests also compare held states, actual release in each phase on 16/64
cells, signed work, remote waves, volume and checkpoint replay. This
qualifies a cell-averaged footprint, not pointwise pressure at a sharp edge
or convergence of arbitrary trajectories.
