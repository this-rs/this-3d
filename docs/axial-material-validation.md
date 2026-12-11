# Bounded 1D axial member (SI)

This module is independent of the existing `structures` diagnostics and of
native/Web `World`. `AxialSpec::elastic_response` is a pure diagnostic;
`AxialMember::step` actually advances two axial nodal displacements and
velocities. Binary loss of the axial connection is **not world fragmentation**:
no mesh splits, new world bodies, crack surfaces, bending, shear, buckling,
plasticity, fatigue, damping, gravity, transverse motion or contact are modeled.
Compression failure is a prescribed strength, NOT Euler buckling.

## Physics and boundary conditions

A uniform member has reference length L (m), area A (m²), Young modulus E
(Pa), separate tensile/compressive strengths (Pa), and two positive lumped
masses m0,m1 (kg). Caller supplies these masses, including any desired share
of bar mass; the model adds no mass implicitly. Both nodes are free along a
fixed axis; forces f0,f1 (N) are constant during each step. Reference positions
are [0,L]; inputs are offsets u0,u1 (m) and velocities v0,v1 (m/s).
After initialization the center-of-mass motion and relative motion are
integrated separately. `state()` returns their rounded nodal projection;
`response()` uses the independently evolved extension. Initial differences
already lost in the caller's f64 inputs cannot be recovered.

q = u1-u0; engineering strain ε=q/L; σ=Eε; k=EA/L;
internal nodal forces = [+kq,-kq]; U=kq²/2 (J).
Use only uniform, small axial strains: caller max_strain <= 0.01; both
strengths must fall inside E*max_strain. This is a modeling cap, not a claim
that every material remains linear elastic up to 1%. End loads represent
axial loads away from local stress concentrations.

