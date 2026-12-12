# Frozen contract: fitted planar momentum stage (specification before code)

Base: e8600dfb56e05475adbcf8509e12d6fc1907d97d. PO plan
8f759966-ae18-40c9-8e86-2477306d5d8d, task
4b76d712-ef28-4905-b3c2-b2ef658f277c; accepted scope decision
049f79a4-6fe0-40b4-8508-50474b21b2dc. Physical design/task stay open.
This document is committed alone before implementation measurements. Gates are
not claims of success. Failure requires a reported blocker, NOT a relaxed gate.

Normative derivation: physical-contract report SHA256
64fd9410bed910d68415461501f8914a976f440c1e4efcde89a651bdfbb14ba8,
manifest 361e50f168d4028e66078d331f5a97ad5e492d5bf0cc07f46728c2af236c5574,
RFC 24acbfa8-46c2-4856-89ef-d76b30467430 (all read in full).
Its six Fraction solutions are prior algebra, not measurements of this crate.

## Boundary and units

Standalone unpublished dependency-free `no_std` crate, own `[workspace]`.
No edits to root manifests, src, tests, old qualifiers or existing workflows.
No imports from tests/support, no root reexport. New workflow only.
This is a fixed-geometry force/projection **substep**, not advection, remapping,
a surface update or a time integrator. A nonzero normal surface speed is an
instantaneous rate; repeating this stage is NOT integration of a moving liquid.
No clock, C or M mutation; pressure is a `FrozenGeometryMultiplier` on the source
geometry. Density kg/m3, h m, dt s, J kg m/s, u m/s, acceleration m/s2,
lambda Pa s, p Pa, incidence m3/s, impulses kg m/s, energies J.

## Admission and indexing

`GridSpec { shape: [usize;3], h: f64, density: f64, geometry_epoch: u64 }`.
`Axis::{X,Y,Z}`, `Orientation::{LowWall,HighWall}`; explicit normal, never inferred.
Each dimension >=2; checked product <=4096. h in [2^-10,2^10], density in
[2^-10,2^20]. Constant finite atmospheric pressure |ps|<=2^20, positive dt in
[2^-20,1]. These are conservative admission ranges, not measured performance.
All scalar inputs finite normal or signed zero; nonzero subnormals rejected.
All ordinary intermediate nonzero subnormals, overflows and invalid operations
reject; outward enclosures must remain finite. No epsilon density or clamping.

C input uses Cartesian x-fast `x + nx*(y+ny*z)` and exact length. From wall to
surface its common transverse profile is m>=1 full layers, optionally one
partial alpha in [1/4,1), then >=1 dry layer. An aligned interface uses full
layers only (no alpha=1 partial and no alpha=0 layer). All columns agree exactly
(numerical equality permits +/-0 in dry cells). Entirely wet, dry, nonplanar,
films, additional partials and wet-after-dry reject. C is borrowed immutably by
`PlanarSlab<'a>`; fields private. `from_fractions(spec,axis,orientation,C,
&mut [f64])` validates before returning. Geometry is analytic/procedural; its
workspace length is **0**, so no mutable cached masses or caller-injected B/M.
Immutable C plus private geometry prevents twins/coefficients being supplied
incompatibly; no duplicate periodic face exists in this layout.

Let L=m+(partial?1:0), transverse axes b<c be the remaining Cartesian axes,
T=nb*nc, P=L*T, F=(3L+1)*T. Local cell index i+L*(j+nb*k), i from wall.
Face blocks: normal f=i+(L+1)*(j+nb*k), 0<=i<=L, then b faces
(L+1)*T+cell(i,j,k), then c faces (L+1)*T+P+cell(i,j,k).
Tangential face is the positive periodic outgoing face of that cell. Velocities
and impulses are Cartesian positive components, even when the normal is
reflected. Normal orientation sign s is +1 for LowWall, -1 for HighWall.
Wall B entry -s*A, internal normal entries +s*A/-s*A, surface +s*A;
tangential entries +d_i*h/-d_i*h at cell and its forward periodic neighbor.
Each face occurs once. Wall is stored but excluded from the free solve.
Public checked cell/face metadata accessors reject invalid indices.

