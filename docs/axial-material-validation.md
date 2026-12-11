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
are [0,L]; store offsets u0,u1 (m), velocities v0,v1 (m/s). This avoids losing
small extensions by subtracting large absolute world coordinates.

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
For h=dt, ω²=k(1/m0+1/m1), a_i=f_i/m_i:

q_mid = [q + h*(v1-v0)/2 + h²*(a1-a0)/4] / [1+h²ω²/4]

J=h*k*q_mid; v0_new=v0+h*a0+J/m0; v1_new=v1+h*a1-J/m1;
u_i_new=u_i+h*(v_i+v_i_new)/2.

The paired internal impulses cancel. In exact arithmetic, P_new-P=h*(f0+f1),
E_new-E=Σ f_i*(u_i_new-u_i), E=Σ m_i*v_i²/2+U, for an intact step.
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
Before publishing, finite energy/work and momentum/impulse residuals must
also fit 512*f64::EPSILON times their respective sums of absolute ledger
terms (budget for fewer than 100 operations). Otherwise reject NumericalRange;
for example enormous common offsets can swallow nodal motion despite finite
velocities. This is a relative floating-point guard, not a physical tolerance.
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
| 0.005 | 1.131132132281e-3 | 2.104166667667e-3 |
| 0.0025 | 2.832039701958e-4 | 5.260416676667e-4 |
| 0.00125 | 7.082730921009e-5 | 1.315104176667e-4 |

Errors decrease ~4x per halving; no tolerance was changed after execution.
For a separate free oscillator with masses [1,3] kg, initial u=[-0.001,0.001]
m, v=[0.03,-0.01] m/s, dt=0.001 s and 2000 steps, maximum relative energy
drift was 5.107025913276e-15 (limit 1e-10). Momentum and constant-force
work balances passed the predeclared roundoff limits. Failure tests use
binary-exact signed thresholds, and compare the fracture step's velocities
with an unbroken twin: no extra velocity jump is introduced on disconnection.

The 11 dedicated tests cover pure response/loading-unloading, actual free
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

The independent Obrain laws.js/matter.js oracle still needs an external
checkout via THIS_3D_REFERENCE_LAWS. No substitute reference was fabricated.
