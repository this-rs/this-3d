# Private prescribed-face phase certificate (test contract)

Decision 26ac1d6f-fb1a-4f63-85f1-edbb1f822bad only. This freezes the
qualification gates before measuring the Rust port. Source: proposed RFC v2
875d4680, UTF-8 SHA256 bf7760478a786749c8335cc1b123abbbb9c2d23d5855476f53c9391956292133.
No public API, pressure change, iterative coefficient solver, fallback, F1
relaxation, clipping, correction, velocity mutation, or basin composition.

## Supported arithmetic and traversal

Binary64, individual RN ties-to-even operations; no contraction, extended
precision, reassociation, FTZ/DAZ or fast math. This is a platform precondition,
**not** runtime detection of changed FP modes. All arithmetic is finite normal
or exact zero, including expansion intermediates, outward endpoints and unit
conversion; otherwise reject. No tolerance on bounds. Dimensions at least two
in each direction; x fastest. Face ID 3*cell+axis denotes the cell's positive
face. Periodic terminal wraps to zero once and matches its low twin bitwise.
Closed walls require zero normal speed in both stored end slots. Both slots
are validated; neither carries a transport degree of freedom after validation.
Validate every array, budget, theta, speed, boundary and fraction even at dt=0.

For nonzero speed choose upstream d by sign. Store exactly once per face
s=RN(dt/h), w=RN(s*abs(u)), phi=RN(w*C[d]), q=RN(theta*phi).
Prescribed theta=1 first; manual [0,1] coefficients are tests of this same
certificate, not a way to retry failure. Require 0<=q<=phi. Certify the
physical outgoing sum dt*abs(u)/h <= max_cfl <= 1 using outward intervals;
independently require exact outgoing stored phi <= C. For candidate start
at C, subtract outgoing q by increasing ID then add incoming q by increasing
ID. Skip zero amounts (zero transport copies bits). Independently grow exact
local expansions from stored face amounts with general TwoSum, no truncation.
Require exact R(q)=C+in(q)-out(q) and literal candidate both in [0,1].
The last check is not an epsilon comparison.

## Six caller ceilings, in step-integrated cubic metres

With exact V=h^3, delta=phi-q and ideal Phi=dt*abs(u)*C[d]/h:

| Report upper | Quantity to cover |
| --- | --- |
| W | V sum over unique faces of delta |
| Wmax | V max delta |
| P | V sum abs(phi-Phi) |
| D | total deviation from ideal face amounts, bounded using W+P |
| E | V sum abs(candidate-R(q)); also bounds absolute signed inventory drift |
| L | V sum abs(candidate-R(phi)) |

Use outward ideal-reference intervals, exact expansion differences, upward
nonnegative reductions and outward volume scaling. Budgets have no defaults.
Equality to a certified upper passes, anything below it rejects. No report
or C write before every check passes. Scratch may be dirty on failure.

## Predeclared gates

* Execute native debug/release and real WASM via Node. Independent rational
  oracle: reconstruct MAC incidences, wall/seam handling, shared RN amounts,
  exact local signs, literal outputs, all six uppers and inventory drift.
  Exercise cancellation, ties, separated exponents, nondyadic h, adjacent
  ceilings, under/overflow and residuals lost by nearest summation.
* Closed receiver example: literal v1 rho=1 gives 5/4, manual incoming
  theta=3/4 gives 1. Three full cells on a periodic cycle, phi=1/4,
  theta=1/2: W=3/8 at V=1 and L=0. W ceiling below 3/8 must reject.
* Exact S0-B, real two-cell pressure fixture in 4^3 at dt=1/16: theta=1,
  A=27/32, B=1, five gas cells=1/32, other cells zero. Balanced F1 0.1/0.2
  example: retain both bounded outputs, not universal bit identity.
* Mixed 3x4x5, permutations and reflection, invalid lengths, wall/twin
  mismatch, near endpoints and late failure must not partially publish.
* Re-run perturbed pressure fixtures (periodic x/z, wall y, unit cube,
  n=8/16/32, dt=.01, gravity -9.81, amplitude .001, CG cap 2000,
  tolerances 1e-8/1e-12/1e-14). No manufactured output on CG failure.
  On each successful pressure field, nonsaturated C=.5, theta=1, max CFL 1,
  W and Wmax ceilings zero, P/D/E/L ceilings 64 machine eps m3 each.
  At the initial head seven saturated counterparts reject. Retain their
  independently reconstructed rational rejection causes, not a requirement
  that every future pressure implementation must produce the same failures.
  A future bounded field may pass. Report this kernel's rejection, not
  cap/stagnation of an iteration that does not exist. Do not tune the kernel
  or pressure options to change the result, and never manufacture a velocity
  field when pressure itself rejects.
* Keep root regressions, fmt and clippy. No physical interface, phase-momentum,
  multi-step basin, convergence, completeness or real-time qualification.

## Running the private qualification

