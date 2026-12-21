# Bounded path queries on a World

`@this-rs/3d/navigation` answers one question for a trusted host: on a grid
I declare, is there a route an upright capsule of this size can walk, and
what does it cost? It reads the **committed authored rigid bodies** through
`world.raycast`, `world.overlapCapsule` and `world.sweepCapsule`
([volume queries](world-volume-queries.md)). It holds no state, advances no
clock and decides nothing for an agent.

```js
import {planPath, validatePath} from '@this-rs/3d/navigation';

const query = {
  grid: {origin: [0, 0], cell: 1, width: 9, depth: 5},
  agent: {radius: 0.3, halfHeight: 0.4},
  start: [0, 0], startHeight: 0, goal: [8, 0],
  maxStep: 0.3, maxDrop: 0.45, maxSlope: Math.PI / 6,
};
const route = planPath(world, query);
if (route.status === 'found') {
  // ... later, after the world has advanced:
  const check = validatePath(world, query, route.path);
  if (!check.valid) replan(check.failedAt, check.reason);
}
```

## What a cell and an edge mean

- Cell `[i, j]` is the point `x = origin[0] + i·cell`, `z = origin[1] + j·cell`.
  Grids are at most 64 × 64 and moves are 4-connected.
- **Ground.** From a cell at height `h`, the ground of a neighbour is the first
  body surface met by a downward ray between `h + maxStep` and `h − maxDrop`.
  Its normal must be within `maxSlope` of vertical.
- **Standing room.** The capsule, placed on that ground and lifted by
  `radius·(1/cos(maxSlope) − 1) + skin`, must overlap nothing. The lift is what
  keeps allowed sloping ground from counting as a collision; it also makes the
  agent that much taller for headroom.
- **Travel.** The lifted capsule is swept horizontally from one cell to the
  next at the higher of the two heights. This clears a step riser and a ramp
  and still meets walls, posts and low ceilings. A rise above `maxStep` or a
  fall above `maxDrop` is refused even inside the probe margin.
- **One level per cell.** A cell reached at two different heights keeps the
  first; routes that cross over themselves on another storey are not found.

## Results

`planPath` returns `{status, tick, expanded, rays, overlaps, sweeps, cost, path}`.
`found` carries the summed 3D length between ground points and a list of
`{cell, position}` waypoints, where `position` is the ground point under the
feet. `unreachable` means the whole reachable set was exhausted; `budget`
means `maxExpanded` cells were expanded first; `blocked-start` and
`unsupported-start` say why the start is not a standing place. Ties are
broken by cell index, so the same world and query give the same route.

The route is the lowest-cost path **on this discrete graph for this agent**.
It is not the continuous shortest path, and the grid resolution is the host's
choice.

`validatePath(world, query, path)` re-probes every waypoint and edge against
the world as it is now and returns `{valid: true}` or
`{valid: false, failedAt, reason}` with `reason` one of `ground`, `slope`,
`blocked`, `step`, `drop`. A route carries the tick it was planned at; the
host must validate or replan once the world has advanced.

## Measured

`cd web && node --test test/navigation.test.mjs`:

- A 9 × 5 fixture with a 0.2 m dais, a 0.6 m ledge, a void, a kinematic
  bridge, a 0.5 m opening between posts and a 1.2 m beam. Each lane agrees
  with an independent oracle, and each obstacle has a control that removes
  only its cause (ignore the beam, narrow the agent, lengthen the stride).
- 60 seeded 6 × 6 maps with random heights, voids, beams and post pairs:
  status and cost agree with an exhaustive interval-geometry oracle that
  never calls the engine (28 found, 27 unreachable, 5 invalid starts).
- On 13 of those maps a 0.05 m agent gets a different answer; where it finds
  a route, the full-size agent's validation refuses it.
- A 20° ramp is climbed at analytic heights within 0.1 mm; a 40° ramp is
  refused under a 30° limit.
- After the bridge moves away the planned route fails validation at the
  bridge cell with `ground`, a new plan is `unreachable`, and a twin world
  that was never queried has the same checkpoint.

Cost, Node 22 on a 2-core Xeon 2.3 GHz, median of 9, open flat floor:

| Grid and bodies | Probes | Time |
| --- | --- | --- |
| 8 × 8, 64 bodies | 64 rays, 64 overlaps, 112 sweeps | 13 ms |
| 15 × 15, 225 bodies | 225 rays, 225 overlaps, 420 sweeps | 57 ms |

Before the world queries pruned far colliders by bounding sphere, the same
searches took 44 ms and 0.50 s. Each query still visits every authored
collider, so a full search remains cells × colliders in the worst case
(hull or mesh colliders, or everything within reach): plan at a boundary,
not on every tick of a large grid.

## Not covered

No navmesh, no diagonal or any-angle moves, no path smoothing, no links
(jump, ladder, door), no dynamic-obstacle prediction, no steering, no crowd
avoidance and no agent decision. Actor capsules, the implicit floor, terrain
tiles and heightfields are not seen by the underlying queries, so ground must
be an authored body. Web/Node only; no native Rust parity.

The older [grid recipe](../web/examples/nav-grid/README.md) stays as a
consumer example of a sphere on a single-height grid.
