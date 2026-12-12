# Experimental P0: frozen liquid-slab pressure only

This opt-in API is **not a VOF or moving free-surface method**. No scalar,
interface, gas, body, predictor, gravity or F2 operation occurs. Existing
`Grid::project`, `step`, `advect_fraction` and `step_with_fraction` are unchanged.
Do not project an already-projected `Grid::step` result as a gravity predictor.

## Provenance and predeclared qualification

Design RFC: PO `cf6c2ce2-d6be-4309-ab63-e2055a556306`. Independent scientific
review: `faa256db-9de4-498f-bfee-8f69da3b921f`. The latter is **NO-GO for the
unamended RFC**, and supplies the corrected P0 specification used here. Neither
text is evidence of this implementation's accuracy. Premeasurement record:
`ef427b03-3e0d-4c7e-a6b4-ee6a7e7ae922`; implementation decision:
`72af6d95-5a1e-445d-8aa5-4932aea0faa6`. Baseline:
`41efe90fa4b5e8b47ed09a402405a0322b9cc9c1`, with #112 already merged. #115 is
independent and is neither consumed nor modified.

Fixed SI gates (before any measurement): n=16,32,64, h=1/n m, H=.5 m,
rho=1000 kg/m³, dt=.01 s, PCG budget=2000, solver target=1e-13/s, actual
rounded-face RMS <=1e-11/s and Linf <=1e-10/s. Hydrostatic one-step velocity
<=1e-10 m/s and pressure <=5e-6 Pa; 1000 carry-over steps <=1e-8 m/s with the
same divergence gates. Modal discrete-oracle max potential error <=1e-12 m²/s,
velocity <=1e-10 m/s; n32 continuum relative errors <=.01, both adjacent
refinement ratios <=.4. These are fixture gates, NOT a general order theorem.
A failure does not authorize raising them. The ignored release qualification
must be run and independently reviewed on the exact candidate before any GO.

## Admission and outputs

`Grid::project_liquid_slab` admits exactly `0 <= layers <= ny`, liquid j<layers,
x/z periodic, y exterior walls. A full-liquid grid additionally admits periodic
y. There is one connected liquid component, not an arbitrary mask. A mixed
slab's Dirichlet plane is at y=layers*h, distance h/2 from its last cell centre.
The interface normal velocity is **free**, not a rigid lid. Wall normals must
already be zero, even a one-ULP leak rejects. Wall tangential velocities are
not constrained, regardless of the transport slip flags. Every input periodic
twin must be bit-identical, including signed zeros (stricter than the old API).
Air-air velocities are preserved bitwise, including inactive periodic twins.
All-air calls validate buffers/options/boundaries but perform no iteration,
metric division, conversion or velocity write. Inactive pressure and potential
are +0, which means **no liquid pressure**, not a prediction of gas pressure.

Only a **constant** `surface_pressure` is supported. There is deliberately no
spatial-load API. Adding variable pressure requires a new review, the same
lifting in RHS and final gradient, and the nonzero-work oracle below.

The returned potential r is relative to `report.datum_pa`: surface pressure for
a mixed slab, reference pressure for full liquid. Absolute pressure is rounded
`datum_pa + (rho/dt)*r`. In the full case r has mean zero (up to roundoff).
For the usual q=dt*(p-p_ref)/rho, use the **two-part representation**
`q = report.datum_potential + r`; do not round away r by forming a large constant
sum and then differentiate it. This explicitly preserves constant pressure
shifts without subtracting large nearly-equal absolute pressures. Absolute Pa
may of course lose sub-ULP increments at a very large datum; no relative
pressure-accuracy promise is made there. Nonfinite/unrepresentable arithmetic
rejects; the output Pa field is not used to reconstruct the velocity gradient.
Changing rho/dt changes Pa conversion, not the prescribed predictor projection.

## Equations, signs and metric

B has outward incidence s*A, A=h², V=h³, M0=diag(A*ell), q in m²/s.
K=B M0^-1 B^T, b=-B u* + B M0^-1 T, T=s*A*q_Gamma on surface faces.
`u+ = u* + M0^-1(B^T q - T)` and `b-Kq = -B u+` before rounding.
The constant datum is lifted analytically, leaving homogeneous r at the surface.
The implementation solves the equivalent symmetric `S=K/h`:
LL edge weight 1, surface diagonal 2, RHS=-h*sum(s*u*). There is no duplicated
volume/density/time factor. A/h=h has units m; b has units m³/s. For a full
component S has one constant null vector; all other admitted nonempty slabs are
SPD. `x^T S x = sum_LL(xL-xR)^2 + 2 sum_surface xL²`.

Physical closed-component compatibility follows from **paired unique faces**
and exact zero exterior walls. There is no source API, arbitrary mask or hidden
incompatible-source correction. The rounded full RHS can have a nonzero mean
because of local arithmetic; only this numerical mean is removed from the search
residual and reported,
not classified as incompatible physics. PCG and Jacobi are projected onto the
one mean-zero subspace. This does not implement a general multi-component
solver: adding masks/sources requires per-component compatibility, gauges and
the opposite-source/two-Neumann-components rejection test. Global cancellation
would not be sufficient. No row-only pinning or air zero-diagonal solve occurs.