Exact physical geometry is defined by the represented input h,rho,alpha:
A=h*h, d_i=h (full) or alpha*h, V_i=A*d_i; centroids i*h+d_i/2
from the wall, physical surface m*h+alpha*h (or m*h aligned).
Normal masses rho*A*d_0/2 (wall), rho*A*(d_left+d_right)/2 (internal),
rho*A*d_last/2 (surface); tangent mass rho*d_i*h*h, aperture d_i*h.
All three component masses partition rho*sum(V), including the stationary wall
half-dual and partial-layer tangential DOFs. Returned rounded geometry carries
outward interval enclosures of these exact definitions, never substitutes a
rounded location for a width. This is not P1 with a fabricated theta.

## Callable transaction

`MomentumAtGeometry { geometry_epoch, source_revision, momentum: &[f64] }`;
`FaceAcceleration { geometry_epoch, source_revision, values: &[f64] }`.
All F entries supplied, including wall acceleration. Wall J must be numerical
zero (either sign), other J unconstrained except finite/normal guards.

`prepare_planar_momentum_stage(&PlanarSlab, input, force, dt,
MomentumStageOutput, &mut workspace, StageOptions) -> Result<(), Error>`.
Output mutable slices, each exact length: J,u,body impulse, absolute pressure
impulse,wall impulse,atmosphere impulse,local impulse upper (F each), lambda,
Pa,volume upper,Pa-conversion upper (P each), plus `&mut MomentumStageReport`.
Output storage may start with any bits including NaN payloads. Safe Rust's
borrows prohibit overlap. No output is read to construct a candidate.
`StageOptions { atmosphere, max_iterations, fault }`, iteration cap 1..=2000.
`Fault` exposes deterministic diagnostic rejection after Force/Solve/Correction/
Pressure/Certificate/BeforeCommit; default None. Errors do not mutate ANY
output/report bit. Dirty scratch is allowed and all needed entries initialized.
The report and all arrays are committed only after complete validation; no
fallible work between first copy and final report assignment. This is a
single-threaded Result transaction, not crash/OOM/network atomicity.

Report labels geometry_epoch, source_revision, impulse_interval_dt, pressure
kind, iteration count and certificates. It never advances source_revision.
The caller must validate revisions against its owner before any later use;
this immutable stateless API cannot detect dishonest reuse of the same ID.
Mismatch between geometry/input/force or between source revisions rejects.

## Frozen arithmetic and solve

RN means separate binary64 operations, no fast-math or explicit FMA.
For each face derive rounded M in the indicated expression order. Compute
`body=RN(RN(dt*M)*a)`, `Jstar=RN(J+body)`, `star=RN(Jstar/M)`.
Keep wall star for force/work accounting, but zero wall in the RHS.
With unique free-face B/M, form rhs=-B*star and diagonal sum(B_cf^2/M_f).
Jacobi PCG starts lambda=0, deterministic increasing face/cell loops, no warm
start, at most max_iterations. Matrix multiply uses the same face coefficients
and masses as correction. Recompute the actual rounded corrected velocity
incidence for termination; recursive residual is never a certificate.
Early termination target is `dt*|B_stored*u_candidate| <= eps*V_stored`
per cell, with fresh residual replacement permitted after stagnation. Final
physical gate below is authoritative. Breakdown/cap/failed gate reject; no
promise every admitted problem succeeds, no adaptive gate enlargement.

Correction: `q=RN(B^T lambda)` (subtract pressures then multiply signed aperture),
`u=RN(star+RN(q/M))`, wall u canonical +0; `Jout=RN(M*u)`.
Pa `RN(ps+RN(lambda/dt))`, retain canonical lambda. Absolute pressure impulse
uses `B^T(lambda + dt*ps)`; internal differences cancel datum algebraically
before rounding. At surface atmosphere=-s*A*dt*ps; elsewhere zero. Wall
reaction `RN(-body-pressure_impulse)` since input/output wall momentum zero.
No wall force/half-mass dropped. Output zeros are not generally sign-preserved;
wall u,J canonical +0; rollback always bit-preserves all signed zeros/NaNs.

## Certificates: against input physical geometry, not only stored coefficients

