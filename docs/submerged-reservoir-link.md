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
