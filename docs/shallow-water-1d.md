# Experimental shallow-water solver

`@this-rs/3d/shallow-water` is a standalone, headless solver for one
unit-width channel with a flat or authored static bed and periodic or reflecting endpoints. It advances the conservative
one-dimensional Saint-Venant equations for cell-average depth `h` (m)
and discharge per unit width `q = h u` (m²/s), with flux
`[q, q²/h + g h²/2]`. Unlike the prescribed-fluid sampler, this
computes an evolving free surface and flow. Neither module couples
the water back to the rigid-body world.

```js
import { createShallowWater1D } from '@this-rs/3d/shallow-water';

const channel = createShallowWater1D({
  cellWidth: 0.1,
  boundary: 'reflecting', // omit for periodic endpoints
  depth: Array.from({length: 80}, (_, i) => i < 40 ? 2 : 1),
});
channel.advance(1 / 60);
const { time, depth, discharge } = channel.state();
```

The host supplies time increments. First-order finite volumes use local
Lax–Friedrichs (Rusanov) face fluxes and substep at global CFL ≤ 0.45
using the local wave speeds `|u| + sqrt(g h)`. Each face shares one
flux between its two neighboring cells, so periodic volume and integrated
discharge are conserved up to floating-point rounding. Reflecting walls
use a mirrored ghost state (same depth, opposite discharge). The wall
flux carries no water but applies a momentum reaction. Closed-channel
volume is conserved, but the water alone need not conserve its integrated
discharge. Do not expect
bitwise equality for different subdivisions of the same interval. Both
arrays returned by `state()` are detached copies.

A call either completes or leaves the previous state and clock intact.
Limits include 3–4096 cells, cell width 0.001–10,000 m, gravity
0.001–100 m/s², depth 10⁻⁶–10⁴ m, speed ≤ 1,000 m/s, and 256
internal steps per call. Split a large duration in the host if it hits
that budget. The solver rejects a state outside those bounds rather
than clipping or inventing water.

## Opt-in wetting of an initially dry bed

Set `allowDry: true` to admit nonnegative depths, including cells with
exactly zero depth and zero discharge. The default retains the strict wet
minimum above. The dry state has zero velocity and flux; shared face fluxes
move mass from wet cells into dry cells. There is no depth floor, artificial
film, clipping, or discharge reset in this mode. For the Rusanov mass update,
the global CFL bound keeps each cell's self coefficient positive, and each
neighbor contribution is nonnegative because the face speed is at least the
neighbor's absolute flow speed. This describes the method in exact arithmetic:
if computed depth or discharge falls outside the admissible range, including
the existing speed limit, the entire call still rolls back.

Example: a closed flat reach starting 5 mm deep on its left half and dry
on its right half:

```js
const damBreak = createShallowWater1D({
  cellWidth: 0.1,
  boundary: 'reflecting',
  allowDry: true,
  depth: Array.from({length: 100}, (_, i) => i < 50 ? 0.005 : 0),
});
for (let i = 0; i < 60; i++) damBreak.advance(0.1);
```

## Static bed elevation

Pass one `bedElevation` sample per cell in metres (finite and in
[−10,000, 10,000]); the channel copies the array. Samples are treated
as piecewise constant. A missing or constant bed runs the unchanged
flat-bed solver. To describe a resting free surface at height `level`,
initialize `depth = bedElevation.map(z => Math.max(0, level - z))`,
zero discharge, and set `allowDry: true` if any cells are dry.