## Precision, rejection and cost

Each local six-speed signed sum uses a fixed-size error-free TwoSum expansion,
not `(dx+dy)+dz`. Under IEEE binary64 round-to-nearest and gradual underflow it
represents the exact real sum of the input speeds. Sum of absolute expansion
terms, division by h, and scaled RMS operations are rounded upward; zero stays
zero, arithmetic overflow or lost nonzero underflow rejects. The report's RMS
and Linf are **conservative upper bounds**, not exact equality certificates.
The Newton square-root's final two successors guard its rounding. No F1/F2
certificate is produced. RHS formation and actual face diagnostics are separate;
the original true b-Sq is recomputed at EVERY iteration on the actual stored
physical potential, including its rounding. Only search directions are normalized
by RHS scale. No final potential rescaling can invalidate an internal stopping
criterion. A fixed 32-iteration restart limits conjugacy drift; no recursive
residual is used to declare convergence.

All faces and absolute pressures are staged. Any options/length/geometry,
boundary, scale, iteration, conversion or late actual-face failure leaves **all
five public output arrays bitwise unchanged** (scratch unspecified). Pressure
outputs need not initially be finite; they are outputs, not solver seeds.
Input fields must be finite even in inactive air. Metrics h²,h³ and 1/h²,
rho/dt and normalized solver target must be normal/representable; this is a
conservative numerical admission restriction, not a physical incompatibility.
Checked workspace is F+7N f64, F=u_len+v_len+w_len, independently checked on the
actual usize width (no inherited 13N claim). At n64 F=798720, N=262144:
2,633,728 f64 = 21,069,824 bytes scratch, plus five caller-owned public fields.
No heap, dependencies, unsafe or usize label buffers. Iteration and validation
cost is O(active_cells*iterations + all_faces + N); all air is still validated.
There is no uniform latency/conditioning guarantee or real-time claim.

## Independent oracles and scope of energy claims

* Hydrostatics: predictor y=-.0981 m/s on active interior AND surface faces,
  bottom normal zero. `p-p_Gamma=rho*9.81*(H-y)`, r=dt*9.81*(H-y).
  Wrong shared distance h instead of h/2 still gives zero velocities but adds
  306.5625 Pa everywhere at n16 (76.640625 Pa at n64). Velocity-only rest is
  therefore NOT a pressure test. Carry-over must use each published field.
* Modal: q=.01 cos(2pi*x) cos(pi*y) cos(2pi*z), u*=.1ex+grad_CONT(q).
  k=(2pi,pi,2pi), kappa=2sin(kh/2)/h, c=(k·kappa)/(kappa·kappa).
  Discrete r=c*q; u_h=u*-G_h(c*q), including the half-weight top face and
  exactly one periodic seam. Analytic continuum relative velocity errors are
  .0015197977664, .0003789573181, .00009467749845 at n16/32/64.
  Unequal modes/counts and multimode fixtures prevent axis/eigenmode shortcuts.
* Quadratic: r_cont=alpha*(y²-H²), predictor y=2alpha*y (except wall).
  Correct stencil gives `r_h=r_cont-alpha*h²/4`, not r_cont to roundoff.
* Nontrivial solenoidal one-layer input: alternating top velocities and x-face
  differences cancel locally; pressure is zero and projection must leave it
  unchanged. Zero net surface flux does not constrain local surface speed.
* The variable-load **future precondition** (not this API): one liquid layer,
  even nx>=4, Q_i=Q*(-1)^i, predictor zero. Then r_i=Q_i/3,
  u_top=-4Q_i/(3h), |ux|=2|Q|/(3h), positive work
  `(4/3)*rho*Ncol*A*Q²/h = 2E+`. A single column has zero work and cannot
  establish this sign. Constant pressure has zero boundary work at exact
  compatibility. Our energy test uses the solenoidal nonzero-input pattern.

For unique active faces E=(rho/2)sum A*ell*u² (ell=h for LL, h/2 at surface),
`E+-E*+E_delta = rho*r^T B*u+` for homogeneous relative surface pressure.
For general load the right side is `rho*q^T B*u+ - rho sum_surface q_Gamma*s*A*u+`.
Published rounded faces add a **separate gradient-rounding term**; do not hide
it in the linear solver residual. Tests compute residual work, rounding work
and signed boundary flux independently. Flux identity tolerance is a rounding
budget on the two sums, not V_L*max|D| (the latter bounds physical net flux).
Curl tests divide circulation by loop area (1/s); harmonic periods must also
be checked. F2 can keep divergence and curl zero while changing a harmonic
period: uniform periodic ux=1+2^-50 rounds to 1 at F2 quantum2^-45. That is
not a periodic pressure gradient and this API never calls F2.

Qualification remains separate from implementation: independent exact-SHA
review, long carry-over release runs, exact-head CI and fresh-main integration
checks are required. No merge/ready operation is part of this tranche.
