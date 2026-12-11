# A strictly wet 2D reference

`@this-rs/3d/shallow-water-2d` evolves a flat rectangular shallow-water
domain in the horizontal X/Z plane. It uses a first-order conservative
rectangular finite volume method, local Rusanov fluxes and an unsplit
summed CFL bound of 0.4. This is a deliberately dissipative reference,
not a high-order accuracy or general CFD claim.

```js
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const basin = createShallowWater2D({
  nx: 32, nz: 16, dx: 0.25, dz: 0.25,
  boundary: 'reflecting', depth: Array(32 * 16).fill(0.6),
});
basin.advance(1 / 60);
const snapshot = basin.checkpoint();
```

Arrays are row-major `x+nx*z` cell averages; length exactly `nx*nz`.
Depth is metres and both components of discharge are m²/s; velocity is
discharge divided by depth. Defaults: zero discharge, gravity 9.81 m/s²,
and periodic boundaries. Reflecting walls reverse the normal velocity and
preserve tangential velocity in ghost states, so normal mass flux at all
four edges is zero. Periodic use wraps both axes. Both support bulk X/Z
advection and both transverse momentum fluxes.

Limits: 3–256 cells per direction, at most 16,384 cells total, spacing
0.001–10,000 m, gravity 0.001–100 m/s², depth 10⁻⁶–10⁴ m and speed at
most 1,000 m/s. Each advance is 10⁻⁹–60 s and capped at 256 substeps;
no state publishes if a bound or the timestep budget fails. State copies
are detached. Checkpoint restore is for trusted inputs with the same
engine producer, grid, gravity and boundary; not a portable bitstream.
For JSON export, explicitly convert the three typed arrays with
`Array.from` (the runtime also accepts those JSON arrays on restore).

`cd web && node --test test/shallow-water-2d.test.mjs` checks both axial
extrusions against the 1D solver in its common single-substep regime
(periodic and reflecting), reflecting corner fluxes and mass balance, and
a two-direction small-amplitude standing wave against the linearized
frequency. The periodic nonlinear oblique transport check measures both
phase and retained amplitude at two grids with exact cell-average initial
and analytical reference states. Neither exact mass conservation nor
small RMS error alone would verify transverse momentum advection.
Validation also covers atomic CFL failure, incompatible producer and exact
same-build continuation.

No dry fronts, variable topography, dimensional source terms, open
boundaries, moving bodies, native solver, GPU solver, or general CFD
validation. These fixtures do not establish period accuracy for large
nonlinear waves or arbitrary convergence/stability outside the tests.

Observed in Node 24: the dimensionless standing-mode projection error
at 0.36 s is 0.04095, 0.02074 and 0.01043 on 24×18, 48×36 and 96×72.
For the oblique case at 2 s, 48×24 and 96×48 retain 0.40754 and 0.63835
of the analytic amplitude, with absolute phase errors 0.000359 and
0.000094 rad. The strength of damping is why this is a low-order reference.
An isolated negative control removing the advective part of the Z-face
X-momentum flux failed the coarse phase gate (absolute error 0.0292 rad).