Implement outward intervals for +,-,*,/ by enclosing each RN result with its
adjacent binary64 values (exact zero multiplication and additive identities may
be retained exactly). Denominators must exclude zero. Nonfinite enclosures
reject. These intervals include exact h/rho/alpha expressions, output arithmetic
and coefficient discrepancies. No libm is required by the runtime.
`eps=2^-52` (conservative relative error, twice unit roundoff).

Volume: for each cell sum six signed **physical aperture intervals** times the
actually published velocities. Publish upper(dt*abs(sum)); require it <= lower
of `64*eps*V_exact`. This allocation is immutable, not fitted to CG results.

Impulse: evaluate intervals for actual physical residual
`Jout-Jin - dt*M_exact*a - B_exact^T(lambda+dt*ps) - atmosphere - wall`.
Separate the Pa conversion residual `dt*(Pa-ps)-lambda` per cell. Bound impulse
by an a priori operation-error envelope: gamma_32 times the sum of magnitudes
of Jin, dt*M*a, M*u, and each incident absolute pressure/atmosphere/wall term,
plus explicitly propagated M/aperture construction intervals and their
interval-evaluation widths. gamma_32=32eps/(1-32eps) rounded upward.
32 covers: mass construction <=5, force2, addition1, star division1,
pressure difference1+multiply1, correction division1+addition1, J multiply1,
absolute datum2+boundary multiply2, reaction2, residual sum6: <=26; remainder
covers the three scale accumulations and the gamma product. Scale sums and
certificate evaluation themselves are outward, not ordinary RN reductions.
The budget cannot be the measured residual. Report maxima and per-component
global upper=sum local uppers. Global exact oracle also verifies internal
pressure telescope and total external balance; checksum failures don't count.

Energy/work certificates use the same physical masses, actual star and u:
force identity E(star)-E(Jin/M) = sum dt*M*a*(star+Jin/M)/2 + rounding work;
projection identity E(u)-E(star)+E(u-star) =
(lambda+dt*ps)^T B*u + sum u*(atmosphere+wall) + sum u*e_projection.
Evaluate and publish separate outward intervals for energies, force work,
residual pressure work, boundary work and rounding work. Compute local force
and projection error enclosures from operation bounds, propagate by abs of
velocities into work bounds, then verify actual identity defect inclusion.
Wall work is zero; atmospheric work need not be discarded. Subtracting huge
energies is not the sole acceptance bound. Physical mutations must fail local
impulse/work gates, not simply broaden an interval to the measured defect.

Solve error: for exact free A, normal-path R_c=sum(M_f/A_f^2) to surface.
S=sum_c R_c gives lambda_min>=1/S: along each path, Cauchy-Schwarz, then sum
cell squared pressures <=S*lambda^T A lambda. Use outward upper S.
Recompute exact-geometry interval residual `r=B_exact*(ustar_exact+
M_exact^-1 B_exact^T lambda)`, with ustar_exact=Jin/M_exact+dt*a, wall excluded.
Thus squared lambda error <=S^2*sum r_c^2 and squared velocity M-error
<=S*sum r_c^2. Add coefficient/input/correction errors explicitly using
actual published u minus this exact expression. Can publish squared bounds
and combine norms by `(a+b)^2<=2a^2+2b^2`, avoiding runtime sqrt. Oracle
comparisons use these proven bounds, not a magic absolute tolerance.

## Workspace/resource bounds

No heap, recursion or runtime dependencies. Geometry is O(1) stored metadata,
O(base cells) validation. Stage scratch exactly **8F+11P f64** (checked usize
arithmetic): star,J,u,body,pressure,wall,atmosphere,impulse-upper (8F);
lambda,Pa,volume,rhs,r,z,d,Ad,diagonal,temporary,conversion (11P).
Extra-long or short arrays reject to expose layout mistakes. F<=3P+T,
P<=4096, T<=2048, so scratch <= (8*14336+11*4096)*8=1,277,952 bytes
(conservative, dry-tail admission reduces actual maximum). Constant stack
only, excluding caller storage. Per PCG iteration O(F+P), <=2000 iterations;
certification O(F+P) with <=six faces per cell, normal paths can use a reverse
normal scan O(P). No 60Hz claim or automatic cap growth.

