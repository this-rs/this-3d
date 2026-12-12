# Experimental bounded P1: frozen centre-interface pressure only

`Grid::project_liquid_interface` extends the **opt-in** pressure-only experiment
with caller-prescribed subcell intersections. It is not VOF, a moving surface,
a cut-cell method, a gas solver, transport, or body coupling. No gravity,
predictor or F2 balance is performed. Existing P0 and historical APIs keep their
numerics; only P0 private helper visibility is widened for the shared arithmetic.
Do not use `Grid::step` (already globally projected) as a gravity predictor.

## Provenance and fixed gates

PO plan `f5c5745d-59e5-4267-a630-1c01a6b7420b`, step
`d72ffb45-7599-4710-ae64-4a7e9b76fee1`. Read design RFC `cf6c2ce2`, scientific
corrections `faa256db`, and P0 review `1bfc2ed7`. P1 **premeasurement** contract:
`0b19a4d6-266f-455d-b290-e70e0ea63eb6`; decision:
`7253efc6-b59f-420d-878a-335c4ef17d1a`. Base is merged P0 main
`c3a18c48b6100f9a9fdbee1222be5decb9869ec2`. These records are specifications,
not code validation. Independent exact-SHA review remains necessary; no automatic
merge/ready operation is part of this tranche.

Unchanged fixed SI gates: solver recomputed RMS <=1e-13/s, **actual rounded-face
RMS upper bound <=1e-11/s and Linf upper bound <=1e-10/s**, 2000 PCG iterations.
Hydrostatic max speed <=1e-10 m/s and max absolute pressure error <=5e-6 Pa;
1000 carry-over steps <=1e-8 m/s with unchanged divergence bounds. A failure is
reported, never a reason to raise a tolerance or silently change geometry.

## Input is a resolved geometry, not a reconstruction

`LiquidInterface` borrows an N-entry centre-phase bool mask and three theta
arrays of ordinary MAC face lengths, including periodic twins. Every L/E link
has one dimensionless distance **from the liquid centre**, with
`1/16 <= theta < 1`. The inequalities compare the **exact represented f64**.
The literal cutoff and its successor are admissible, its predecessor is not.
No division of signed distances is performed internally; no clamp, displacement,
small-theta elimination, or ratio rounding changes the cutoff. All other theta
entries (L/L, E/E and exterior walls) must be **+0**, not -0/NaN. Periodic twins
of both geometry and velocity must be bit-identical, including signed zeros.

