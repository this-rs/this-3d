# Experimental fitted planar liquid momentum

Unpublished, dependency-free `no_std`, caller-owned storage. **Not a moving
free-surface solver.** Root P1/F1/F2 and the private passive producer are unrelated
APIs and remain unchanged. No pressure or velocity fixture is used at runtime.

`PlanarSlab::from_fractions` validates a prescribed axis/orientation and a liquid
slab with at least one full layer and optionally one partial layer >=1/4.
Tangential directions are periodic; the normal wall is stationary. Fractions,
geometric dual masses and physical time do not change during a stage.

`prepare_planar_momentum_stage` computes body impulse, compatible variational
projection, actual rounded J/u/lambda/Pa, full wall reaction and atmospheric
impulse. Output arrays and report commit together or remain **bit-identical**,
including NaN payloads and signed zeros. Scratch is disposable. Pressure is
labelled `FrozenGeometryMultiplier` at the source geometry/revision, not t+dt.
Surface-normal velocity is an instantaneous rate, not an interface update.

All pressure cells use liquid centroids. Partial layers retain tangential DOFs;
the normal surface face is at the physical surface, not the next dry MAC face.
The stationary wall half-dual mass participates in force and impulse balances.
Each component's mass partitions the liquid mass. Runtime certificates use
outward intervals of input physical geometry, not only stored M/B coefficients.
Canonical lambda is retained separately from rounded Pa and conversion error.

See [SPEC.md](SPEC.md) for indexing, units, exact arithmetic schedule, fixed
64-epsilon local volume budget, operation error budgets, normal-path solve
bounds, resource caps, signed-zero policy and frozen corpus. A valid input can
reject at the bounded solve/certificate. There is no universal-success or real-time
claim. Geometry has zero scratch; stage requires exactly `8F+11P` doubles.
Safe Rust borrows enforce non-overlap. This is Result atomicity, not crash safety.

```
cargo run --example frozen_stage
cargo test --locked
cargo test --locked --release
scripts/qualify.sh
```

The qualifier creates fresh target directories, compiles the actual Rust library
and driver in debug/release and wasm32, executes WASM in Node24, and audits the
same packets with an independent Python Fraction graph/solver. Its Taylor
interval spatial reference uses no assumed libm rounding. The root workspace
and old qualifiers must additionally be tested separately; neither includes this
standalone crate. No browser/GPU or mobile-interface qualification is implied.