## Frozen deterministic qualification corpus and negative controls

1. Six original systems: base4^3,h1,rho1000,dt1/64,ps37; m1 and alpha
1/4,1/2,3/4; hydro a_normal=-8 and dynamic a_normal=-8+(-1)^j.
Closed circulation flux1/128 around local (i0/1,j0/1,k0), exactly as source
report, opposite signs on its four faces. Independent dense Fraction solve;
pressure must exclude zero using certified error, and dynamic surface maximum
matches 55/4544,3/224,161/11328 within certified error and excludes zero.
Run all 3 normal axes x 2 reflections; tangent-axis exchange also covered by
transposing transverse input. No solver fixtures or analytic lambda injected.
2. Aligned m1,m2 and cut m2 (alpha1/4,1/2,3/4), base4^3; hydro and dynamic
fields, every axis/reflection. Additional fresh deterministic bounded input
faces from integer LCG seed0x7a31, a in [-1,1]/128, J from M times bounded
velocity; these may legitimately reject but successes undergo the full oracle.
3. Spatial reference: cube n4/8/16, exact H=1/3, h=1/n, alpha=RN(H/h-m),
rho1000,dt1/64,ps37,K=1/128; no optional tangent current. Potential
r=K(H-x)cos(2pi*y). Sample **continuous gradient** at free fitted face
locations; wall constrained zero and excluded from projected norm. Normal
samples -K cos, tangent samples -2pi*K*(H-x)sin; second tangent zero.
Use J=RN(M*u_sample), zero acceleration. Analytic discrete-gradient normal
is exact; tangent gradient is sinc(pi*h) times continuous gradient. Orthogonal
projection is M-contracting; free wall constraint compatible with trace-zero
surface potential. Test derived bound
||uout||_M <= (2pi*h)^2/24 ||ustar_tangent||_M +
certified solve/correction + sampling/geometry/trig/build errors.
No empirical ratio4 test. Representation of H, alpha,centroids,J/M accounted
separately. Independent stdlib Fraction Taylor interval oracle: pi from
Machin 16atan(1/5)-4atan(1/239), 160 alternating terms with next-term bound;
sin/cos rational Taylor to 160 terms, Taylor remainder |x|^321/321! (or stronger),
argument |x|<=8; arithmetic rational. Samples rounded from certified intervals;
if endpoints don't round identically, reject oracle generation, never assume
libm correctly rounded. Compare squared nonnegative norms with rational bounds
or certified rational sqrt intervals. Packet provenance includes exact inputs.
4. Exact geometry oracle reconstructs physical prisms independently, tests
wall/surface/tangent dual partitions, centroids, all published binary64 fields
and every certificate against Fraction. Independent solver uses dense rational
elimination for small systems; refinement uses proven residual bound, not a
large dense solve. Actual native debug/release and actual Rust wasm32 executed
under Node24 consume identical generated packets (JS transport only).
5. Bitwise rollback after each of six faults, dirty scratch reuse, both arbitrary
NaN-payload/signed-zero previous outputs AND a previous NONZERO success/report;
epoch mismatch, invalid lengths/indices, cap/overflow/underflow/nonfinite and
all geometry refusals. Confirm borrowed C and derived M unchanged and no tick.
6. Targeted physics corruptions, requiring intended gate: wrong C-average
mass+old P1 (exact ratio161/160), omit wall reaction, partial tangent mass,
surface face, mutate only B, M or correction factor. Independent Fraction
checker must reject physical residual/geometry, not unrelated hash checks.
7. New explicit path-filtered workflow runs fmt, Clippy, tests, qualifier with
fresh targets for native debug/release/executed WASM. Run old root workspace
regressions and old qualifiers separately, unmodified; count separately from
standalone crate. No implicit claim root tests cover browser/GPU/other crates.

## Delivery

Exact base/spec/implementation/head SHAs, protected-file hashes, fresh target
paths/toolchain/log manifests and counts. Only a DRAFT PR after all local gates;
no merge/ready, no task/design closure. Parent independent exact-SHA review and
CI remain mandatory. If blocked, retain diagnostics and report quantitative
failure with unchanged gates; do not relabel an unqualified implementation.
