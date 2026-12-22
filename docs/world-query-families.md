# What a query reads: bodies, actors, their limbs, the ground

Every query of the world (`raycast`, [the overlaps and the
sweeps](world-volume-queries.md)) reads authored bodies. With `targets` it also
reads actors, the limbs an actor was given, and the ground, and says which is
which.

```js
const hit = world.raycast({origin, direction, maxDistance: 40, targets: ['bodies', 'limbs', 'terrain'],
  limbPoses: {guard: {head: {position: headNow}, 'left-arm': {position: armNow, rotation: armTurn}}}});
if (hit?.kind === 'limb') wound(hit.id, hit.limb);    // 'body' | 'actor' | 'limb' | 'terrain'
```

## Contract

- **`targets`** lists distinct families among `bodies`, `actors`, `limbs` and
  `terrain`. Each hit then carries `kind`: `body`, `actor`, `limb` or
  `terrain`. Without `targets` a query reads authored bodies only and its
  result has the shape it always had, with no `kind`.
- **One order.** Bodies by ID, actors by ID, the limbs of each actor as its
  document lists them, then the ground, whatever the order of `targets` and
  whatever the order in which the document lists them. An overlap lists its
  hits in that order and `maxHits` cuts that one list. A ray or a sweep returns
  the nearest; of what is met together, the first in that order. For a ray that
  is what lies within a quarter of a micrometre for each metre to the furthest
  number of it: a slab laid flush with the ground answers for the ground, however
  its thickness rounds. A ray that grazes them (over sixty degrees off their
  normal) may still tell two faces of one plane apart.
- **A body** is an authored simulation body, with its `mode` and its parts;
  one whose shape is a [surface](world-surfaces.md) is a body like any other.
  Sensors are never read.
- **An actor** is its capsule, upright, at its committed pose: the `radius`
  (0.35 m) and the `halfHeight` (0.2 m) of its document. Its hit is
  `{kind: 'actor', id}`.
- **A limb** is a shape an actor has for queries and for nothing else: it holds
  nothing, pushes nothing and is stopped by nothing. The document lists up to
  16 an actor, each with an `id`, a convex `shape`, and a `position` and a
  `rotation` in the frame of the capsule, whose origin is its middle and whose
  axes are the world's. Its hit is `{kind: 'limb', id, limb}`.
- **`limbPoses`** says where limbs are at the moment of the query, by actor and
  by limb: an animation is the host's, and the world does not run it. What it
  leaves out stays where the document put it. It needs `limbs` among the
  targets.
- **The ground** is what the world was created with (the implicit slab, 24 m
  across, or `simulation.terrain`); its hit is `{kind: 'terrain', id:
  'ground'}`. It is a sheet: a volume wholly under it does not touch it.
- **Filters.** `mode` and `excludeBodyIds` narrow the bodies and nothing else.
  `excludeActorIds` narrows the actors and their limbs, and needs `targets`.
  `collisionGroups` narrows them all ([layers](world-volume-queries.md)). An
  unknown ID, a repeated one, an actor given as a body or a body given as an
  actor is refused.
- **No mutation.** A query writes nothing and creates nothing.

```js
actors: [{id: 'guard', radius: .3, halfHeight: .3, limbs: [
  {id: 'head', shape: {kind: 'sphere', radius: .14}, position: [0, .72, 0]},
  {id: 'left-arm', shape: {kind: 'capsule', radius: .05, halfHeight: .25}, position: [-.45, .45, 0], rotation},
]}]
```

## Measured

`cd web && node --test test/world-query-families.test.mjs test/world-limbs.test.mjs`

- **Told apart, at the distances their shapes give.** A sphere, a box and a
  capsule reach the ground, an actor's capsule, another beside it and a body
  within 1 µm of the closed form; a ray within 10 µm.
- **Asked for, or not read.** For each subset of families and each overlap, the
  hits are exactly the families named, in the one order; the order of
  `targets` changes nothing. With `targets: ['bodies']` each query returns what
  it returns without `targets`, plus `kind`.
- **Stable.** The same world written in the opposite order gives the same
  answers. `mode`, `excludeBodyIds` and `excludeActorIds` each remove what they
  name and nothing else.
- **On a seam.** At five places along the seam between two blocks a sphere, a
  box and a capsule are set down at the height of the flat top to 1 µm, with a
  normal vertical to 10⁻⁶, and name the first block by ID, also when single
  precision puts its top 12 nm under the other's.
- **A turned convex hull** is met at its faces and its edges within 1 µm of the
  closed form, and where the same cube authored as a box is.
- **Limbs.** The head, the trunk and two arms of a figure are hit by name, at
  the distances of a sphere, a box and a lying capsule to 10⁻⁹ m; between the
  head and an arm there is nothing. A raised arm is found where trigonometry
  puts it, and no more where it was. Of 400 rays aimed at limbs of five shapes,
  each that hits ends on the surface of the limb within 5·10⁻⁸ m, and where the backend finds a body
  of the same shape, to the backend's precision (20 µm; 2 mm on a capsule or a
  cylinder). A limb in the way does not stop a walk.
- **An actor as tall as its document says**, 1.1 m, 1.3 m or 1.9 m: it stands
  20 mm above its support, a query finds its top and its foot there, and a
  beam at 1.45 m stops the tall one only.
- **Inert, and the same after a restore.** Fifty rounds of queries leave
  checkpoint, journal and tick as they were; a restored world answers the same.

The [native runner](native-world-conformance.md#actors-families-and-surfaces)
reads the same families and answers the same.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 166` (13 defects) and
`--issue 328`: filters, exclusions and sensors left out, families read without
being asked for or mislabelled, an order of writing instead of names, a limb
left where it was born or at the origin, each caught by a named test.

## Limits

- **The ground has one ID.** Terrain that needs a name is a
  [surface](world-surfaces.md). Terrain tiles added below the world layer are
  not a target.
- **Limbs are where the host says.** The world neither animates them nor keeps
  their last poses: they are not in a checkpoint, a receipt or a journal.
- **An actor still collides as its capsule**, whatever limbs it has.
- **A query reads an actor where the world says it is**: 20 mm above its
  support, to 0.1 mm ([actor locomotion](actor-locomotion.md)).
