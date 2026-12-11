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

## Constant-load flow and event law

Write M=m0+m1, μ=m0*m1/M, ω²=k/μ, X and V for center-of-mass
displacement and velocity, q=u1-u0, w=v1-v0. The generalized forces are
F=f0+f1 and Q=(m0*f1-m1*f0)/M. Then M V′=F, μ w′=Q−kq.
For time t from a stored intact state and a=(Q−kq)/μ:

    z=ωt; S=sin(z)/z; C=(1−cos(z))/z²
    Δq=t*w*S + t²*a*C;  Δw=t*a*S − w*z²*C
    ΔV=t*F/M;           ΔX=t*(V+ΔV/2)

S(0)=1 and C(0)=1/2 by continuity. The real-arithmetic equations give
the exact 1D trajectory under constant loads, **not an interpolant through
implicit-midpoint samples**. Midpoint preserves quadratic energy but advances
phase by 2 atan(hω/2), not hω. The implementation uses bounded polynomial
evaluations of the analytic functions, not exact real arithmetic. It retains
hω≤0.2 on intact steps as an approximation-domain gate, not a stability limit.
Disconnected nodes advance with constant acceleration, without a strain limit.
No stiffness or extra impulse is applied after disconnection.

The event is first contact (including equality) with either signed strength.
The query bounds the local IVP starting at the **stored binary64 q,w**, not
the global exact trajectory from the beginning of a long rounded run. It
encloses k, ω², a and both threshold extensions directly from the SI inputs
using closed, outward-rounded binary64 intervals. On each closed subinterval
of normalized time [0,1] it encloses q and w using the formulas above.
S and C are evaluated by alternating Taylor series through z^12; on z²≤0.041
the omitted tails are bounded by 0.041^7/15! < 2e−21 (C has 16!).
Horner operations and reciprocal coefficients in the event query are widened
outward as well. This covers the *whole interval*, not just its sample points.

Search leftmost first. An extension enclosure strictly between both limits
proves absence. A strictly signed velocity enclosure proves monotonicity;
then the far endpoint can prove absence or bracket the unique hit. Bisect
only a proven monotone bracket, retaining a definitely pre-contact left bound
and a definitely at/beyond-contact right bound. An interval overlap is never
promoted to equality. Uncertain intervals containing a turning point split
in time order. Budgets: 128 interval visits, depth 40, and at most 64 root
iterations (up to three point probes each). A published time bracket is
outward-rounded in seconds and at most 2^-32 h wide: more than nine decimal
digits of the step fraction. This limits reporting precision/cost, **not**
the physical strength. Touch-and-return, extremely near-boundary and terminal
contact can be indistinguishable from a near miss: return `AmbiguousEvent`
atomically if no proof fits the budgets, even for an actual exact tangency.
Initially at/beyond a signed strength is not an intact initial condition.
Reducing h or using a better-conditioned frame can help, but is no guarantee.

At a proven hit use the bracket midpoint as the numerical event time, require
the numerical relative velocity to lie in its enclosure over that bracket, place q
at L*(signed strength/E), keep continuous velocity, debit U at the boundary,
then integrate the free remainder under the same nodal forces. The reported
`trial_stress_pa` is the **signed strength**, not an overshot endpoint.
No max_strain violation is permitted during the elastic segment; a hypothetical
intact endpoint past it is irrelevant after an earlier proven disconnection.
This explicit energy sink is not Griffith toughness, crack propagation, heat,
mesh fragmentation, or new rigid bodies. Free nodes may cross without contact.

Work on each segment is F ΔX + Q Δq (J), not a difference of rounded absolute
nodal positions. In real arithmetic ΔP=t F and ΔE + loss=work, since the
internal forces cancel and dU=kq dq; the spring disappears without a velocity
jump. Relative and total energy ledgers and the momentum ledger retain their
512 EPS relative roundoff budgets on **each** phase; event steps also check
the composite energy balance. Rigid kinetic energy never scales the relative
ledger. Finite, positive model coefficients, valid initial data and finite
outputs are required. Nonzero increments absorbed by an existing modal
coordinate or velocity reject. A nonstationary relative flow whose computed
increment vanishes by cancellation/underflow also rejects conservatively. For a nonzero relative increment in q or w,
its realized modal and projected changes must recover it to 2^-12 relative
error (at least twelve bits on the change itself, not just on the final state).
Thus rounding 0.6 ULP to 1 ULP is also rejected. Nodal differences must resolve both final
relative modes to 2^-26 relative accuracy (zero must be exact) on elastic,
break and free segments, even if total energy is dominated by translation.
The projected intact endpoint and the modal state must also agree on the exact
signed failure classification. No tolerance lowers either strength. One scratch
copy covers both phases: failure of even the final projection rolls back time,
state, stiffness and loss. A range error is not evidence that a fracture occurred.

## Validation budgets

* Static response and SI work, displacement, velocity, impulse and energy:
  1e−14 absolute + 1e−12 relative for order-one laboratory cases. Total
  unloaded relative energy drift <1e−10 after 2000 steps (about 200 EPS/step).
* Constant-load oscillator at ω=10 rad/s, amplitude scale 0.002 m and t=1 s:
  compare both signs and 200/400/800 steps to the independent trigonometric
  solution. Require normalized error ≤32 EPS per step (absolute budget scaled
  by amplitude); no fourfold refinement ratio is meaningful at the roundoff floor.
* For ω=1 rad/s, m0=m1=2 kg, h=0.2 s, and amplitude 1.0002 times signed
  strength, the first sine excursion is in step 8 although both step endpoints
  are sub-threshold. Check mode, bracket against asin, free-flight velocity
  and displacement, and energy sink; use 1e−12 s absolute allowance **only
  for oracle comparison** across previously rounded steps. Repeat with signs
  reversed and just subcritical amplitude. An exact binary Pythagorean orbit
  tests grazing without assuming sampled equality. Test near both ends, signed
  threshold initial states, loaded break/work/impulse, and both representation
  failures independently of the event-time oracle.
* Baseline c07313e failed three red probes: tension first reported at step 71
  vs 8; a nonzero elastic displacement increment at h=1e−10 s was swallowed;
  a disconnected pair accepted 10^18 N on each mass with unresolvable
  nodal differences despite zero total energy residual. Retain 1 cm
  translation invariance and atomic 2^46 m rejection as separate regressions.

### Measured on the corrective candidate (Rust 1.95, macOS arm64)

For both signs the first event is on step 8. The global analytic sine benchmark
gives 1.550797993246596 s; adding seven steps to the local returned bracket
gives [1.550797993246533, 1.550797993246670] s in this run. This agreement
in one run is not a global enclosure guarantee. On the 200/400/800-step
forced benchmark the normalized errors were 0, 4.34e−16 and 2.17e−16 for
both signs; over 2000 unequal-mass free steps the maximum relative energy
drift was 3.89e−15. The event tests also enumerate independent analytic
phase roots for 150 combinations of initial data and equilibrium shifts.

Reproduce from repository root (no dependencies added to the no_std core):

```sh
cargo test --locked --test materials --test material_events -- --nocapture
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
