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

The host supplies time increments. With `order: 2` the reach keeps its waves, and
rubs on its bed if told to: [the second order](shallow-water-2d.md#the-second-order).
By default, first-order finite volumes use local
Lax–Friedrichs (Rusanov) face fluxes and substep at global CFL ≤ 0.45
using the local wave speeds `|u| + sqrt(g h)`. Each face shares one
flux between its two neighboring cells, so periodic volume and integrated
discharge are conserved up to floating-point rounding. Reflecting walls
use a mirrored ghost state (same depth, opposite discharge). The wall
flux carries no water but applies a momentum reaction. Closed-channel
volume is conserved, but the water alone need not conserve its integrated
discharge: `momentumGiven()` returns what walls and bed gave it during the
last advance, over its density. Do not expect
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
  of flow over arbitrary beds are not verified. For the limited prescribed
  bottom-motion case, see below. There is no viscosity, open boundary, 2D flow,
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

## Prescribed bottom motion in a closed reach

With `boundary: 'reflecting'` and strictly wet depths, opt in to a
single prescribed bed ramp using `bedMotion: {offsets, duration}`.
`offsets` is the final signed elevation change per cell, relative to
the initial bed (flat if omitted). The ramp starts at t=0 and holds
its final shape after the duration. The duration is 0.001–600 s,
each stroke is within ±1 m, and its magnitude divided by duration
may not exceed 1 m/s. Initial and final elevations must satisfy the
usual bed bounds. Wave forcing from horizontal impulses is not
accepted in this mode.

```js
const n = 256, dx = 64 / n, H = 4 / 9.81;
const offsets = Array.from({length: n}, (_, i) =>
  Math.abs(-32 + (i + 0.5) * dx) < 4 ? 0.01 : 0);
const channel = createShallowWater1D({
  cellWidth: dx, boundary: 'reflecting', depth: Array(n).fill(H),
  bedMotion: {offsets, duration: 4},
});
for (let i = 0; i < 120; i++) channel.advance(1 / 60);
const saved = channel.checkpoint(); // exact clock near t=2 and h/q
const {depth} = channel.state();
const bed = channel.bedElevation();
const eta = depth.map((h, i) => h + bed[i] - H);
```

The solver freezes the prescribed bed at each CFL interval midpoint
for hydrostatic reconstruction. This is a prescribed geometry split;
neither the bed increment nor a horizontal impulse is added to the
conserved fields. In particular, water volume is the integral of
depth `h`; surface elevation is `h + b`, where `b` is bed elevation.
In a closed reach the integral of the free-surface change tracks the
change in geometric excluded volume for this full-width bottom
geometry, not an injection of water. The actuator and walls can
exchange momentum and energy with the water. A rejected advance
commits neither water nor time, so the bed elevation also remains
unchanged.

`checkpoint()` contains the exact time, depth and discharge arrays,
and binds the grid, equation settings, bed schedule and implementation
producer; use only trusted same-build snapshots. Pass the original
settings plus `snapshot` to restore. The snapshot's water state
replaces the input depth/discharge values; the origin of those values
is not part of the compatibility claim. Initial supplied arrays still
need to pass validation. Pin a producer that implements these options;
an older package may silently ignore unknown options. Dynamic callers
should check that the returned solver has both `checkpoint` and
`bedElevation` methods before submitting a ramp or relying on restore.

The independent small-amplitude reference uses a 64 m closed 1 m-wide
reach with `H = 4/g`, an 8 m central plate raising 10 mm over 4 s,
and gauges at x = 10 and 18 m. Linear long-wave speed is 2 m/s.
At positive gauge x, the predicted wave elevation is 0.01/8 times
the length of the overlap of [0,4] with
[t − (x+4)/2, t − (x−4)/2]. The expected 5 mm crests arrive at 7
and 11 s. From 256 to 2048 cells the measured far crest rose from
4.00 to 4.67 mm and its integrated absolute error fell from
0.002070 to 0.000644 m·s. The refined crests arrived at 6.95 and
10.88 s. The integral of discharge past the far gauge was 40.04 L
by 15 s, compared with the estimated 40 L right-going wave volume.
The geometric capacity change was 80 L, independent from preserved
water volume (maximum error 8.6×10⁻¹³ m³ in this fixture). A zero
stroke stays quiescent and a negative stroke reverses the wave and
capacity sign. A spatially uniform bottom lift changes the surface
height without changing the exact resting depth or discharge.

Three local Node 24/Mac ARM64 runs of 900 steps with 2048 cells
(2700 CFL substeps; gauge reads excluded) took about 405–462 ms
with motion, versus 191–294 ms for the flat no-motion solve. The
moving geometry adds one reused n-element bed buffer per advance
(16 KiB at this size) plus hydrostatic reconstruction work at each
face. These observations are not a production or multi-scene budget.

This is a nondispersive depth-averaged check for a small prescribed
stroke. It is not laboratory validation, arbitrary moving immersed
body geometry, dynamic response of the actuator, buoyancy, dry-front
behavior, or CFD.

### Optional hydrostatic load and work

Set `bedMotion.hydrostaticDensity` (1–25,000 kg/m³) to enable
`channel.bedHydrostatics()`. The density is used solely for observables;
it does not change the water trajectory. Without it, that method returns
`undefined`.

- `totalDownwardLoad` is the hydrostatic water load magnitude over
  the whole bed: ∑ρghA in newtons, with projected cell area
  A = cell width × 1 m span. The signed water load in Y-up coordinates
  is **negative** of this magnitude. `actuatedDownwardLoad` counts
  only cells whose authored stroke is nonzero, even before or after
  those cells move. A zero-stroke run still reports the full-bed load.
  Both loads use the committed water depth at the reported `time`.
- `workOnWater` is cumulative signed actuator work, in joules.
  Each accepted CFL interval contributes ∑ρg h_mid A Δb, using
  the mean of the beginning and ending depths for `h_mid` and the
  actual ramp-clipped bed change for `Δb`. Upward work is positive;
  lowering can extract work. On a CFL interval straddling the ramp
  endpoint, the depth quadrature remains the interval midpoint
  approximation and the movement increment stops at the endpoint.
  Force and work are hydrostatic estimates only; no vertical
  acceleration, viscous force, or fully dynamic pressure is inferred.
- `kineticEnergy` and `potentialEnergy` use the depth-averaged
  expressions ∑ρA q²/(2h) and ∑ρgA h(b + h/2).
  `energyResidual` is change in their sum since construction minus
  actuator work. This is a diagnostic discrepancy, not an asserted
  identity or a pure dissipation measurement: it includes the
  flux discretization and approximate work quadrature.

The optional ledger is staged with the water state and carried in a
same-build checkpoint together with the original mechanical energy
datum. The checkpoint must use the same diagnostic density. Failed
integration publishes neither work nor water state.

A uniform rise of initially resting water preserves depth and gives
exactly its hydrostatic load times the elevation change, up to rounding.
In the localized 8 m plate witness (512 cells, 1000 kg/m³), the resting
actuated load is 32 kN; at t=15 s the +10 mm and −10 mm strokes have
respectively supplied +318.69 J and −321.31 J. Water mechanical energy
changes by about +318.47 J and −321.54 J, leaving residuals of −0.23 J
and −0.24 J, while the immobile control has zero work and no drift.
For the rising fixture the residual decreases from −0.46 J to −0.054 J
between 256 and 2048 cells; these are fixture-specific errors, not an
energy conservation or laboratory claim. This diagnostic adds at most
one scalar accumulation per cell during each actively moving CFL
interval; a report itself performs one linear pass.