From the repository root, install the `wasm32-unknown-unknown` Rust target
and use `sh scripts/phase-ledger-qualify.sh` (Python 3.9+ and Node).
The script prints the directory containing the input packets, debug/optimized
native answers, and answers from the optimized Rust WASM executed in Node.
The independent Python Fraction oracle uses the *low* periodic storage copy,
reverses traversal and visits axes separately. It rounds from exact rationals
at each candidate/reference RN boundary. It checks every shared face, both
inventories, all six upper bounds and bitwise agreement on publication/rollback.
The WASM ABI exists only in this test build. Pressure runs natively to generate
velocity inputs, never inside the certifier. Reoriented CG packets transform an
existing projection; they are not independent re-solves of transformed problems.

Storage (N cells): 3N padded face slots (donor index + three f64),
N rows (six face indices + length), N staged f64; local expansion capacity 16.
Rows contain nonzero-speed faces only and are built in ascending face ID.
Caller-prescribed theta, when present, has 3N entries. Work is O(N);
there is no sweep count or convergence claim. Bounds can be conservative:
sign-oriented expansion components are reduced in reverse order with directed
upward addition, preserving signed cancellation. Exact power-of-two scalings
are recognized only in the supported exponent range. A rejection
can mean that a physical quantity was too large *or* that this implementation
could not certify it. In particular P is a bound, not a measured physical error.

## Review-driven qualification hardening

The following checks are fixed before executing the extended packet suite.
They change neither the certificate kernel nor a production contract:

* Reconstruct exact physical CFL, stored donor inventory, local R(q) and the
  rounded candidate from packet inputs for rejected numerical cases too.
  Imported saturated/rotated pressure packets must not pass merely by returning
  a hard-coded error. Independently validate the rejection cause. A budget
  predecessor may reject a conservative certificate rather than exceed the
  exact physical quantity: use an otherwise identical accepted, rationally
  audited certificate as the explicit witness in that boundary test.
* Execute the same packets in a nonoptimized native binary, an optimized native
  binary and actual WASM, then require byte-identical answers from all three.
* Exercise all six row faces on a nonzero 2 cubed periodic grid; separately
  reject unequal nonzero periodic twins and a nonzero high wall end slot.
* Exercise a 17-component nonoverlapping expansion (powers separated by 54
  exponents, from -480 through 384) to require capacity rejection.
* Add 128 deterministic dense-mantissa cancellation rows and their reversals,
  plus 20 signed midpoint/tie rows. For accepted expansion packets require the
  absolute upper to be at most (1 + 32*EPSILON)*abs(exact sum), with an exactly
  zero upper for an exactly zero sum. This tightness check has allowance for
  the 16-term expansion reduction; it is not a new acceptance tolerance in the
  kernel. A failure blocks the hardening, rather than enlarging that allowance.
* Record upstream pressure rejections without asserting that a solver must
  forever reject the two initially unsupported tighter cases. All successful
  pressure outputs remain subject to the same phase budgets and oracle.

### Tightness counterexample and signed outward reduction

The extended suite on `382aa22` failed its unchanged 32*EPSILON tightness
gate on `exp-612`. The exact sum is `-0x1.77af6fd70b0a8p-31`, represented by
the expansion `[0x1.2051e9eb00000p-48, -0x1.77b0000000000p-31]`.
Summing component magnitudes is conservative but loses cancellation: its
upper/exact-magnitude ratio was 1.0000117103695196. This is a quality failure,
not evidence of an underestimated error or an unbounded accepted phase.

Before rerunning the suite, the private `Expansion::abs_upper` correction is
specified as follows: orient every component by the already certified exact
expansion sign, then add signed components from largest to smallest using
the same general TwoSum-directed upward addition. A directed upward step
encloses its exact signed partial sum; induction therefore encloses the
absolute exact sum at completion. Retain all normal/range guards and capacity
rejections. Do not change the stored face ledger, candidate, six budgets,
phase admission rules or the 32*EPSILON test gate. The gate checks this packet
corpus; no universal relative-tightness theorem is claimed for arbitrary
expansions. This is a private arithmetic change requiring a new exact-head
review and native debug/release/WASM qualification, not a production change.

## Frozen saturated feasibility witnesses

`tests/fixtures/phase-feasibility/SPEC.md` and the committed historical
inputs, certificates and hashes were frozen before the new replay measurements.
They retain previously discovered numerical outcomes, not fresh predictions.
The private suite replays three prescribed n=8 saturated fields with theta
values, three theta=1 rejection controls, three C=0.5 controls and S0-B.
The unchanged kernel still receives theta, never direct q. The portable
stdlib-only checker audits packet/metadata identity and provenance, primal
capacity/conservation and residual reduced-cost certificates in exact rational
arithmetic, as well as output, rollback and representation regressions. The
existing 890-packet suite remains a separate required qualification.

Ideal exact q, rounded ideal q and theta-product-realizable lattice q are
different representations. The fixed lattice 2^-52 has an explicit per-face
loss and is only optimal within its restricted network, not globally in the
ideal problem; for the strictest fixture its loss is roughly 41.5 times the
ideal optimum. The six ceilings are numerical experimental limits, not
physical tolerances. Prescribed historical pressure fields must not be
regenerated or retuned to keep these regressions green.

These tests establish neither a basin nor phase-momentum, interface, energy,
duration or grid-refinement correctness; they do not generalize to n16/n32 or
arbitrary C. A split applied after a 2^-60 predictor perturbation has already
rounded away cannot recover it; the h versus h/2 interface geometry remains
unresolved. No public API or production solver is provided by this suite.
