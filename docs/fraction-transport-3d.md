# Transport of a prescribed liquid fraction (F1)

`Grid::advect_fraction(&mut c, [u, v, w], dt, max_cfl, &mut scratch)`
transports cell averages on the **existing** uniform 3D MAC grid. Both scalar
slices are exactly `grid.cell_count()` entries long, x fastest. Supply the
same face layout as `Grid::step`, but as immutable slices. This is a separate
call: if it rejects a velocity from an earlier fluid step, that earlier step
is **not** rolled back. There is no liquid mask in the pressure solve.

## Flux contract

`C` is liquid volume / cell volume, dimensionless. A face with outward
velocity `s` (m/s) carries signed liquid volume `dt h² s C_upwind` (m³);
the cell inventory is `h³ C`. For each of its six faces let `b = s dt/h`.
One unsplit finite-volume update is

    C_new = (1 - sum_out b) C_old + sum_in |b| C_neighbour.

The donor loses the same weight that the receiver gains: interior faces
cancel in the global volume balance; periodic terminal faces match exactly
and wall normals are zero. With zero net velocity flux in each cell the
weights sum to one, so constants are preserved and the result is in [0,1] in
exact arithmetic if the sum of the **outgoing** weights is at most one. A
per-axis CFL check is insufficient. Retained inventory and incoming
contributions are evaluated separately; at unit Courant an arbitrarily small
representable donor is copied without subtracting it from a full cell.

- `max_cfl` must be in (0,1]; `dt` is finite, nonnegative, in seconds.
  Positive `dt/h` must be representable as a normal finite number. A zero
  step still checks inputs, including local balance.
- All faces must be finite. For each cell check
  `abs(sum_axis(hi-lo)) <= 16 ε max_face(abs(speed))`, in m/s, where ε is
  `f64::EPSILON`. The roundoff scale allows for three differences and two
  additions on six faces; it is not a user-adjustable compressibility model.
  The corresponding divergence scale is obtained by dividing by `h`.
  An RMS tolerance in `Grid::project` is **not** a pointwise guarantee.
- Reject any non-finite/out-of-bounds input or candidate, even an overshoot
  of one ULP. Thus an almost balanced field with full cells may reject even
  if the local balance test passes. Nothing is clipped or redistributed.
  On any error the entire fraction is unchanged; scratch has no postcondition.
  On success the global integral is conserved to floating-point roundoff,
  **not** promised bit-for-bit for arbitrary data.
- Work O(N), six face samples per cell plus linear validation/copy; 8N
  bytes of caller-owned scratch in addition to the 8N-byte fraction and
  existing MAC velocities. No heap, pressure solve, or face-flux arrays.

## Checks and reproducible cost

Run `cargo test --locked --release --test fluid3d_fraction -- --test-threads=1 --nocapture`.
An 8×6×5 projection test first advances a divergent alternating velocity with
acceleration, verifies a nonzero CG iteration count, then moves one corner cell
across three periodic seams in one positive scalar timestep. Other references
include exact six-direction shifts at unit Courant, a closed wall circulation,
stationary and uniform fractions, late rejection, and the smooth translation
below. No pressure-at-interface or dam-break behavior is inferred from them.

In a periodic 1 m cube take
`C = 1/2 + sin(2π(x+y+z))/4` (coordinates in metres), analytically averaged
over each cell. Translate at (1/2, −1/4, 1/8) m/s to T = 1/4 s, with
`dt/h = 1 s/m`. Compare with the **continuum translated cell averages**.
As a second oracle the discrete Fourier multiplier for this mode is
`G = 1 − (7/8)(1−cos θ) − i (3/8) sin θ`, θ = 2π/n. Its predicted RMS
error is compared to the measured error within `128 ε n` absolute
(roundoff allowance for trigonometry and repeated steps). The refinement gate
requires the fine RMS below 0.7 times the coarse RMS, with margin around the
first-order asymptotic ratio of 0.5. Volume drift uses compensated sums and
an absolute budget of `64 ε × steps × domain volume` in m³, accounting for
the six weights and their sums per step without dividing by the liquid inventory.

| Grid | Steps | RMS error in C | Measured volume drift (m³) | Time per step, median (range) |
| --- | ---: | ---: | ---: | ---: |
| 16³ | 4 | 0.03563768 | 0 at displayed precision | 64 µs (25–86 µs) |
| 32³ | 8 | 0.01890494 | 0 at displayed precision | 0.61 ms (0.47–1.11 ms) |

Five release invocations on macOS 26.5.2 arm64, rustc 1.100.0. Time covers
only scalar advances, including validation and commit; compilation, allocation,
initialization, and error calculation excluded. Host load was not controlled;
this is not a timing gate. Observed spatial/temporal refinement order ≈0.91
at fixed Courant number. These errors measure numerical diffusion, not a sharp
interface: for example a single full cell need not remain full as it moves.

## What this does not solve

