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
- At least one **liquid** and one **gas** cell exist. A full-liquid mask is
  rejected: its operator is singular and that case is served by `Grid::project`.
  No further connectivity test is needed: the face graph of the grid is
  connected, so every proper nonempty liquid set has a face onto a gas cell and
  the operator is nonsingular.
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

- Faces with both sides gas are **bitwise unchanged**, including both periodic
  seam twins: a seam twin is copied only where the seam face touches liquid.
  Admission accepts `+0.0 == -0.0` on a seam, so an unconditional copy would
  rewrite a sign bit. Wall faces are never written.
- Liquid-touching faces are rewritten from the input as
  `u_f - (p_b - p_a)/h` (gas `p` = 0), then staged and copied only after all
  checks pass.
- Success requires the RMS divergence **over liquid cells** of the rounded
  output faces to be at most `options.tolerance` (1/s). The final check uses
  the same conservative upper-bound arithmetic as P0/P1, applied to all six
  published face values before copying. The CG residual is not this bound.
  Failure leaves every velocity field unchanged.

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
3. Not a separate gate: the pressure is not returned, so it is observed only
   through gate 2 (the implied corrections equal `(q_H - q_L)/h`).
4. Gas-gas faces are bitwise identical to their input.
5. Liquid-cell RMS divergence of the output `<= 1e-12 1/s`.

Negative tests, each required to return `Err` with fields unchanged:
full-liquid mask; no liquid cell; mask length wrong; non-finite velocity;
zero iteration budget.

These are fixture gates for this slice, not a general convergence-order claim.
A failure does not authorise raising a gate; it blocks the PR.

## Limits

- Only the cell-centred Dirichlet gas condition at the neighbour centre; there
  is no ghost-fluid or sub-cell interface placement. That is first-order at the
  surface and is not claimed otherwise.
- No surface tension, no density jump, no gravity. Gravity and the time
  integration of the free surface are later slices.

## Measured results (16³, h = 1/16 m, tolerance 1e-12 1/s)

Run with `cargo test --locked --test fluid3d_liquid_mask -- --nocapture`.

| Case | Iterations | Liquid RMS divergence | Liquid max divergence |
| --- | ---: | ---: | ---: |
| Exact oracle, bottom 8 layers liquid | 13 | 8.95e-13 1/s | 4.21e-12 1/s |
| Arbitrary velocities, spherical liquid blob | 58 | 9.47e-13 1/s | 2.82e-12 1/s |
| Hydrostatic column, uniform gravity predictor g·dt on liquid y-faces | 8 | — | max residual \|v\| 4.2e-17 m/s |

The hydrostatic column has no gravity in the solver: the caller prepares the
predictor `v = -g dt` on liquid-touching y-faces and the projection must cancel it
with a linear pressure column; horizontal faces must stay zero.

Gate 5 is the RMS gate. The RMS value is close to the 1e-12 limit (about 0.9
of it); the max value is larger and is not gated. Rejections in the
negative-case test return `Err` and leave every velocity field bit-identical.
Gates 2 and 4 hold with the margins the tests assert.

## Process note

Independent review of `a4e9485` (read-only, session `3d937b17`): **NO-GO**. The
projection ended with the shared `copy_end_faces`, which copies every periodic
low twin onto its high twin. Admission accepts `low == high`, true for
`+0.0 == -0.0`, so a gas-gas seam twin holding `-0.0` was rewritten to `+0.0`
and the bitwise gas-gas contract was broken. Fix: copy seam twins only on
liquid-touching seams (`copy_liquid_end_faces`); wall faces are never written.
A regression test reproduces the reviewer's counterexample
(`u[u_index(16, 9, 0)] = -0.0`) and fails on `a4e9485`, passes after the fix.
The review also found gate 4 under-tested (seam twins `i = N`, `k = N` skipped;
blob checked on `u` only; NaN rejection compared loosely): the gas-face check is
now one helper over all three fields and all seam twins, and rejection compares
bits. The reviewer could not run `cargo test`/`clippy` in its sandbox; those
runs on the fixed SHA are the author's and the CI's until the next review.

The test first asserted the **maximum** liquid divergence against 1e-12. That
differs from the predeclared RMS gate, so the assertion was changed to the RMS
gate before any result was accepted. The admission text was also narrowed to
the actual invariant (both cell types present) before measurement, because the
face graph of the grid makes a connectivity test redundant.
