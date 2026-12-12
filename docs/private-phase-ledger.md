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
Closed walls have zero normal speed on both ends. High wall slots are inert.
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
  On the seven supported fields, nonsaturated C=.5, theta=1, max CFL 1,
  W and Wmax ceilings zero, P/D/E/L ceilings 64 machine eps m3 each.
  Retain seven saturated negatives; report this kernel's rejection, not
  cap/stagnation of an iteration that does not exist. The RFC prototype
  failed to admit all seven; do not tune the method to change that result.
* Keep root regressions, fmt and clippy. No physical interface, phase-momentum,
  multi-step basin, convergence, completeness or real-time qualification.

## Running the private qualification

From the repository root, install the `wasm32-unknown-unknown` Rust target
and use `sh scripts/phase-ledger-qualify.sh` (Python 3.9+ and Node).
The script prints the directory containing the input packets, native answers,
and answers obtained by instantiating the optimized Rust WASM in Node.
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
absolute expansion components are summed upward, and exact power-of-two
scalings are recognized only in the supported exponent range. A rejection
can mean that a physical quantity was too large *or* that this implementation
could not certify it. In particular P is a bound, not a measured physical error.
