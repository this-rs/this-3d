# Moving and rotating immersed sphere

The optional `fluid3d` API advances a **single**, strictly interior sphere on a
triply periodic MAC grid. `step_with_moving_sphere` takes a prescribed centre
and rigid velocity; `step_with_sphere_body` updates the centre, velocity and
angular velocity of a uniform sphere. The existing `step_with_fixed_sphere`
shares the strict containment contract below; its interior numerics and
reference test are unchanged. The solver uses no reference drag,
torque coefficient, or periodic correction.

## What is conserved?

On each unique MAC face inside the old sphere mask, relax the predicted
normal velocity towards the corresponding component of **V + Ω × r**,
where **r** is the actual face position minus the old sphere centre. The
fluid update is `u' = u + dt/(η+dt) (u_s − u)`. Accumulate the equal and
opposite reaction `δp = ρh³(u − u') e_c` using the rounded velocities,
and `δL = r × δp` from the same face. Report impulses in kg·m/s and
kg·m²/s; divide by the step duration for mean force and torque from the
penalty. The pressure projection follows; the integrated pressure
gradient has zero linear impulse on periodic axes.

The whole grid retains fluid including the volume inside the sphere.
Advance the rigid state using positive **excess** mass
`m_e = m_solid − ρ(4πR³/3)` and excess inertia `I_e = 2m_e R²/5`; adding
the whole solid mass would count the interior fluid twice. Total discrete
linear momentum is grid momentum plus `m_e V`; it changes only by applied
external impulses up to roundoff. Supply net solid loads independently of
the uniform fluid acceleration; for settling, buoyancy enters through
`m_e g`, not through a drag model. Finite relaxation and a binary moving
mask make the fictitious inner fluid an approximation, not an exact
surface-stress evaluation.

Only the **exchange** guarantees reciprocal angular impulse. A torus has
no cut-independent angular momentum: viscous and advective fluxes through
the chosen cut can change the cut-based moment of fluid momentum. In the
initial quiescent-fluid spin test there is no transport before the penalty;
the periodic pressure gradient also contributes zero to that measured
moment because each transverse lever arm is constant along its component
axis. The test can then check angular impulse using the actual projected
velocities without claiming multi-step global angular conservation.

The fluid/solid split is first order. After external loads, the body uses
the old pose in the penalty and advances its centre with the new velocity.
In a penalty-only update, let `B` map the six rigid velocities to target
normal velocities at the active faces. After mass scaling, the coupled
slip operator has eigenvalues bounded by
`1 + ρh³ × Σ(1/m_e + |r × e_c|²/I_e)`, the trace bound on the rigid response
plus the identity fluid response. Require this bound times `dt/(η+dt)`
to be at most 2 for a non-amplifying penalty substep. This sufficient check
is conservative, not a stability proof for a full moving-mask step.
Fluid CFL/viscous checks and pressure tolerance also apply. The sphere
must remain strictly inside the box after the step and move at most half a cell
per coordinate. No wrap across a seam, contact, orientation state, neutral
or lighter-than-fluid bodies, or more than one sphere. Failure of any
check leaves caller fields and body untouched; scratch contents are not
preserved. No allocation or extra caller workspace. Additional work
scales with the sphere's face bounding box, not with solving a second
pressure system.

## Boundary contract (fixed and moving spheres)

All three entry points (`step_with_fixed_sphere`, `step_with_moving_sphere`,
`step_with_sphere_body`) now require **positive clearance on both sides of
every axis**: `center[a] > radius` and `center[a] + radius < n[a] * h`.
These strict comparisons use `f64`; clearance must remain resolved after
rounding. No tolerance, inward nudge, clipping or periodic remapping is
applied. Touching or crossing either boundary is unsupported, even when a
dynamic sphere would move inward. The dynamic step checks the old pose and
the proposed new pose before publishing either the body or caller fields.
Invalid initial geometry returns `InvalidInput("fixed sphere")` or
`InvalidInput("moving sphere")`; an invalid proposed pose returns
`InvalidInput("new sphere pose touches or crosses box boundary")`.

This intentionally tightens the inclusive fit check shipped in #97/#105.
At `N=8, h=0.125, R=0.25, cy=cz=0.4375`, the previous APIs counted 33
normal `u` faces for `cx=0.25`, but only 32 for `cx=0.75`: the terminal
face at `x=L` was omitted without remapping it to `x=0`. Axis permutations
exhibit the same defect. Rejecting **both** tangencies avoids asymmetric
reaction without extending the mask or angular-lever-arm convention.
Strictly interior masks, forces, torques, projection and benchmarks are
unchanged. This is not support for crossing a periodic seam.

Regression risk: callers that initialized a tangent obstacle, filled the
box diameter exactly, or advanced to exact tangency now receive an error;
callers matching the previous next-pose error string must also adapt.
Do not silently treat that error as a successful step. Keep a numerically
resolved clearance, stop before contact, or implement a separately validated
periodic mask/lever-arm scheme. No global angular-conservation claim is added.

