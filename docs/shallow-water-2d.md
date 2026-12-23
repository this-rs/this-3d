# A 2D shallow-water reference

`@this-rs/3d/shallow-water-2d` evolves a rectangular shallow-water
domain in the horizontal X/Z plane. By default it uses a first-order
conservative rectangular finite volume method, local Rusanov fluxes and an
unsplit summed CFL bound of 0.4: a deliberately dissipative reference.
With `order: 2` it keeps its waves; see [the second order](#the-second-order).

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

No moving topography, external forcing, general open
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

## Static bed elevation

Pass an optional `bedElevation` array of cell-average elevations in metres
(same ordering and length; −10,000 to +10,000 m). Its datum is arbitrary.
Supply water **depth**, not surface elevation; at a lake at rest
`depth[i] = surfaceHeight - bedElevation[i]` must be positive in every
cell. `bedElevation()` returns a detached copy, or zeros if omitted.

Variable bed uses hydrostatic reconstruction against the higher cell bed
at each face. Face mass and transverse momentum flux remain shared by
both neighbours; side-specific pressure corrections enter only normal
momentum. Static bed can exchange horizontal momentum with the water,
so only total water volume, not total horizontal momentum, is conserved
on arbitrary periodic terrain. Reflecting wall pressure is treated
separately. `momentumGiven()` returns what the last advance had from walls and
outlets, from the bed, and from films brought to rest, along X and Z, over the
density of the water: with it, momentum closes to the last digits whatever the
basin, and a [lattice in the water](lattice-world.md#in-water) is accounted
for. A reconstructed face depth can be zero, but **cell** depth (in default strictly wet mode) must
stay above the wet bound; failure rolls back the full requested advance.
Uniform elevation uses the original flat solver path bit-for-bit.

Checkpoint format `this-3d.shallow-water-2d/5` requires the same authored
bed on restore (including absence versus explicit constant), in addition
to the same producer, dry mode, outlet, and prior grid/boundary options. No legacy migration.
The format binds runtime inputs, not authenticity.

The tests cover pointwise lake-at-rest over a genuinely two-axis bed,
both boundaries, moving 1D extrusion in both directions, and a one-step
oblique bed reaction with zero initial velocity. At 128×64 in an 8×6 m
periodic basin, independently calculated horizontal momentum rates per
density are (2.215853, 2.950912) m⁴/s², versus continuum rates (2.218970,
2.958626), with reversed signs when reversing the initial depth anomaly.
Volume is 28.8 m³. These checks do not qualify general transient flow
over terrain, drying, moving beds, body coupling, or native/GPU execution.

## Opt-in dry cells

By default cell depth must stay at least 10⁻⁶ m. Pass `allowDry: true`
to admit depth down to exactly zero on flat or static variable bed.
For depths at or below 10⁻¹⁰ m an authored or restored cell must have
exactly zero discharge in both directions. The solver retains any positive
film depth but treats its velocity as zero and removes the film's computed
discharge after each substep. This can dissipate momentum; **no** depth
floor, mass reset, or water injection is used. Speed above the existing
1,000 m/s bound in any thicker cell causes the whole advance to fail.
A fully dry domain has no flux and advances in one timed substep.

The same unsplit summed CFL remains in force. Each Rusanov face's
outgoing contribution is bounded by the donor depth multiplied by
the maximum directional face speed; hydrostatic reconstruction can
only reduce donor depth. Across all four faces the 0.4 summed CFL
therefore bounds outgoing depth by 0.8 times the original depth in the
finite-volume update (in exact arithmetic). Shared fluxes preserve total
volume at reflecting or periodic boundaries, up to floating-point
roundoff. No guarantee of positivity for arbitrary floating-point
extremes: if a computed depth is negative or outside admitted bounds,
the full request rolls back without clipping or publishing a partial step.

At 0.4 s an axial Ritter dam break from 0.4 m exhibits depth MAE
0.006736 → 0.003044 m and discharge MAE 0.011006 → 0.004380 m²/s
from 40 to 256 cells along the flow (identical after rotating X to Z).
These are errors against exact cell averages; exact checkpoints include
both wet and film/dry state. At 256 cells the 1 cm threshold sits
0.188 m behind the exact threshold, with nonmonotone coarse-grid
location errors. This is **not** a sharp shoreline predictor. The
partially dry sloping lake holds its original dry cells at exactly zero
depth and discharge, and the wet cells remain at rest to roundoff
under both supported boundaries. No arbitrary moving shore over
rugged terrain, redrying, inundation safety, or general CFD accuracy
is established by these fixtures.

### Oblique dry-front reference

A periodic strip initially 8 cm deep is released onto a dry, flat bed
at 45° to the grid. Before the two rarefaction fans meet, their exact
cell averages follow by rotating the 1D Ritter solution and integrating
over each square cell. Unlike an axis-aligned extrusion, both *signed*
discharge components must match the rotated reference. At 0.25 s,
depth MAE is 3.88, 2.70 and 2.10 mm on 24², 48² and 96² grids; each
discharge component drops from 0.001948 to 0.000947 m²/s. The periodic
0.64 m³ inventory is preserved to 10⁻¹² m³ at every sampled step.
This tests diagonal front propagation in a depth-averaged inviscid
model. It does not qualify arbitrary terrain, contact angle, or 3D flow.

## Free outlets on a reflecting basin

With `boundary: 'reflecting', allowDry: true`, optionally set
`outlet: {row: 2, crest: 0.15, coefficient: 0.75}`. This opens one +X
face of physical width `dz`. Alternatively, pass
`outlets: [{side: '-x', index: 2, crest: 0.15, coefficient: 0.75}]`
to select up to 64 distinct faces. The allowed sides are `-x`, `+x`,
`-z`, `+z`; the index is a row on X walls (width `dz`) and a column
on Z walls (width `dx`). `outlet` and `outlets` cannot be combined. The crest is an absolute elevation in
metres on the bed datum; below-bed crests are treated as the local bed.
The coefficient is dimensionless in [0,1], with zero exactly retaining
the reflecting wall.

For local bed elevation b, depth h, and crest z, the available head is
H = max(0, h − max(0, z − b)). The free critical-flow closure takes
critical depth hc = 2H/3 and normal discharge per unit width
q = coefficient × hc × sqrt(g × hc). The outlet uses the local cell
depth as its upstream head approximation; it does not solve a
downstream state or account for approach kinetic head. Other faces
stay reflecting. Outflow advects the donor velocity, with local normal
hydrostatic pressure; a zero-flow face uses the original wall flux.
This is a calibrated depth-averaged boundary closure, not a local
velocity-profile or force prediction at the structure.

The very same mass flux removes cell volume and adds it to
`drainedVolume()` in m³; the full advance publishes both or neither.
`outletLedger()` returns detached cumulative volumes by face, sorted by
the side order above then ascending index. The aggregate is the sum of
these reported volumes. The ledger survives a same-producer checkpoint. At the positive outlet
q ≤ h × sqrt(g × h), so it respects the donor bound used in the existing
CFL argument. The first-step test checks an independent critical-depth
value, that exactly one row's cell loses water, and a reflecting
negative control; the longer test exercises a variable bed, exact
continuation, timestep refinement at fixed grid and rejection rollback.

Two faces may share a corner cell; they keep independent metered volumes
and remove only the sum of their face fluxes from that cell. Tests
compare full depth and both signed discharge fields after reflection
and swapping axes on a nonsquare grid with moving water over non-flat
bed. They check a corner with two unequal widths and coefficients,
checkpoint reorder compatibility, and atomic rollback of both ledgers.

No reverse flow, downstream back-pressure, curved geometry, viscous
3D flow or material coupling is implied.

Measured in Node 24: 0.443655 L out on the independent first step.
After 1 s the sloped-bed case discharged 50.9375 L out of 2.07396 m³;
the maximum closed inventory error (liquid plus discharge) was below
2 × 10⁻¹⁵ m³. At a fixed grid and 0.12 s, errors in outlet volume versus
512 time steps were 20.67, 9.91 and 4.60 mL for 16, 32 and 64 steps.
That last comparison is time refinement of this closure, not an
independent continuum result.

## The second order

`createShallowWater2D({…, order: 2})`, and the same for
[one direction](shallow-water-1d.md): straight lines in each cell (depth,
surface and velocity, limited), the higher of two beds at a face (Audusse et al.
2004), HLL with the speeds of a dry front, Heun's rule. The same volumes to
round-off, the same lake at rest, no negative depth, the same checkpoints and
refusals; about four times the work of the first order.

With it come what the first order does not have:

- `friction`: `{manning}`, `{darcy}` or `{laminar}`, one value or one a cell,
  exact for the depth there is, half a step before the rest and half after;
- `pull`: what draws the water along besides its own pressure, in m/s²; on a
  plane, `g sin θ`;
- `advance(seconds, {exchange: [{cell, volume}]})`, for either order: water that
  comes into cells without speed, or goes with its own;
- `momentumGiven()` also tells what friction, `pull` and the exchange gave.

`cd web && node --test test/shallow-water-second-order.test.mjs` (7 tests):

| Property | Reference | Measured, first order in brackets |
| --- | --- | --- |
| Standing wave, one period | itself | keeps 0.99979, 0.99997, 0.99999 of its amplitude on 50, 100, 200 cells [0.893, 0.947, 0.973] |
| Dam break on dry ground | Ritter | L1 gap 1.4e-2, 7.2e-3, 3.6e-3 [1.1e-1, 6.7e-2, 4.1e-2]; a millimetre of water at 7.93 m for 7.98 on 800 cells [7.5] |
| Bore | Stoker; the energy that the jump alone takes | within 0.13 % |
| Bowl that swings, one direction and two | Thacker | 1.1e-2, 2.9e-3, 1.3e-3 after three swings; 6.3 %, 2.5 %, 0.9 % of a turn in two |
| Lake with islands | rest | 1e-15 |
| Rough slope | normal flow; the growth of roll waves by linear theory at Froude 1.5 and 2.5 | 5e-7; −0.0190 and 0.0303 a second for −0.0186 and 0.0309 |
| Dry front that rubs | the closed first integral of its tip; Dressler's first terms for a dam | L1 1.7e-3 to 1.6e-4, the front in the right cell |
| Axes | the same basin turned | to the bit |

Limits: a jump is still a step of a few cells, with the right speed and the right
loss; it does not overturn. `bedMotion` is for the first order.
