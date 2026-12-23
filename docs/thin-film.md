# Thin film on a tilted rectangle

`@this-rs/3d/thin-film` evolves the thickness of a viscous liquid film on a
tilted rectangular plane, in the lubrication limit. It is a small reference
solver with its own ledger and receipts, not a general free-surface method.
For surface tension, contact angles, holes, islands and the second order, see
[film.md](film.md).

```js
import {createThinFilm2D} from '@this-rs/3d/thin-film';

const film = createThinFilm2D({
  nx: 30, ny: 12, length: 0.3, width: 0.24,   // metres, x downhill
  slope: Math.PI / 6, viscosity: 1e-4,        // radians, m²/s
  thickness: 5e-4,                            // metres, or one value per cell
  inflow: 2e-6,                               // m³/s through the uphill edge
  outlet: {from: 0.08, to: 0.16},             // open stretch of the downhill edge
});
const receipt = film.advance(2);   // {tick, time, substeps, inflow, outflow, volume, entered, left, residual}
const {tick, positions, indices} = film.surface();
```

## Model

Thickness `h(x, y)` is measured normal to the plane; `x` runs along the plane
and is downhill for a positive slope. With `M(h) = g h³ / (3ν)`, the volume
flux per unit width is

    q_x = M(h) (sin θ − cos θ ∂h/∂x)        q_y = −M(h) cos θ ∂h/∂y

and `∂h/∂t + ∇·q = 0`. Walls carry no flux. The uphill edge may receive a
volume rate, spread uniformly. The open stretch of the downhill edge lets the
film run off freely, `q = M(h) sin θ`.

Finite volumes on a uniform grid, explicit in time, first order in space. The
mobility of a face is taken from the cell the liquid leaves, judged on the
whole driving term, so a pool whose surface is level is exactly at rest. One
`advance` is atomic: it is split into substeps under a stability bound and
published only when all of them succeeded.

## Verified

`cd web && node --test test/thin-film.test.mjs` (7 tests, about one second).

| Witness | Independent reference | Result |
| --- | --- | --- |
| Fed film, whole edge open | Nusselt thickness `∛(3νQ / (W g sin θ))` | thickness within 1e-12 everywhere, outflow = inflow within 1e-12 |
| Draining film on a vertical wall | Jeffreys profile `h = √(νx / (g t))` and its volume | L1 error 3.20%, 1.83%, 1.03% on 50, 100, 200 cells; observed order 0.81 then 0.83 |
| Level pool | a wedge with `∂h/∂x = tan θ` | not one bit changes; on the opposite slope it moves |
| Closed rectangle | conservation | residual below 1e-12 of the volume at each of 150 steps; the pool's surface is level within 1% |
| No gravity | — | the field is unchanged bit for bit |
| Reversed slope | mirror symmetry | the mirrored field, cell for cell, exactly |
| Opening over the middle third | discharge balance | outflow = inflow within 1e-8; mean `h³` in the opening equals `3νQ / (g sin θ w)` within 1e-8; the liquid pools more than four times thicker against the closed parts |
| Same discharge, whole edge open | Nusselt | uniform and thinner |
| Edge closed | conservation | nothing leaves; the volume grows by what entered |

The order of the draining film is below one because the exact profile has
an infinite slope at the wall; it rises as the grid resolves it. On a 30°
plane the solution stays within 1.5% of the Jeffreys volume on 200 cells;
that profile ignores the pressure term the model keeps, so this is a sanity
bound, not a convergence result.

**Refusals.** An opening narrower than one cell, or whose ends fall inside
cells, is refused rather than rounded. So are an outlet or an inflow on an
edge that is not downhill or uphill, a step that would need more than 20 000
substeps (the film is left exactly as it was), and a checkpoint taken with
another configuration.

**Replay.** A film rebuilt from a checkpoint gives the same receipts, field
for field, as the one that kept running.

**Exchange.** `advance(seconds, {exchange: [{cell, volume}]})` hands the film
what another participant gives it, or takes what it takes (a negative volume),
cell by cell, before the film moves. A cell cannot give what it does not hold:
such a step is refused, never clipped. The net volume received is in the
receipt (`exchange`), in the ledger and in the checkpoint (`exchanged`), and in
the residual. A film that exchanges nothing is the film it always was; a
checkpoint written before this existed is read as having exchanged nothing.
This is how a [porous coupon](porous-coupon.md) drinks from the film, through
the [coupling port](coupling-port.md): see [tray-recipe.md](tray-recipe.md).

**Surface.** `surface()` returns the simulated field of the current tick at
cell centres, as an inline mesh in the plane's frame (x along the plane, y the
thickness, z across; counter-clockwise from above). Each vertex height is the
cell thickness exactly. Reading it does not change the next receipt, and the
mesh is accepted by the SceneV2 validator on a node rotated like the plane.

Twenty-five injected defects each make a test fail: mobility in `h²`, the
factor 3 missing, mobility taken from the receiving cell, a scheme that is
not well balanced, the pressure term with the wrong sign or dropped across
the plane, sine and cosine exchanged, the whole edge open, an opening one
cell too wide, inflow or outflow missing from the ledger, a stability bound
ten times too loose, a refused step already published, a foreign checkpoint
accepted, a ledger restarting at a restore, a surface one tick late, wound
the other way, rescaled, or disturbing the field, and each refusal removed.
Nineteen defects of this file, the exchange included, are now registered in
`scripts/controlled-defects.json` and replayed by the CI
(`node scripts/check-controlled-defects.mjs --issue 185`).

## Limits

- Lubrication only: slow, thin, and nearly parallel to the plane. No inertia,
  no waves, no hydraulic jump, no surface tension, no contact angle. A dry
  cell simply has no mobility; the advancing front is spread by the scheme
  and is not a contact-line model.
- A pool is accepted by the equations but is outside the thin-film
  assumption once it is not shallow compared with its length; the level
  surface is verified, the time it takes to form is not.
- First order in space and time. Deep or very mobile films need many
  substeps: the explicit bound shrinks as `h³`.
- One plane, one rectangle, uniform grid, constant viscosity, one inflow edge
  and one opening on the opposite edge. No obstacles, no cut cells in the
  film itself, no coupling to a body or to the shallow-water solvers. Porous
  exchange is through `exchange` only: the film does not model the coupon.
- The opening is free run-off under gravity. It is not a weir, an orifice
  under head, or a pipe.
- The surface mesh stops half a cell short of each edge and carries no
  normals. Handing it to the renderers, and the optics of a film that thick,
  are in [film-scene.md](film-scene.md), outside this solver.
- Checkpoints are restored by the same format and configuration only; they
  are not part of the engine's checkpoint migration.
- In Rust too, bit for bit: [native-liquids.md](native-liquids.md). No timing
  claim here.
