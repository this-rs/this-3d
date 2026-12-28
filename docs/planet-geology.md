# Planet geology

`@this-rs/3d/planet-geology` produces an analytic global relief field and independent
local erosion studies. Bake once when choosing a site or changing the parameters.
Keep the returned typed arrays for rendering, placement and inspection. The
module has no frame loop, renderer, clock or shared random state.

```js
import {createPlanetGeology, solvePlanetDrainage} from '@this-rs/3d/planet-geology';

const world = createPlanetGeology({seed: 24});
const summit = world.sample(55.5, 28);
const coast = world.solve({lat: 30, lon: -134, size: 129, spacing: 1000, steps: 6});
const middle = 64 * coast.size + 64;
console.log(summit.elevation, coast.flow[middle], coast.budget);

// Use any square DEM, with zero at the waterline.
const plane = solvePlanetDrainage({
  size: 3, spacing: 10, steps: 1,
  elevation: [8, 8, 2, 8, 8, 3, 8, 8, 8]
});
console.log(plane.budget.exported); // 5 cubic metres
```

## Rain on an existing terrain

Nadir uses the same package's `solveSurfaceRunoff({elevation, size, spacing})`
in its terrain-light worker. The input is a square 3–1024 cell grid of
elevations in metres, relative to sea level. The spacing is 0.01–100,000 m,
and the optional `rainfall` is a storm depth in metres (0–100, default 0.012).
A storm splits over all downhill directions, with infiltration, ponding
and deposition. Water and sediment budgets must close before a site can
publish its moisture map. This leaves the walking and shoreline heights
intact. Use `solvePlanetDrainage` for repeated bed changes.

## Global field

The seed is an unsigned 32-bit integer (default 24). Radius in metres
(100,000 to 100,000,000, default 6,371,000) sets the horizontal scale of the
local chart. Sea level in metres (±100,000, default zero) shifts the elevation
datum. The same angular features persist when radius or sea level changes.

`sample(lat, lon)` takes degrees, latitude in [−90, 90], longitude east positive
and periodic. Noise, plate boundaries, craters and cones use three-dimensional
unit directions. Relative plate rotations are projected onto the boundary
normal. Overlapping plate weights blend contributions at triple junctions.
Convergence lifts continental ranges and deepens ocean trenches. Divergence
raises submarine ridges. This is a procedural snapshot with no plate history.

Elevation and the signed contribution of impact bowls and rims are in metres.
Continentality, convergence, divergence, volcanism and hardness are indices
from zero to one. The local solver reads elevation and hardness.

## Local chart and transport

The chart uses the Lambert azimuthal equal-area projection. The default centre
is (0°, 0°). The width must fit within half the radius so that a constant
neighbour distance remains a local approximation. Row zero is north, column
zero west. Each cell has area `spacing ** 2`. Longitude is in [−180, 180).
Each call owns its arrays. The central cell of an odd grid samples the centre
exactly. For a regional study use one shared window, since independently
eroded tiles have independent catchments and open boundaries.

| Option | Range | Default |
| --- | --- | --- |
| size | integer 3 to 257 | 65 for world.solve, required for a DEM |
| spacing | 0.01 to 100,000 m | 1,000 m |
| steps | integer 0 to 32 | 6 |
| rainfall | 0 to 100 m of runoff per pass | 1 m |

An external DEM contains exactly `size ** 2` finite values within ±1,000,000 m.
Optional hardness has the same length and ranges from zero to one (default 0.5).
Unknown options and out-of-range values are rejected.

Each pass routes rainfall on positive cells to the steepest strictly downhill
neighbour among eight, accounting for diagonal distance and stopping at sea
level. Ties follow clockwise order from east. Closed depressions and level
interior cells retain water and settle all sediment. Sea and perimeter cells
export their loads. A queue visits each cell after its last tributary.
Transport capacity grows with slope and the square root of accumulated runoff,
capped at 8% of the distance-adjusted drop. Hardness limits pickup. Surplus
sediment settles on the bed. These are morphological passes with empirical
rates. No duration in geological years is implied.

- Cumulative depths satisfy `elevation ≈ initial - erosion + deposition`.
  Solid volumes in cubic metres satisfy `budget.eroded ≈ budget.deposited + budget.exported`.
- A final routing pass even at zero steps gives the current `receiver` index
  (−1 at terminals), `flow` (accumulated depth in metres), `slope` (m/m) and
  `moisture` (an index from zero to one based on drainage and slope).
  The final event alone supplies `waterBudget` in cubic metres.
- Both budgets report the signed floating-point residual. The solver rejects
  absolute imbalance above one part in a billion of the input volume with
  a one-cubic-metre scale floor.
- Work scales with `size ** 2 * (steps + 1)` and storage with `size ** 2`.

Run `node web/test/planet-geology.test.mjs` for the seam, field, routing,
conservation and input-bound checks.