Unlike semi-Lagrangian interpolation, donor-cell transport has a shared
conservative face flux. Unlike geometric VOF it does not reconstruct the
interface or integrate swept polyhedra. See LeVeque,
[*Finite Volume Methods for Hyperbolic Problems*, §20.1](https://www.clawpack.org/fvmhp_materials/),
for the donor-cell baseline; [Weymouth & Yue (2010)](https://doi.org/10.1016/j.jcp.2009.12.018)
describes a distinct geometric VOF method. No interface pressure, buoyancy
feedback, surface tension, turbulence closure, rendering or interaction with
a sphere is implemented here.

## Opt-in shared projected-volume-flux step (F2 contract slice)

`Grid::step_with_fraction(fields, &mut c, dt, physics, &mut scratch,
FluxOptions { step, max_velocity_correction })` is the composed path. Its
scratch length is `fraction_step_workspace_len()`: two full sets of MAC faces
plus five cell vectors (at most `13N` `f64` entries). The extra equilibration
and scalar work is O(N), with no heap allocation. The velocity predictor,
viscosity, acceleration and ordinary CG pressure projection are unchanged. The
projected velocity and scalar are staged. A correction produces **one unique
oriented face speed in m/s**, shared by adjacent cells; the terminal periodic
copy is an exact mirror and wall normals remain exactly zero. The total
signed volume flux is `dt h² u_face` (m³), and the transported liquid flux is
this quantity times `C_upwind`. Only after *every*
projection, flux, scalar CFL and candidate-bounds check succeeds are both
the balanced velocity and fraction published. On error both remain bitwise
unchanged; scratch may change.

The correction has two parts. Let `U` be the largest projected face magnitude.
For `U>0`, choose a common normal power-of-two quantum
`q=2^(floor(log2 U)-45)` m/s. Round unique faces to integer multiples of `q`
(initial magnitudes <`2^46` quanta). In descending x-fastest lexicographic
cell order, send each cell's signed **integer** six-face imbalance to its
parent through one shared interior face. The parent receives the opposite
change. The root must balance because every interior and periodic face appears
twice with opposite orientation, and walls carry zero; no mass source is
inserted. Reject a coefficient reaching `2^48` quanta. Consequently each
six-face sum and its dyadic `f64` conversion are exact below `2^53`: the final
cell face sum is checked to be **zero**, not merely below F1's unchanged
`16 ε` gate. Subnormal flux quantum, representability, correction-budget or
scalar failures reject atomically. At zero speed the exact zero field passes.

`max_velocity_correction` is a mandatory finite nonnegative physical budget in
m/s, compared with every **unrounded** pressure-projected face. The report
gives CG iterations, RMS divergence before/after, and maximum actual face
change. The tree correction is conservative but **not a pressure gradient**;
it may alter vorticity and kinetic energy. A tight budget can reject an
otherwise RMS-converged pressure solve. It should be selected from the
application's admissible velocity/energy error, not increased merely until a
case passes. F1's outgoing CFL and [0,1] gates remain in force. For exactly
balanced faces, a nearly full cell uses the mathematically equivalent convex
combination of **vacant** fractions; that avoids a one-ULP `1+ε` from summing
positive liquid weights. Merely near-balanced prescribed faces retain F1's
strict rounded-candidate rejection. This is not clipping or a mass source.

Before implementation the 13×11×9 witness gate fixed `h=0.04 m`, `dt=0.01 s`,
`ν=0.0004 m²/s`, acceleration `(0.02,0,0) m/s²`, the three reviewer trigonometric
face fields and alternating `C=0.28/0.72`; the correction ceiling was
`1e-5 m/s` (0.05% of its 0.02 m/s mean streamwise scale). On this case the
ordinary step reached RMS divergence `7.6515e-9 s^-1` in 44 iterations but
F1 rejected its local imbalance. The shared path also used 44 iterations,
then had zero measured RMS divergence, maximum face correction
`5.24677e-9 m/s`, compensated liquid-volume drift zero at displayed precision,
and a relative change of `3.9043e-10` in the periodic MAC-face kinetic-energy
proxy `0.5 h³ Σ face_speed²` versus the uncorrected projected faces. This proxy
counts only unique physical periodic faces when evaluating physical energy;
neither this small case-specific difference nor a conservative scalar step is
an interface-pressure or sharp-VOF validation. A separate smooth divergent
periodic 9³ case survived 20 physical/transport steps with peak correction
`1.6777e-8 m/s`, bounded fractions and volume drift under
`64 ε × steps × domain volume`; mixed free-/no-slip walls, periodic mirrors,
constants, a 12-step initially sharp 0/1 fraction, CFL and late rollback are
regression tests.

Remaining stages require separate evidence: liquid-only interface pressure and
hydrostatics, **F3** sharp geometric advection with interface/deformation
references, and **F4** buoyant two-way coupling plus gravity-wave/dam-break
references. This F2 slice is a passive projected-flux compatibility contract,
not a completed dynamic 3D free surface.
