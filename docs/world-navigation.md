# Bounded path queries on a World

`@this-rs/3d/navigation` answers one question for a trusted host: on a grid
I declare, is there a route an upright capsule of this size can walk, and
what does it cost? It reads the **committed authored rigid bodies** through
`world.raycast`, `world.overlapCapsule` and `world.sweepCapsule`
([volume queries](world-volume-queries.md)). It holds no state, advances no
clock and decides nothing for an agent. Where the ground is made of bodies
with flat tops, the [continuous surface](world-navmesh.md) gives shorter
routes and sees corridors a grid misses; the links and the walker below serve
both.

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

## Links, weighted areas and steering

Three additions stay inside the same contract: bounded, read-only, no
decision.

- **Links** — `links: [{from, to, cost, toHeight, kind?}]`, at most 32, one way. A
  connection the grid rules do not give: a ladder, a jump, a door. The
  arrival cell must be standing room on ground at exactly `toHeight`; the
  crossing itself is the host's word and is not probed. The waypoint reached
  through a link carries its index (`link`), and `validatePath` refuses a
  route whose link the query no longer declares.
- **Weighted areas** — `areas: [{from, to, factor}]`, at most 32 inclusive
  rectangles of cells that cost `factor` (1 to 100) times more to enter; the
  largest covering factor applies. Costs stay non-negative, so the route is
  still the cheapest on the graph.
- **Steering** — `steerAlong(path, position, {target, reach})` is a pure
  function: a unit direction in the ground plane towards the next waypoint,
  slowed over the last stretch, with the distance to the stretch being
  walked (`offPath`) and `done`. Before a link it returns no direction and
  names the link even when its landing is already within horizontal reach.
  After executing a link, the host advances `target` to the next index
  (`path.length` if the link is final). The helper reads no world; the host turns the direction into an
  actor intent and passes `target` back on the next call.

A controller is then a few lines of host code: validate the rest of the
route every few ticks, plan again when validation fails, steer.

## A walker, links included

`followPath(world, route, walker, state)` is one tick of an actor on a route
of either planner: what to intend now (`move`, and `jump` on the one tick it
leaves the ground), and what it is doing. `state` is plain data, passed back
on the next call. It reads the world and changes nothing: the host sends the
intent, so the journal holds the whole run.

- On foot it is `steerAlong`: `walking`, then `arrived`.
- A link declared `kind: 'jump'` is run at full speed from where the actor
  stands and steered in the air: `crossing`. `jumpReach` counts the flight tick
  by tick as the engine integrates it; a landing out of reach is `cannot-jump`,
  before the edge. Back on the ground anywhere else, or a jump the host never
  sent, is `missed`.
- Before a link declared `kind: 'door'` the actor stops and says `waiting`,
  and by what it is `blockedBy`, until its body fits from where it stands to
  the far side. Opening the door is the host's business.
- Any other link is `host`: once performed, go on with
  `{...state, target: state.target + 1}`.

## On something that moves

With `frame: 'ferry'` in the query, the grid is told from that body: cells,
heights and waypoints are in its coordinates and stay true while it moves.
Validation asks the world where the body is now. `steerAlong` takes the pose
of the body as `frame`, `followPath` its identity. The body may move any way
and turn about the vertical; it has to stay upright.

## Exact or approximate

- **Exact**: on the graph the query defines — cells, four neighbours,
  declared links, weighted areas — the returned route has the lowest cost for
  the stated agent. This is checked against an exhaustive oracle.
- **Approximate**: that graph is not the continuous world. A route can be up
  to √2 times longer than the straight line across open ground, corridors
  narrower than a cell are only found if a cell centre falls in them, and an
  obstacle thinner than the gap between two standing capsules is found by the
  sweep between cells, not by a standing check.
- **Geometry used**: an upright capsule (`radius`, `halfHeight`) lifted by
  `radius (1 / cos maxSlope − 1) + skin` above the ground; one downward ray,
  one capsule overlap and one capsule sweep per cell or edge, against the
  authored rigid bodies of the world at the committed tick.
