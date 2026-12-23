# Volume queries: overlaps and sweeps of any convex shape, a compound or a closed mesh

`world.overlap`, `world.sweep` and `world.sweepAll` ask the committed state of
a world what a volume touches, what it meets first on its way, and everything
it meets. The volume is a shape of the document format. `overlapSphere`,
`overlapBox`, `overlapCapsule` and their three sweeps are the same questions for
one shape, with the results they always had.

```js
const chair = {kind: 'convexHull', points};
world.overlap({shape: chair, center: [0, 1, 0], rotation, targets: ['bodies', 'actors']});
// {tick, hits: [{kind: 'body', id, mode, parts} | {kind: 'actor', id}, …], truncated}
world.sweep({shape: chair, center: [0, 1, 0], direction: [1, 0, 0], maxDistance: 4, turn: [0, Math.PI / 2, 0]});
// the first thing met: {…who, tick, share, distance, center, rotation, initialOverlap, normal, point}, or undefined
world.sweepAll({shape: chair, center: [0, 1, 0], direction: [1, 0, 0], maxDistance: 4, maxHits: 8});
// {tick, hits: [the same, nearest first], truncated}
```

They are for a trusted host: no actor port has them, and an
[extension](world-modules.md) only if the host grants it. The code is
`web/src/world-queries.js`, on `convex-distance.js`, `convex-cast.js` and
`box-tree.js`. [Which targets are read](world-query-families.md) has its own
page.

## Contract

- **The volume.** `sphere`, `box`, `capsule`, `cylinder` (dimensions 0.001 to
  10,000 m); a `convexHull` of 4 to 32 points; a `compound` of 1 to 16 parts;
  or `{kind: 'mesh', vertices, triangles}`, a **closed** surface of 4 to 1,024
  triangles facing outwards, which is a volume as well: it holds what lies
  inside it and touches none of its faces, and a hollow in it stays hollow.
  `center` is within ±10,000 m, `rotation` a unit quaternion to 10⁻⁶.
- **What it is asked against** is the shape that the document names, at the
  pose that the physics holds: a wide fixed box is solid here, though the
  solver has a mesh for it. No bounding box stands for a shape, and nothing is
  padded. Two solids within 10⁻⁹ m touch.
- **Overlaps** list each target once, in the order of the world: bodies by ID,
  actors by ID, their limbs, the ground. A body tells the numbers of its parts
  that are touched. `maxHits` is 1 to 256 (32); `truncated` says that another
  target is touched too.
- **Sweeps.** The volume goes straight by `maxDistance` metres. `distance` is
  how far its centre went, `share` the part of the way, `center` and
  `rotation` where it stands then, `normal` faces the sweep, `point` is on
  what it met (one of them, when two faces meet).
- **`turn`** is a rotation vector: the volume turns about its centre by that
  much over the whole way, at a steady pace, at most one turn. A volume may
  turn without going anywhere: then `direction` and `maxDistance` are left
  out, `distance` is 0 and `share` tells the angle.
- **Starting in something** is a hit at no distance: `initialOverlap: true`,
  no `normal`, no `point`, even when the motion leaves it.
- **Met together.** Targets met within a micrometre of travel of one another
  are met together, and the first in the order of the world answers. So a ball
  set down on the seam of two blocks names the same one every time.
- **`sweepAll`** tells each target once, by its nearest part, nearest first.
- **Layers.** `collisionGroups: [membership, filter]` makes a query read what a
  body on that layer would meet: both ways, as the solver judges two
  colliders. Actors, limbs and the ground are on every layer. Without it a
  query reads everything, whatever its layer.
- **Nothing moves.** Bodies stay at their committed poses during a sweep. A
  query writes nothing: not a pose, a journal, a checkpoint, nor the tree of
  the physics.
- **Refused before anything is read**: an unknown field, a value out of bounds
  or not a number, a shape that is none of these, an open or badly wound mesh,
  a flat hull, a way without length, a turn of nothing.

## What is around, as numbers

`world.around({center, halfExtents, within?, targets?, …})` measures nothing: it
hands over the solids whose bounds meet a box, for whoever will measure them
himself, many times before the next step. A [lattice in a World](lattice-world.md)
asks once a step, and its beads are held a thousand times.

```js
const {tick, solids} = world.around({center: [0, 1, 0], halfExtents: [2, 1, 2], within: 1 / 60, targets: ['bodies', 'actors', 'terrain']});
// {kind, id, part, shape, position, rotation, velocity?, spin?, center?} for a convex part,
// {kind, id, part, triangles} for a surface: nine numbers a triangle, in the order that faces out
```

