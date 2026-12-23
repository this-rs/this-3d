# Experimental reciprocal horizontal drag

`@this-rs/3d/reciprocal-drag` runs one isolated dynamic unit cube from
`@this-rs/3d/world` in zero gravity, safely above its floor, and one
fluid parcel represented by its mass and streamwise momentum. It is
a two-mass momentum exchange along world +X, not a shallow-water,
viscous-channel, or prescribed-buoyancy integration. The parcel has
no spatial extent, position, pressure, or free surface. The model
does not displace water or generate wakes or torque.

Run the public example from a checkout:

```sh
npm --prefix web ci --ignore-scripts
node web/examples/reciprocal-drag.mjs
```

The two masses are in kg (0.01–25,000), signed initial speeds in
m/s (±100, default zero), and the linear drag coefficient `k` in
kg/s (0–1000). The solver uses the body's actual World physics mass. If both authored
speeds are exactly equal, the parcel starts at the same backend-rounded
speed as the World body. Distinct authored speeds are not canonicalized
together; there is no per-tick deadband.
On its 60 Hz tick, the isolated coupled equations are
`m_b du/dt = −k(u−v)` and `m_f dv/dt = +k(u−v)`.
Their relative speed decays exponentially with rate
`k(1/m_b + 1/m_f)`. The adapter integrates that exchange over the
tick and submits a World wrench with equivalent mean force `J/Δt`.
This reproduces the intended change of streamwise momentum up to
World floating-point error, not the exact continuous trajectory within
a tick. The receipt exposes the accepted World input, the intended
rigid impulse in kg·m/s, and the equal-and-opposite parcel impulse.

The parcel and the World are two sides of a
[coupling network](coupling-network.md): the parcel goes first, the World
last, both or neither. `exchange()` returns the momentum that has passed
and what the account of the parcel missed.

The host passes the expected current tick to `step(atTick)`. The
parcel only commits after World accepts the wrench; wrong ticks are
rejected without updating either state. A trusted same-build
`checkpoint()` contains both the underlying World snapshot and the
parcel momentum at the same tick. Restore by constructing a new
adapter with the same options plus that checkpoint as `snapshot`.
Pass the whole paired object unchanged; the World snapshot alone
does not restore the fluid state. Retrying an already accepted tick is
rejected. This is not a distributed exactly-once protocol or a
cross-version snapshot format.

For 2 kg at 1 m/s, 8 kg at rest and k = 1.6 kg/s, the one-second
analytic result is 0.49430355 and 0.12642411 m/s, with momentum
2 kg·m/s and kinetic energy 0.30826823 J. The fixture measures
0.49430332 and 0.12642411 m/s, 1.99999953 kg·m/s and 0.30826799 J
on the tested build. Momentum is checked each tick, and kinetic
energy falls in the coupled case. Zero drag or equal speeds leave
velocities unchanged. Replaying only the accepted wrenches in an
independent World reproduces the body checkpoint; restoring both
systems at tick 30 reproduces the paired continuation.