For a variable bed, the [hydrostatic reconstruction of Audusse et al.
(2004)](https://doi.org/10.1137/S1064827503431090) reconstructs each side's
depth against the higher of the two neighboring elevations while
retaining that side's velocity. The Rusanov mass flux remains shared;
the momentum flux gets a pressure correction for each adjacent cell,
representing the reaction of the stationary bed. Total water volume
is still conservative, but integrated discharge need not be, even
with periodic boundaries. Reflecting wall ghosts mirror discharge
and use the boundary cell's own bed elevation.

## Verification and limits

- Uniform moving water is stationary in the grid variables. A wet/wet
  discontinuity evolves in both directions and conserves periodic volume
  and integrated discharge to within 10⁻¹² in the test fixture.
- A smooth nonlinear simple wave is compared with its analytic
  characteristic solution before shock formation. At 0.5 s, the
  mean absolute cell depth error drops from 7.98 mm (32 cells)
  to 1.68 mm (128 cells); discharge error drops from 0.02496 to
  0.00520 m²/s. Those numbers describe this fixture, not a general
  accuracy guarantee.
- Reflecting boundaries preserve a stationary lake, agree with a symmetric
  periodic control, and conserve water while exchanging momentum at the
  walls. At 0.45 s in a 6 m closed reach, mean depth error versus a
  small-amplitude linear standing wave falls from 1.73 µm (24 cells)
  to 0.33 µm (96 cells). This reference is linearized, not an exact
  finite-amplitude flow solution.
- The opt-in dry-bed dam break uses the [SWASHES Ritter benchmark,
  §4.1.2](https://arxiv.org/abs/1110.0288): 10 m reach, 5 mm initial depth,
  dam at 5 m, checked at 6 s before the analytic wave reaches either wall.
  Against exact cell averages, 100 → 800 cells reduced mean depth error
  from 71.7 to 19.6 µm, and mean discharge error from 1.12×10⁻⁵ to
  3.40×10⁻⁶ m²/s. The error in the 0.2 mm depth contour fell from
  0.210 to 0.042 m; volume stayed within 10⁻¹² m³ per metre of width of
  the initial 0.025 m³ per metre of width. A contour is used because the
  first-order flux spreads tiny depths ahead of the analytic tip.
- The model is vertically averaged and deliberately diffusive. A sharp
  advancing front and re-drying are not verified. The variable-bed tests
  preserve wet and partly dry resting lakes for 600 steps with maximum
  depth drift 5.6×10⁻¹⁶ m and maximum spurious discharge 5.4×10⁻¹⁵ m²/s
  in this fixture. A separate exact one-step flux and an overtopping
  case check nonzero flow; the latter conserves volume and wets the
  higher bed, but does not measure accuracy of general transients.
  Moving-water equilibria, steep/thin terrain regimes, and accuracy
  of flow over arbitrary beds are not verified. There is no moving bed,
  viscosity, open boundary, 2D flow,
  turbulent or 3D fluid dynamics, pressure on rigid bodies, or
  engineering certification. Treat it as one numerical baseline, not
  a replacement for the separate buoyancy module or a coupled solver.

## Local external impulse on wet cells

A trusted host can apply a bounded batch of **signed longitudinal
impulses** at the start of an advance:

```js
const channel = createShallowWater1D({cellWidth: 0.5, depth: [1, 1, 1, 1, 1]});
channel.advance(0.125, {
  atTime: channel.state().time,
  density: 1000,
  impulses: [{cell: 2, impulse: 250}],
});
```

For this unit-width (1 m) model, the given impulse is in N·s, density
in kg/m³, and the zero-based cell receives `Δq = impulse / (density * cellWidth * 1 m)`.
It leaves depth unchanged at application; fluxes then redistribute
discharge and depth over the full requested interval. The solver has
no evolving density field. Use the same physical density to interpret
momentum across observations and convert all batches for one medium.

A batch contains 1–256 distinct existing cells, each initially at
least 10⁻⁶ m deep, even in opt-in dry mode. Density must be in
[1, 25,000] kg/m³ and each impulse in ±10⁹ N·s; the normal speed limits
still apply. Incorrect `atTime`, duplicate cells, invalid sources,
and any integration failure leave the channel and clock unchanged.
The solver captures the array length at admission, reads those indexed
entries only, and ignores a custom iterator or subsequently appended
entries. The API is for trusted hosts; property getters are host code,
not sandboxed or subject to a solver execution budget.
A batch already committed at an earlier time cannot be applied again
at that same time. This is a local clock guard, not a persisted
idempotency mechanism.

On a flat periodic bed with constant density, integrating discharge
over the channel and multiplying by density and width yields total
streamwise momentum: it changes only by the sum of input impulses up
to floating-point round-off. Reflecting walls and variable beds can
also exchange momentum with the water, so this closed periodic check
does not apply there. Water volume is unchanged by the input source.
Tests check a hand-computed single-step stencil, signed disturbances
propagating away from two source cells, a no-source control, and
rollback after the CFL budget aborts. This is explicit external
forcing, not a reciprocal link to a rigid body, and does not model
body displacement, waves in more than one dimension, or CFD coupling.