- **Bounds**: 64 × 64 cells, `maxExpanded` cells per search, 32 links, 32
  areas. Replanning is the host's decision and its cost is one search.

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

- 80 seeded 6 × 6 maps with cliffs, four random links (one in four claiming
  a height a hand's breadth off the real ground) and a weighted rectangle:
  status and cost agree with the same oracle extended with links and
  factors (35 found, 43 unreachable). 17 routes use a link, on 6 maps a
  link decides whether a route exists, 20 routes differ from the unweighted
  one.

`cd web && node --test test/navigation-course.test.mjs` — **a controller
walks the course.** One actor (capsule 0.25 m × 0.2 m, 2 m/s) on a 21 × 9
grid of 0.5 m cells, with a void crossed only on a neck of ground, a wall
with a 0.4 m opening (too narrow) and a 1.2 m one, a 15° ramp onto a deck
left by a 0.2 m step down, a 0.15 m dais, and a kinematic block that slides
onto the straight line to the goal between ticks 150 and 210.

| | |
| --- | --- |
| First route | around the void on the neck, through the wide opening, up the ramp, straight to the goal |
| Replanning | route refused (`blocked`) at ticks 198 and 204, the validation period being 6 ticks; last route passes south of the block |
| Arrival | tick 490, feet 14 cm from the goal centre (reach 15 cm) |
| Error | never more than 17.5 cm off the stretch being walked |
| Latency | 470 ticks of walking against 408 for the first route at full speed |
| Probes | 1 932 rays, 1 893 overlaps, 1 971 sweeps for three searches and 80 validations |
| Replay | a cold world fed the journal's commands gives the same receipts, pose and checkpoint |

The same controller with validation switched off walks into the block and
does not arrive.

`cd web && node --test test/navigation-links.test.mjs` — **links performed.**
An actor (3 m/s, jumps at 4 m/s) goes from a bank over a void of 1.4 m to
another bank 0.1 m higher, then through a wall whose opening is shut by a
hinged leaf of 0.96 m. On a route of the grid and on one of the surface it
walks, jumps once, is over the void and never in it, waits at the leaf until a
doorman has pushed it open, goes through and arrives (ticks 292 and 282). The
commands alone replay the run on a cold world to the same checkpoint. Without
the jump it is `missed` on the near bank; without the doorman it waits for
ever. The reach of a jump is the engine's own to 0.1 mm.

`cd web && node --test test/navigation-platform.test.mjs` — **on a ferry.** A
deck of 7 m by 5 m crosses at 1.5 m/s in a swell of 0.3 m, at an angle to the
world, with a cabin across most of it. An actor goes from one side of the
cabin to the other on a route planned under way: every check along the way
finds it valid (64 on the grid, 45 on the surface) while the ferry goes 8.6 m
and 6.0 m, and the actor is at most 8 cm off it. The same route told from the
world is refused 20 ticks later, and walking it does not lead there. A post
the deck runs into is seen (`blocked`).

Nine controlled defects are listed for this lot in
`scripts/controlled-defects.json`: the agent's volume ignored, the crossing
between cells not swept, the slope limit and the step limit ignored, a
link's arrival not checked, area factors ignored, a withdrawn link still
validated, a validation that always passes, and steering that never
advances.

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

No diagonal or any-angle moves and no path smoothing: that is the
[surface](world-navmesh.md). No dynamic-obstacle prediction (a moving body is
seen where it is at the committed tick), no crowd avoidance and no agent
decision. What a jump flies over is the host's word: only its landing and its
reach are looked at. Actor capsules, the implicit floor, terrain
tiles and heightfields are not seen by the underlying queries, so ground must
be an authored body. Web/Node only; no native Rust parity.

The older [grid recipe](../web/examples/nav-grid/README.md) stays as a
consumer example of a sphere on a single-height grid.
