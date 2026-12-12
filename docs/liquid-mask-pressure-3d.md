# Experimental liquid-masked pressure projection (F3a)

`Grid::project_masked` projects velocities onto a divergence-free field on the
**liquid** cells of a prescribed mask, with the gas pressure fixed to zero
(free surface). It is **not** a free-surface time integrator: there is no
interface transport, no gravity, no predictor and no body coupling. The mask is
an input, exactly like the fraction in `advect_fraction`.

Existing `Grid::project`, `step`, `advect_fraction`, `step_with_fraction` and the
P0/P1 slab and frozen-interface APIs are unchanged.

## Admission

- The mask has one `bool` per cell (`true` = liquid), length `cell_count()`.
- At least one **gas** cell exists. A full-liquid mask is rejected: its operator
  is singular and that case is served by `Grid::project`.
- Every liquid cell is connected through liquid cells, across existing
  neighbours (periodic wrap or interior wall-adjacent faces), to a gas cell.
  A liquid component without gas contact is rejected, because its Neumann
  operator is singular.
- Velocity buffers and periodic twins follow `Grid::project`. Wall normals must
  already be zero.
- `scratch` has length `workspace_len()` = `4 * cell_count()` (CG vectors for
  pressure, residual, direction and product; gas entries stay at zero).

## Discrete system

For a liquid cell `c`, let `N(c)` be its existing neighbours across the six
axis faces (periodic wrap or interior; wall faces have no neighbour). Gas cells
carry pressure zero. The correction on a face between `a` and `b` (in +axis
order) is `(p_b - p_a)/h`, applied only if at least one side is liquid.

Find `p` on liquid cells such that the corrected divergence vanishes:

    A p = -D,   (A p)_c = (1/h²) * sum over N(c) of (p_c - p_n),

with `p_n = 0` for gas neighbours, and `D_c` the divergence of the input faces.
`A` is symmetric positive definite under the admission rules above. The solve is
preconditioner-free conjugate gradients with the caller's tolerance and
iteration budget.

## Output and validation

- Faces with both sides gas are **bitwise unchanged**. Wall faces stay zero.
- Liquid-touching faces are rewritten from the input as
  `u_f - (p_b - p_a)/h` (gas `p` = 0), then staged and copied only after all
  checks pass.
- Success requires the RMS divergence **over liquid cells** of the rounded
  output faces to be at most `options.tolerance` (1/s). Failure leaves every
  velocity field unchanged.

## Predeclared gates (fixed before any measurement)

Oracle: `G(q)` is the face field `(q_b - q_a)/h` on liquid-touching faces, with
`q` a smooth field on liquid cells and zero on gas cells, and arbitrary but
finite values on gas-gas faces. Because `D = div G(q) = -A q`, the exact
projection returns `p = q` and zero velocity on every liquid-touching face.

Fixed SI parameters: `h = 1/16 m`, grid `16 × 16 × 16`, `tolerance = 1e-12 1/s`,
`max_iterations = 2000`, periodic in x and z, walls in y with `Free` slip.

Gates for the oracle case:

1. Projection returns `Ok`, with an iteration count in `1..=2000`.
2. Maximum absolute velocity on liquid-touching faces after projection
   `<= 1e-9 m/s`.
3. Recovered pressure on liquid cells differs from `q` by at most `1e-9` in
   absolute value, relative to `max|q| = 1`.
4. Gas-gas faces are bitwise identical to their input.
5. Liquid-cell RMS divergence of the output `<= 1e-12 1/s`.

Negative tests, each required to return `Err` with fields unchanged:
full-liquid mask; no liquid cell; a liquid component with no gas contact;
mask length wrong; non-finite velocity; zero iteration budget.

These are fixture gates for this slice, not a general convergence-order claim.
A failure does not authorise raising a gate; it blocks the PR.

## Limits

- Only the cell-centred Dirichlet gas condition at the neighbour centre; there
  is no ghost-fluid or sub-cell interface placement. That is first-order at the
  surface and is not claimed otherwise.
- No surface tension, no density jump, no gravity. Gravity and the time
  integration of the free surface are later slices.
