# Field and compliant oscillator: reciprocal work witness

Run with Node 24, without dependencies or networking:

```sh
node examples/field-work-port/run.mjs
node --test examples/field-work-port/witness.test.mjs
```

This headless experiment extends the [coupling witness](../coupling-ports/README.md)
from inventory transfer to bidirectional mechanical work. It uses a two-cell
displacement field with masses 1 and 2 kg, grounding stiffnesses 1 and 2 N/m,
and a shared face spring of 1 N/m. An independent oscillator has mass 3 kg
and stiffness 4 N/m. All positions are in metres, velocities in m/s, forces
in N, work and energy in J. The port is deliberately linear, artificial and
skew-symmetric, not a physical spring attachment, damping law or a calibrated
material.

The oscillator receives force `g * wᵀv` and the field receives force
`−g * w * V` at each cell, with weights `w = (1/4, 3/4)`, field midpoint
velocity `v` and oscillator midpoint velocity `V`. Coupling `g` has units
kg/s. The transpose scatter is essential: both participants can change energy,
while interface powers sum to zero. A simultaneous implicit midpoint solve
uses one fixed step, not the stale explicit state of either participant. The
scalar Schur complement after eliminating the two field midpoint velocities
is positive (`3 + τ²*4 + cᵀ A⁻¹ c`, half-step `τ`, `c=τ g w`).

The coordinator prepares both candidate states separately and checks their
individual energy changes against the work computed from their own forces and
velocities. It then publishes both states, elapsed ticks and the work ledger at
once. A late displacement refusal after field preparation leaves them all
unchanged. This is safe because both stages are pure; arbitrary I/O, external
solvers or rollback across processes are not included. The trusted JSON
checkpoint binds the model settings and initial state, and uses the same
build/runtime for exact replay.

The test uses independently eliminated rational one-step references in both
directions, zero coupling, reversal of the reciprocal coupling sign, and a
240-step energy bound that distinguishes conservation from no transfer. Limits
are specific to this fixed small quadratic fixture with ordinary binary64,
not convergence, general energy accuracy, fluid coupling, multigrid transfer,
large-system performance or shipping runtime functionality.