References: [Illinois axial force/deformation](https://mechref.engr.illinois.edu/sol/axial.html),
[Purdue strain energy, pp. 6–7](https://www.purdue.edu/freeform/me323/wp-content/uploads/sites/2/2021/10/ME323-Lecture24-v2-ALC.pdf).

## Time integration, impulse, work

Implicit midpoint integrates m0*v0'=f0+kq, m1*v1'=f1-kq, u'=v.
Write M=m0+m1, μ=m0*m1/M, ω²=k/μ, X and V for the center of mass
(displacement and velocity), q=u1-u0 and w=v1-v0. The generalized forces
are F=f0+f1 and Q=(m0*f1-m1*f0)/M. Then M*V'=F, μ*w'=Q-kq.
For h=dt the midpoint update in the relative mode is

    w_mid = [w + (h/2)*(Q-k*q)/μ] / [1 + h²ω²/4]
    dq = h*w_mid;    q_new = q+dq;    q_mid = q+dq/2
    w_new = w + h*(Q-k*q_mid)/μ

The rigid increments are dV=h*F/M and dX=h*(V+dV/2). Step work is
F*dX + Q*dq, not a difference of already rounded nodal positions.
Opposed loads therefore do exactly zero rigid work in any inertial frame.
In exact arithmetic, P_new-P=h*F and E_new-E=F*dX+Q*dq for an intact
step, with E=Σ m_i*v_i²/2+U.
This quadratic energy identity does NOT imply exact phase. Free oscillation
advances by 2*atan(hω/2), rather than hω. The API requires hω<=0.2 while
intact (accuracy gate, not a stability limit). Caller must resolve loads,
strength crossings and desired trajectory accuracy more finely as needed.
See [midpoint quadratic invariants and pitfalls](https://doi.org/10.1137/S1064827597316059).

## Failure contract and atomicity

At the **end** of each intact step, σ>=tensile_strength or
σ<=-compressive_strength irreversibly disconnects the pair. Equality fails.
The trial U is transferred to `dissipated_energy_j`, with no position or
velocity jump; subsequent steps are two free masses. Returned `AxialBreak`
records signed trial stress and energy removed. This is a sampled brittle
spring law with an explicit sink, not Griffith fracture energy, heat transport
or a crack model. No energy is silently converted to fragment velocity.

The crossing is not located inside the step: there can be overshoot and
cross-and-return events can be missed. Rupture time and dissipated energy
are timestep-dependent; do not infer a resolved physical crack speed or
toughness. A trial endpoint outside max_strain is rejected, even if it would
break. Reduce dt instead of expanding validity to accept it. After breakage
no strain is assigned; free nodes may cross because there is no contact.

Invalid/nonfinite inputs, nonpositive geometry/masses/modulus/strengths,
unrepresentable derived quantities, too-large intact dt, or out-of-model
strain return an error. Initial state must be intact and strictly below both
limits. State is private, copied to a candidate, and published only after all
response/energy/momentum checks: every error leaves the member unchanged.
The total energy/work and momentum/impulse ledgers retain their
512*f64::EPSILON roundoff budgets. An additional intact-mode ledger checks
the change in μ*w²/2 + U against Q*dq at the same relative budget, without
using any rigid kinetic energy to scale its residual.

A nonzero rigid increment swallowed by its coordinate is a range error. An
intact trial's projected nodal differences must recover q and w to relative
error <= 2^-26 (half the f64 significand; a zero mode must project to zero).
Even within that bound the projected extension must be inside the strain
domain and give **exactly the same signed threshold decision** as the
independently computed trial. Otherwise the entire step returns
`NumericalRange`; an out-of-domain relative trial returns
`StrainOutsideModel` first. The projection check is an additional rejection,
not a tolerance on strength. Recenter the inputs for a new run if the
chosen coordinates cannot represent the required deformation.
No serialization or world replay contract is introduced here.

## Predeclared test tolerances (before running)

Use independent closed-form static and oscillator solutions, not another
implementation of the midpoint update as the physics oracle.

* Static response/equilibrium/endpoint threshold: relative 1e-12 plus 1e-14
  absolute in the field's SI unit (loose bound on <100 f64 operations).
* For oscillator ω=10 rad/s, amplitude 0.002 m, t=1 s and h=0.005,
  0.0025, 0.00125 s: normalized displacement error <=
  1.01*(tω)*(hω)²/12+1e-12. This follows the atan phase-deficit bound;
  expect halving h to reduce error ~4x (test ratio 3.8–4.2).
* Quadratic energy drift after <=2000 steps <=1e-10 of initial energy;
  this budgets ~2000*200*f64::EPSILON, not a physical damping allowance.
  Forced work and net impulse residuals <=1e-12 on order-one SI scales.
* Failure is sampled, tested for both signs, equality, irreversibility,
  energy sink, unchanged nodal momentum, free continuation and rejection
  atomicity. No claim of converged fracture trajectory.

## Measured analytical results (2026-12-11, macOS aarch64, Rust 1.95.0)

Both force signs produced the same absolute normalized error. Each test starts
from zero displacement/velocity, applies constant [-0.2,+0.2] N (or reversed),
uses k=100 N/m and m0=m1=2 kg, and compares at t=1 s with
q=(F/k)*(1-cos(10t)). Normalization is |F/k|=0.002 m, not the instantaneous q.

| dt (s) | normalized displacement error | predeclared upper bound |
|---:|---:|---:|
| 0.005 | 1.131132132280e-3 | 2.104166667667e-3 |
| 0.0025 | 2.832039701932e-4 | 5.260416676667e-4 |
| 0.00125 | 7.082730921096e-5 | 1.315104176667e-4 |

Errors decrease ~4x per halving; no tolerance was changed after execution.
For a separate free oscillator with masses [1,3] kg, initial u=[-0.001,0.001]
m, v=[0.03,-0.01] m/s, dt=0.001 s and 2000 steps, maximum relative energy
drift was 6.106226635438e-15 (limit 1e-10). Momentum and constant-force
work balances passed the predeclared roundoff limits. Failure tests use
binary-exact signed thresholds, and compare the fracture step's velocities
with an unbroken twin: no extra velocity jump is introduced on disconnection.

Two translation regressions exercise the published state as well as the solver:
with a common 0.01 m offset, the forced oscillator has identical step reports,
strains and velocities for 200 steps. With L=A=E=1, equal 2 kg masses,
h=0.125 s, v=32768±0.02 m/s and no load, the resolved trial exceeds the
1/256 Pa tensile threshold and dissipates q²/2. With the same velocities
at u0=u1=2^46 m the rounded nodes would coincide; the step rejects without
changing the member. Additional tests straddle both signed strength limits
by less than the nodal rounding error, and verify rigid-boost work for unequal
masses with both balanced and unbalanced forces.

The 15 dedicated tests cover pure response/loading-unloading, actual free
release, forced trajectories, unequal masses, rigid translation, signed
threshold equality/below/above, energy sink, irreversibility/free motion,
invalid and range-limited values and rejected-step atomicity. The synthetic
materials are test parameters, not calibrated values for a real substance.

Reproduce from repository root (no dependencies added to the no_std core):

```sh
cargo test --locked --test materials -- --nocapture
cargo test --locked --workspace
cargo check --locked --target wasm32-unknown-unknown
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
```

Existing `tests/structures.rs` and `tests/structures_reference.rs` are unchanged.
The latter's two external-reference tests remain opt-in, not replaced with
recorded outputs. The historical shear oracle can be reproduced without
altering its source tree:

```sh
mkdir -p /tmp/this-3d-axial-reference
git show 221e5ff:web/src/structures.js > /tmp/this-3d-axial-reference/structures.mjs
THIS_3D_REFERENCE_STRUCTURES=/tmp/this-3d-axial-reference/structures.mjs \
  cargo test --locked --test structures_reference shear_parity_with_j3_prototype \
  -- --ignored --nocapture
```

To run both opt-in tests, also set THIS_3D_REFERENCE_LAWS to the independent
Obrain checkout's app/world/laws.js (matter.js next to it), then run
`cargo test --locked --test structures_reference -- --ignored --nocapture`.