`tests/fluid3d_sphere_boundary.rs` covers both sides of x/y/z on cubic and
rectangular grids, old and new dynamic poses, bitwise field rollback after
nonzero speculative forcing, and accepted interior compatibility. On merged
baseline `124e002b`, the rejection tests fail and the fixed/prescribed force
diagnostic reproduces the exact 33/32 counts; with this fix they pass.

## Reference protocol

Run the integration tests and both release examples:

```sh
cargo test --locked --test fluid3d_moving_sphere -- --nocapture
cargo run --locked --release --example validate_moving_sphere -- settling
cargo run --locked --release --example validate_moving_sphere -- rotation
```

In both cases `L = 0.16 m`, `D = 0.06 m`, `ρ = 1000 kg/m³`,
`ν = 0.001 m²/s`, `D/L = 0.375`, `N = 20, 32` (7.5 and 12 cells
across the diameter), `νη/h² = 1/16`, and `νdt/h² = 0.15`. Run
at least 6 s from rest; average over each of the last two windows, each
one twelfth of the run (about 0.5 s). Refinement varies both `h` and
`η, dt ∝ h²`; it is not an independent time- or domain-refinement study.
The tolerances below are preset engineering acceptance gates, not bounds
for other resolutions, volume fractions or Reynolds numbers.

- **Settling.** Apply a constant downward body force with isolated Stokes
  terminal Reynolds number `F D / (6πμRν) = 0.05`. Use a uniform
  opposing fluid acceleration `F/(ρL³)` to cancel the net external
  momentum input in the periodic box. From rest, with `m_e` equal to four
  displaced fluid masses, integrate motion freely, without prescribing
  the body speed. Measure the slip between body and the **whole-box**
  mean fluid velocity (superficial mean in the translating frame).
  Compare directly with periodic mobility at the same force
  [Hasimoto (1959), Eq. 5.25](https://doi.org/10.1017/S0022112059000222),
  `U_per = F/(6πμR) × (1 − ΔM)` using the same `ΔM` as in the
  [fixed-sphere benchmark](sphere-drag-validation.md). Also report the
  isolated-speed estimate `U_measured + F/(6πμR) × ΔM` vs isolated Stokes
  speed; this is reference post-processing, not unbounded simulation.
  At the fine resolution allow 25% raw periodic error and 15% isolated
  error, given the leading sharp-mask error of order `h/R` and its
  amplification by the reduced periodic reference speed. Both errors
  must decrease under refinement. Both grids must meet 2% window drift,
  2% force balance, `0 < Re < 0.1`, downward travel, transverse body speed
  below 10⁻¹⁰ m/s and vertical momentum residual below 10⁻¹² kg·m/s.
  Moving faces can enter or leave the binary mask during a window.
- **Rotation.** Start fluid at rest and spin the centred sphere at
  fixed `Ω` with `ΩR²/ν = 0.02`. Compare the raw mean resisting torque
  with `8πμR³Ω` (isolated creeping-flow reference; e.g.
  [rotating-sphere Stokes torque, Box et al. §2](https://doi.org/10.1017/jfm.2018.354)).
  No rotational periodic correction is applied. These errors include
  confinement, slip, staircase geometry and splitting. Require the error
  to decrease with refinement and be below 25% on the fine grid, a
  sharp-mask engineering tolerance (torque scales as `R³`). Require
  less than 0.5% window drift on both grids, axial opposing torque,
  off-axis torque below 10⁻¹¹ N·m and net force below 10⁻¹⁰ N. This test prescribes
  rotation to measure torque; dynamic spin and reciprocity are exercised
  separately in the Rust integration tests.

## Measured results

The periodic settling reference is 4.120293907e−4 m/s, versus
8.333333333e−4 m/s for isolated Stokes flow. In the rotation table, the
isolated Stokes torque is 1.507964474e−5 N·m.

| Case | N | Measured raw slip (m/s) or torque (N·m) | Raw error vs stated reference | Isolated settling estimate (m/s) and error | Window drift |
|---|---:|---:|---:|---:|---:|
| Settling, periodic | 20 | 5.092083377e−4 | +23.585% | 9.305122804e−4 (+11.661%) | 1.3669% |
| Settling, periodic | 32 | 4.673685459e−4 | +13.431% | 8.886724885e−4 (+6.641%) | 0.2209% |
| Rotation, raw vs isolated | 20 | 1.166472147e−5 | −22.646% | — | 0.0005% |
| Rotation, raw vs isolated | 32 | 1.250088255e−5 | −17.101% | — | 0.0005% |

At N = 32 the measured settling Reynolds number was 0.02804, vertical
travel was 2.204489 mm, body speed was 4.208833985e−4 m/s, mean penalty
force balanced the applied load to 0.164%, and the peak vertical
momentum residual was 4.012e−18 kg·m/s. Both errors decrease in this one
refinement step; two points do not establish an asymptotic rate. The
symmetry and co-motion tests, the free-spin energy/impulse test, and the
strict no-mutation tests exercise properties not inferred from these
steady references.
