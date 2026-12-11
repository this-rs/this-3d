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

Next stages require separate evidence: **F2**, liquid-only pressure projection
and an interface condition (hydrostatics, full-liquid regression); **F3**, sharp
geometric advection with independent interface/deformation tests; **F4**,
coupled fraction–velocity timestepping and gravity-wave/dam-break references.