- One row for each part of a body, in the frame of the world. What can move
  says how it does: `velocity` and `spin` about `center`, its centre of mass.
- `within` (0 to 1 s) adds those that their present speed would bring there in
  that time.
- Of a surface, of the terrain, only the triangles that meet the box are told.
  More than `maxTriangles` (65,536 unless you say, 1,048,576 at most) is
  refused, never cut short.
- `mode`, `excludeBodyIds`, `targets` and the layers read as everywhere else.
  Zones are not solids.
- The shapes and arrays are those the world keeps: read them, do not write to
  them.

160 boxes drawn at random among 43 bodies, two of them surfaces, and an actor: all that
[another query](#contract) finds in them is told, and as many triangles as going
through the whole mesh finds (`test/world-around.test.mjs`).

## Precision

Distances are computed on the shapes in double precision, by an iteration that
ends on the exact pair of features for everything but a cylinder
([how, and its proof](world-contacts.md#pairs)). A sweep goes on by what the
gap allows until none is left: it is never too far, and it ends on the touch.
What remains is single precision in the poses of the physics: a fraction of a
micrometre a few metres from the origin.

| Question | Largest error |
|---|---|
| 259 sweeps of every shape into every shape, at random turns: the gap left where the sweep ends | 0.4 µm |
| The same, all along the way: is anything touched before the end that is told? | never |
| Spheres and capsules against spheres and capsules, grazes included, against the root of a square | 1.4·10⁻⁹ m |
| A capsule into a ball at 41 offsets; into a flat face; the normal of either | 4·10⁻¹⁰ m; 10⁻¹⁵ m; 10⁻⁹ |
| A blade that turns until it stops against a post, against trigonometry | 10⁻⁷ rad |
| Overlaps of 200 boxes and capsules with 60 spheres, against a closed form | none wrong outside a band of 1 µm |

The backend's own sweeps, which answered before, went up to 1.3 mm too far on
curved pairs and 0.2 mm on flat ones. Rays are still cast by the backend.

A graze is the exception to every such number: where the volume closes in by a
millimetre a metre, a gap of a nanometre is a micrometre of travel.

## Cost

Two trees of bounding boxes, one of what can move and one of what cannot, tell
which solids are worth looking at. The first query after a step reads again
where everything that moves is.

`node scripts/query-cost.mjs`: solids at one density, half of them fixed;
median microseconds a query, on two virtual cores of an Intel Xeon at 2.1 GHz,
Node 22. In parentheses, the same on `main` before the trees (`121e1f8`).

| Solids | ray of 3 m | overlap, a box | sweep of 3 m, a capsule | the same, a hull | turning as it goes | every hit, a ball | first query after a step |
|---|---|---|---|---|---|---|---|
| 16 | 10 (21) | 28 (16) | 27 (21) | 55 | 118 | 18 | 27 (21) |
| 64 | 7 (18) | 11 (29) | 18 (46) | 44 | 118 | 23 | 72 (67) |
| 256 | 6 (52) | 14 (61) | 17 (68) | 43 | 150 | 23 | 195 (165) |
| 1,024 | 9 (154) | 18 (210) | 21 (154) | 31 | 116 | 59 | 465 (574) |

Among 64 times more solids a query costs about the same, where it used to cost
seven to thirteen times more. A small overlap among sixteen solids is dearer
than it was: distances are computed here, in JavaScript, and not by the
backend. CI holds the figures to a budget written before it first ran, and the
last line to six times the first.

## Limits

- **Not a prediction.** A sweep meets the world as it stands, not as it will be.
- **Rays stay the backend's**, in single precision, and look for a capsule or a
  cylinder step by step: to a millimetre or two on those, 10 µm on others.
  Limbs are the exception, and exact.
- **A cylinder** is curved all the way: its distances are good to 0.2 µm, not
  10⁻⁹ m, and a turning one that grazes to some 10 µm.
- **One volume a call.** No batch, no worker, no shape cast of a whole
  articulated body.
- **The mesh of a query is read again at every call**: up to 1,024 triangles.

## Reproduce

```sh
cd web && npm ci --ignore-scripts
node --test test/world-exact-queries.test.mjs test/box-tree.test.mjs test/world-volume-queries.test.mjs
node scripts/query-cost.mjs --budget
```

`node scripts/check-controlled-defects.mjs --issue 328`: each point above has a
defect that breaks it and a named test that notices.
