# A continuous walkable surface

`@this-rs/3d/navmesh` answers the question of the [grid](world-navigation.md)
without a grid: over the ground an upright agent of this size can stand on,
which way is the shortest? It builds that ground once from the shapes of the
World document, as convex cells; the route is then exact on it, whatever the
width of a corridor or its angle.

```js
import {buildNavmesh, findPath, validateRoute} from '@this-rs/3d/navmesh';
import {followPath} from '@this-rs/3d/navigation';

const mesh = buildNavmesh(document, {agent: {radius: 0.28, halfHeight: 0.2}, maxStep: 0.2, world});
const route = findPath(mesh, {start: [1, 0, 2], goal: [11, 3.1, 2]});
if (route.status === 'found' && validateRoute(world, mesh, route).valid) {
  // on every tick
  const next = followPath(world, route.path, {actor: 'walker', radius: 0.25, speed: 2}, state);
}
```

## What the surface is

- **Ground.** The flat faces that look up within `maxSlope` of level: tops of
  boxes, cylinders, convex hulls and compounds, less what covers them.
  `ground: [x0, z0, x1, z1]` adds a rectangle at height 0 for a world whose
  floor is not a body.
- **Room.** The agent is an upright **cylinder**: `radius` all the way up,
  `2·(halfHeight + radius)` tall. Its centre stays `radius` away from
  everything that rises between `maxStep` and its head above the ground it
  stands on. What rises no more than `maxStep` is walked over, not around.
- **Passage.** Two pieces of ground that touch are joined where the step
  between them is at most `maxStep`, up or down. Two storeys over one another
  are two grounds.
- **Which bodies.** Fixed ones. A moving one belongs to the surface only when
  `include` names it, where `world` says it is now; sensors never do.

The mesh is plain data: it can be kept, sent, and searched as long as what it
was built from has not moved. `findPath` reads nothing else.

`findPath` returns `found` with `length` (metres in plan), `path` (start,
bends, goal) and `trace` (everything crossed, with the ground there: the same
place twice at the edge of a step), or `unreachable`, `budget`,
`off-mesh-start`, `off-mesh-goal`. An end within `snap` metres of the surface
(the agent's radius by default) is moved onto it. `links` are passages the
surface does not give, one way, each with a cost in metres of walking.

## A route in the world as it is now

`validateRoute(world, mesh, route)` asks the physical world: along the whole
trace, does the ground lie where it did, and does the body, from step height
to its head, meet nothing? It says `ground` or `blocked` and the index in
`trace`. Like a grid path, a route is checked before use once the world has
moved on; `from` skips what has been walked. Links are the host's word and are
not looked at.

## On something that moves

With `frame: 'ferry'`, the surface is that body and what `include` names, told
from the body: `start`, `goal` and the route are in its coordinates, and stay
true while it moves. `validateRoute` puts them back where the body is now, so
something of the world that comes in the way is seen; `followPath` and
`steerAlong` take the same `frame`. The body may move any way and turn about
the vertical; it has to stay upright. The [grid](world-navigation.md) takes
`frame` too.

## Exact or approximate

- **Exact**: straight sides are kept at `radius` to the rounding of a double,
  so a corridor is open when the body fits, to the millimetre. On the surface
  as built, the route is the shortest.
- **From outside**: around a corner the clearance is drawn with one side per
  11°, so a route turns up to 0.5 % of a radius too wide. Round solids are
  outlined by their tangents, 32 of them. On a slope the outline of what the
  body would touch is up to 2 % of a radius too large. Never too small.
- **A cylinder is not a capsule**: beside something round and low, or under a
  rounded head, a capsule fits a few centimetres nearer.
- **Seams**: tops less than a millimetre apart are joined.
- The actor of a World keeps a skin of its own, 1 cm: give the mesh 2 or 3 cm
  more than the actor's radius.

## Measured

`cd web && node --test test/navmesh.test.mjs`, against three judges that know
nothing of the mesh:

- **The exact route of a disc among polygons**
  (`support/disc-route-oracle.mjs`: common tangents and arcs, written without
  these modules). On 250 seeded flat maps with walls of any heading and pits,
  the answer is the same every time — 185 routes, 65 ends where the agent
  cannot stand — and the length is 1.00004 times the exact one, 1.0005 at
  most, never less. On the same maps the grid of 0.5 m gives 1.31 times the
  exact length, 1.7 at most, and misses 3 routes of 59.
- **Corridors.** For a body of 0.5 m, 8 corridors of each width, moved a few
  centimetres from one to the next:

  | Width | exact | surface | grid of 0.5 m |
  | --- | --- | --- | --- |
  | 0.49 m | 0 of 8 | 0 of 8 | 0 of 8 |
  | 0.501 m | 8 | 8 | 0 |
  | 0.52 m | 8 | 8 | 0 |
  | 0.6 m | 8 | 8 | 2 |
  | 0.75 m | 8 | 8 | 4 |
  | 1 m | 8 | 8 | 8 |

- **The physical world.** On 80 seeded maps of several levels — tiles of
  different heights, voids, ramps, beams, posts, balls, logs — all 175 routes
  found pass `validateRoute`: the capsule swept along them meets nothing. Every
  route the grid finds, the surface finds, never longer.
- **An actor.** It walks the longest route of 25 of those maps, 7.5 m on
  average, to the end each time, never more than 14 cm off.

`node --test test/navigation-links.test.mjs` and
`test/navigation-platform.test.mjs`: an actor jumps a void, waits for a door
and goes through it, and walks a route on a ferry under way, on routes of both
planners ([what a walker does](world-navigation.md#a-walker-links-included)).

**Cost** (`node scripts/navigation-cost.mjs --budget`, which CI runs), on a
GitHub-hosted `ubuntu26` runner (AMD EPYC 9V45, 4 cores, Node 24.24), median and
95th centile in milliseconds, maps of the same kind with random ends:

| Map | Bodies | Cells | Build | Route | Check | The same on a grid |
| --- | --- | --- | --- | --- | --- | --- |
| 8 m | 23 | 288 | 12 / 17 | 0.4 / 2.7 | 0.6 / 1.4 | 18 / 33 (0.25 m) |
| 16 m | 95 | 1 268 | 43 / 79 | 1.4 / 38 | 2.2 / 4.7 | 66 / 236 (0.25 m) |
| 24 m | 214 | 2 829 | 84 / 120 | 1.1 / 57 | 9.8 / 23 | 14 / 131 (0.5 m) |

Building visits every pair of near solids and faces once; do it at a boundary,
when something the surface stands on has changed. A search looks along
straight lines from bend to bend and only where a shortest route can turn; an
end that no ground leads to is refused without a search.

## Not covered

Meshes, terrain tiles and heightfields as ground. A moving obstacle is seen
where it is when the route is validated: nothing predicts where it will be,
and several walkers do not avoid one another. No areas with a cost: the route
is the shortest, not the cheapest. Rebuilding is all or nothing, for at most
20 000 cells. Web/Node only; no native Rust parity.