An upstream producer must ensure its geometric value is admissible, not merely
that an uncertain/rounded phi ratio happens to round to the cutoff. Ambiguous
underlying distances require rejection by that producer or a separately proved
enclosure. This API treats supplied f64 distances as the prescribed discrete
geometry; it does not certify their relation to an unknown continuous surface.
The caller must supply nonambiguous centre signs and exactly one intersection
on each crossing link. Hidden double crossings, centre-on-surface ambiguity,
films/droplets with no liquid centre, and wrong external geometry cannot be
detected from these arrays. There is deliberately no `C>0`, `C>0.5`, signed-
distance interpolation, or geometry-kernel (#115) adapter. A curved signed
distance linearly interpolated between centres is not an exact sphere crossing.

MAC speeds are defined at the **usual face locations**. The centre-to-interface
quotient approximates that face gradient even when the interface lies on either
side of that face. This is not a gradient evaluated at an invented cut-face
centroid, and is not generally second order. The input must define its extension
to those active L/E faces, including faces outside the liquid. E/E faces remain
bitwise unchanged; no physical air field or extension is generated.

Full face area h², cell volume h³ and incidence are used, not true wet aperture or
liquid volume. Two surfaces can have the same normal-link intersection and
different wet face areas. Therefore flux cancellation here is **not conservation
of actual geometric liquid volume**, and a centre mask is not a gas/topology or
resolution certificate. Coarse components/one-cell necks may be formally
admissible but unresolved. Successful approximate pressure solves exist without
any certificate of geometric accuracy, general physics, or transportability.

## Operator, components and boundaries

With constant surface datum lifted analytically, relative potential r is zero
at every interface. `S=K/h`, RHS `-h*sum(s*u*)`, L/L weight 1, L/E weight
`w=fl(1/theta)`. The same rounded w is used for the final correction
`u+ = u* - w*(r_R-r_L)/h` (inactive r=0); periodic links have length h.
In real arithmetic K=B diag(1/(h²*ell)) B^T, ell=h or theta*h, B has outward
s*h² incidence. Rounding w is normal coefficient rounding, not clamping theta.
`x^T S x = sum_LL (xL-xR)^2 + sum_LE w*xL²` is nonnegative, symmetric,
and positive definite exactly when every liquid component touches air.

The full solid-free rectangular lattice with periodic/wall axes is connected.
For **any proper nonempty subset**, each connected liquid component must have
an edge to its complement: all components are Dirichlet-anchored. Detached
drops and a drop crossing a periodic seam thus need no artificial global gauge.
No enclosed solid cavity, blocked edge, source or arbitrary Neumann pocket is
representable. Such an extension would invalidate this proof and require labels,
per-component compatibility/gauges, and independent opposite-source tests.
For full liquid only, there is one closed component and one constant nullspace;
residual, Jacobi, search direction and potential are mean-projected. Physical
compatibility follows from paired unique faces and exact-zero exterior wall
normals, not a tolerance on a rounded RHS sum. `rhs_mean_removed` reports only
the numerical full-liquid RHS mean, not permission to remove physical sources.

Walls eliminate normal pressure links and require predictor wall speed zero,
even a 1-ULP leak rejects. Wall tangential DOFs are unconstrained in this inviscid
projection, independent of slip flags. Interface normal speed is **free**, not a
rigid lid. A closed prescribed pocket of air means constant reservoir pressure,
not compressible gas physics. All-air validates everything, does zero iterations,
leaves speeds bitwise unchanged, writes inactive pressure/potential +0. All-liquid
uses this graph solve, not historical scratch; joint success agrees within the
fixed differential test, not bitwise identity of two different algorithms.
Uniform periodic acceleration/period remains; no false periodic hydrostatics.

The returned `PressureReport` uses the P0 two-part datum convention:
`p=datum_pa+(rho/dt)*r`, and `dt*(p-p_ref)/rho=datum_potential+r`.
A mixed domain uses surface pressure, full uses reference pressure and mean-zero
r. Constant shifts do not change speeds. Absolute Pa can lose tiny increments
at a huge datum; it is not differentiated to correct velocities. Only CONSTANT
surface data are supported: no variable-load API. Adding variable pressure
requires matching lifting/work and the nonzero-work independent oracle described
in the P0 document, not a vacuous one-column rest test.

## Arithmetic, atomicity, energy and cost

P1 shares the unchanged P0 error-free six-input TwoSum expansion, upward scalar
operations and scaled upper RMS. Its physical gates enclose true real incidence
of the **published binary face values**, assuming IEEE binary64 round-to-nearest
and gradual underflow. Overflow or lost nonzero underflow fails closed. They do
not mean exact equality or an F1/F2 certificate. The independent integer
false-zero witness has historical apparent RMS=0 but true max=2^-32/s at h=2^-20;
unchanged success under the 1e-10/s bound is forbidden.

PCG recomputes original b-Sr on the actual stored physical r each iteration and
again before constructing candidates. It normalizes directions, not a potential
rescaled after stopping. Fixed 128-iteration restarts limit conjugacy drift;
Jacobi uses the positive per-liquid diagonal. Air entries are zero but never
preconditioned through a zero diagonal. P0 retains its original algorithm and
32-iteration restarts. Algebraic RMS is a floating diagnostic, not an exact
rational enclosure; publication depends additionally on the independent face
bounds. When rounding stalls above target, this API can refuse a physically
valid configuration. It is intentionally not an always-successful solver.

Every fallible length/options/geometry/metric/solve/gradient/absolute-Pa/face
check occurs before **any** write to the five public arrays. Error preserves all
input bits, including output NaN payloads; scratch has no postcondition. Geometry
is borrowed immutable. No reusable `certified=true`, no forged `BalancedFlux`,
no automatic F2/transport coupling and no relaxation of F1 is present.

For unique active faces the discrete energy metric is rho*h²*ell, NOT rho*C*h³.
Homogeneous relative datum gives
`E+ - E* + E_delta = rho*r^T*B*u+ + rounding_work`.
For nonzero constant absolute datum the additional signed boundary work vanishes
at exact compatible net flow; do not infer variable-load dissipation.
Tests sum residual work and actual gradient-rounding work separately, count each
physical face once, and check independent flux sums with a floating summation
budget, not a physical-divergence tolerance masquerading as identity accuracy.
This discrete orthogonality is not exact physical energy of a cut liquid domain.

Scratch is **F+8N doubles**: staged F speeds, potential/RHS/residual/Jacobi/
direction/operator/absolute-Pa/diagonal. Public output storage is F+2N doubles;
external geometry is F doubles and N bools. No labels/heap/dependencies/unsafe
are used in the core. At n64, F=798720, N=262144: scratch=2,895,872 doubles
(23,166,976 bytes), public outputs=10,584,064 bytes, geometry about6,651,904bytes
on ordinary byte bool targets. Counts are checked on actual usize, not inherited
from another method. An allowed dimension is not a feasible memory promise.
Row scans, two stencil applications per iteration, and whole-air validation make
cost O(N*iterations+F+N), not O(N_L) alone. No uniform conditioning or real-time
latency claim; benchmarks on a busy machine are not isolated timings.

## Independent fixtures and explicit rejection at refinement

The complete executable specifications are in `tests/fluid3d_liquid_interface.rs`:

* Exact cutoff and neighbouring ULPs, theta=1 excluded, invalid/nonfinite inputs,
  metric/conversion/iteration failures and bitwise early/late rollback.
* Linear hydrostatics, six theta in {1/16,1/8,1/4,1/2,3/4,15/16}, axes/reflections,
  pressure datum and density/time scaling. Inclined affine pressure with gravity
  **normal to the plane** is distinguished from vertical-gravity rest, which a
  sloping constant-pressure surface cannot provide. Interior AND surface speeds
  receive gravity; no second gravity source or artificial zero surface speed.
* A full 1000-step published-field carry-over for n16/32/64, theta=1/8, x/z
  periodic and y walls; no state reset, old-array replay, or hidden projection.
* Constant-trace inclined continuum oracle on all-wall unit box:
  `t=.75-.5x-y-.25z`, `r=.01*t*prod sin²(pi*x_a)`, `u*=grad_CONT(r)` at MAC faces,
  wall normals zero. Surface r=0 and wall normal derivative zero exactly in the
  continuum. All 6 coefficient permutations and their simultaneous three-axis
  reflections are tested at n16/32/64; no orientation omitted after observing it.
  Pressure norms are liquid-centre RMS and Linf divided by .01m²/s (Pa equivalent
  factor rho/dt). Speed norms are RMS weighted by h²*ell on unique active faces,
  and Linf, divided by `.01*pi*sqrt(21)/2 m/s`. For **both norms**, ep64<=.02,
  eu64<=.05, ep64/ep16<=.5 and eu64/eu16<=.8. No adjacent-rate or order2 theorem.
* Python **Fraction** edge assembly/Gaussian elimination independently generates
  five committed rational systems (3x4x5; theta1/16,1/4,3/4; disconnected drops,
  periodic seam, full quotient and h=.3). It verifies all equations including
  omitted gauge row, symmetry and exact quadratic energy before decimal output.
  `python3 scripts/liquid-interface-oracle.py --check` reproduces the data; Rust
  checks q/u against it, plus energy/flux/rounding budgets. Internal tests compare
  matrix-free action, symmetry, rank/nullspace and quadratic form to a separate
  dense physical-edge construction. Harmonic/F2 counterexample preserves period.

The **same physical** plane with H=.731 has theta minima .071/.017/.159 at
n16/32/64: admit/**reject**/admit. The n32 case contains504 too-short links out of
1772. This is not a three-grid convergence series and cannot be censored to
claim a slope. The centred sphere radius.25 has exact axis-link minima
`(sqrt(54)-7)/2`, `(sqrt(230)-15)/2`, `(sqrt(966)-31)/2`, approximately
.174235/.082875/.0402703. Of312/1248/4872 crossing links,0/0/**360** are below
1/16. The **entire n64 sphere call rejects atomically** before solving; no
spherical convergence slope is claimed. No domain enlargement makes it pass.
Supporting such configurations generally requires a different consistent method,
not secretly replacing their theta. These geometries exercise admission only;
zero-predictor accepted spheres are not pressure-accuracy qualification.

## Scope and reproducibility

Run ordinary workspace/debug tests plus the full ignored release qualifications
before any delivery GO. The dedicated workflow includes all long cases. Actual
exact-head results, timing, refusals, iteration counts and CI event SHAs belong
in a separate measurement report; this document specifies their interpretation.
The implementation and tests are a bounded pressure-only experiment. They do
not validate moving interfaces, liquid-volume transport, films, capillarity,
gas/bubbles, waves, dam-break, body forces/torques or general free-surface physics.
