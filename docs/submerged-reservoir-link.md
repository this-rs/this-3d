# Submerged link between two vented reservoirs

`this_3d::hydraulic::SubmergedLink` is an opt-in Rust operator. Use it when
both free surfaces are hydrostatic, the tanks have constant plan areas
and the entire fixed opening stays submerged. In contrast with a passive
receiver, the second tank's head reduces, stops and can reverse flow. Both
tanks are vented to the same pressure and contain the same liquid.

```rust
use this_3d::hydraulic::SubmergedLink;

let link = SubmergedLink::new([0.8, 1.6], 0.1, 0.016, 0.63, 9.81)?;
let mut surfaces_m = [0.9, 0.3];
let receipt = link.advance(&mut surfaces_m, 3.0)?;
// [0.780819574, 0.359590213] metres; +0.095344341 m³ from 0 to 1.
# Ok::<(), this_3d::hydraulic::ExchangeError>(())
```

With head difference `d = h₀ − h₁`, discharge is
`q = C_d A_port sqrt(2g) sign(d) sqrt(|d|)`. Bottom and pressure datum
are common, so submerged port elevation cancels out of the pressure
difference, but determines whether the law is admissible. Defining
`A* = A₀ A₁ / (A₀ + A₁)`, the root of `|d|` decreases at the constant
rate `C_d A_port sqrt(2g)/(2A*)` until it reaches zero. The integrated
volume is the change of head times `A*`, with the original sign. The
weighted equilibrium is between the initial surfaces, so an admitted step
stays submerged. Surface rounding can leave a volume residual: reconstruct
inventories as `Aᵢ hᵢ`; don't use the ideal discharge receipt as a second
authoritative store. Even a rounded step cannot reverse the head. Invalid
inputs never publish a partial state.

The Rust integration test independently integrates both inventories using
pressure and RK4, checks forward and reverse transfer against its oracle,
and tests partitioning, equilibrium, potential-energy decrease, closed/zero-g
controls and atomic rejection. Run `cargo test --locked --test submerged_link
-- --nocapture`. There is no network of ports or simultaneous split-step
coupling here. A partly exposed opening is rejected, not blended into a
one-sided law. The empirical coefficient does not model viscosity, wetting,
pipe inertia, waves or arbitrary geometry. It is not a World or renderer
integration and writes no checkpoint data.

## When the receiver rises into the aperture

Use `this_3d::hydraulic::RectangularSlot` when the vertical slot can be
only partly wetted on one or both sides. For a strip at elevation `z`, the
head jump is `max(h₀ − z, 0) − max(h₁ − z, 0)`. The idealized rate integrates
the signed square root across the finite slot, times width, discharge
coefficient and `sqrt(2g)`. Below both surfaces the head jump is constant;
between them only the donor is wet; above both there is no contribution.
This gives the free-discharge rectangular-slot limit of
[the earlier outlet witness](porous-imbibition.md) and the pressure
difference of `SubmergedLink` when fully drowned.

`discharge` returns the instantaneous rate. Where both sides start above
the top, `advance` reuses the exact `SubmergedLink` step. Otherwise a
bounded backward-Euler solve (up to 64 scalar bisections) updates both
inventories together. It has first-order time accuracy across the wet
transition, not the exact fully submerged time law. Donor drawdown is
limited by the sill and by equalization. Two successive calls at
different timesteps need not agree bitwise; refine the timestep for
convergence. Do not apply a sequence of these pair updates to approximate
simultaneous multi-port coupling without testing permutation symmetry.

The separate `rectangular_slot` integration test crosses both aperture
edges as the receiver rises, compares against directly sampled pressure
strips integrated with RK4, and covers the two limits, reversal, conservation,
monotone potential energy, dry/closed controls, and refusal without state
mutation. Run `cargo test --locked --test rectangular_slot -- --nocapture`.
No mesh inference, viscosity, empirical transition calibration, World hook,
storage or optical change is implied.

## Two submerged ports at a shared tank

`this_3d::hydraulic::SubmergedJunction` is a three-tank stencil with ports
0→1 and 0→2. Both signed discharges use the same old heads. Sum their
volumes at the shared tank and publish all three heights together; two
successive exact pair steps are not equivalent, even if they conserve mass.

This is a fixed, first-order explicit step, not an exact solution or a
general network. It rejects a step that leaves the old minimum-to-maximum
range, increases hydrostatic potential energy (before height rounding),
or exposes an open port. After `TimeStep` try a smaller step; after
`UnsubmergedPort` verify the initial domain before retrying. Zero
conductance means a closed/undriven port and imposes no wet boundary.
Receipts are signed volumes, not rates. On refusal neither branch changes
any surface. No pipe inertia, partially wetted flow, porous material, or
coupling to the engine world is implied.

## Two rectangular ports across wetting regimes

Use `RectangularJunction` for two fixed rectangular openings on three
constant-area tanks (0→1 and 0→2). A branch can be dry, flow over its sill
into air, or be partially or fully drowned. Evaluate both instantaneous
slot discharges from the same head state and apply one checked inventory
update. A closed branch transfers zero regardless of its wetting regime.
The same first-order energy and height guards as the submerged junction
apply. A step that would draw a flowing donor through its sill is refused
without changing any tank; shorten the step before retrying.

This is not a general hydraulic network, second-order method, or coupled
World feature. The reference test integrates pressure strips separately
and then a symmetric equivalent two-tank system with RK4. It checks both
the sill crossing and the top crossing and verifies that the completely
drowned law agrees with the existing simultaneous submerged operator.
