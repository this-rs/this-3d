# Collider queries: families of targets, seams, turned hulls, native parity

The seven collider queries of the world (`raycast`, `overlapSphere`,
`overlapBox`, `overlapCapsule`, `sweepSphere`, `sweepBox`, `sweepCapsule`) read
authored bodies. With `targets` they also read actors and the ground, and say
which is which. This page also measures two cases of
[the volume queries](world-volume-queries.md) that had no witness, a support on
a seam and a turned convex hull, and compares the native runner with the Web
world.

```js
const hit = world.sweepCapsule({center, radius: .3, halfHeight: .5, direction: [1, 0, 0], maxDistance: 2,
  targets: ['bodies', 'actors', 'terrain'], excludeActorIds: ['me']});
if (hit?.kind === 'actor') greet(hit.id);       // 'body' | 'actor' | 'terrain'
```

## Contract

- **`targets`** lists one to three distinct families among `bodies`, `actors`
  and `terrain`. Each hit then carries `kind`: `body`, `actor` or `terrain`.
  Without `targets` a query reads authored bodies only and its result has the
  shape it always had, with no `kind`.
- **One order.** Bodies are read first by ID, then actors by ID, then the
  ground, whatever the order of `targets` and whatever the order in which the
  document lists them. An overlap lists its hits in that order and `maxHits`
  cuts that one list. A ray or a sweep returns the nearest; at equal distance
  the first in that order.
- **What each family is.** A body is an authored simulation body, with its
  `mode` and its `parts` as before; sensors are never read. An actor is its
  capsule, upright, of half height 0.2 m and the actor's radius, at its
  committed pose; its hit is `{kind: 'actor', id}`. The ground is the collider
  the world was created with (the implicit slab, 24 m across, or
  `simulation.terrain`); its hit is `{kind: 'terrain', id: 'ground'}`. It is a
  surface: a volume entirely under it does not touch it.
- **Filters.** `mode` and `excludeBodyIds` narrow the bodies and nothing else.
  `excludeActorIds` narrows the actors and needs `targets`. An unknown ID, a
  repeated one, an actor given as a body or a body given as an actor is
  refused.
- **A tie band for swept boxes and capsules.** A cast between two polytopes is
  iterative: two targets equally near come out a few 1e-8 m apart, either way
  round. Within 1 µm they are a tie and the first in the order answers. The
  native runner applies the same band.
- **No mutation.** As before: a query writes nothing and creates nothing.

## Measured

`cd web && node --test test/world-query-families.test.mjs` (7 tests): two fixed
blocks side by side, a crate, two actors and the ground.

- **Told apart, at the distances their shapes give.** A ray, a sphere and a box
  reach the ground at 3 m, 2.75 m and 2.9 m to 50 µm, with an upward normal. A
  ray reaches the top and the side of an actor's capsule to 10 µm; a sphere
  dropped on it and a capsule pushed against it land inside the 2 mm band of
  curved pairs. One millimetre above the capsule or beside it is clear, one
  millimetre into it is not. Starting inside an actor or the ground returns
  no travel, no normal and the family.
- **Asked for, or not read.** For each of the seven subsets of families and
  each overlap, the hits are exactly the families named, in the one order; the
  order of `targets` changes nothing. With `targets: ['bodies']` each of the
  seven queries returns what it returns without `targets`, plus `kind`.
  Without `targets` no actor and no ground is ever found.
- **Stable.** The same world written in the opposite order gives the same
  answers to all seven queries. `mode`, `excludeBodyIds` and `excludeActorIds`
  each remove what they name and nothing else. `maxHits` of 1, 3, 4 and 5 cut
  the same list at 1, 3, 4 and 5.
- **Support on a seam.** At five places along the seam between the two
  blocks: a ray finds the top at exactly 2 m with an exactly vertical normal;
  a box set down astride finds it within 0.3 µm, the two blocks agreeing to
  less than the tie band, and names the first by ID; a sphere and a capsule,
  which touch the seam at one point on the edge of both blocks, are within
  15 µm and 2 µm, with normals vertical to 0.002, and may name either block.
  A plank dropped astride the seam comes to rest level, 40 µm low and 0.4 mm
  off the seam after three seconds.
- **A turned convex hull.** A cube given as a hull of eight corners, turned
  45°: a ray, a sphere, a box and a capsule meet its faces at the distance of
  the support point to 0.1 mm, and its vertical edge where the support point
  falls beyond the face; the same cube authored as a box agrees to 0.1 mm. On
  an edge the normal of a sphere sweep is 0.6° off the radial direction. A
  ray inside the bounding box but outside the cube goes on to the ground.
- **Inert, and the same after a restore.** Fifty rounds of the seven queries
  leave checkpoint, journal and tick as they were; a restored world gives the
  same answers; a queried world and an unqueried one step to the same
  checkpoint.
- **Refused.** Seven malformed `targets`, actor exclusions without targets,
  unknown, repeated or misplaced IDs and NaN, for each of the seven queries.

### Native runner against the Web world

`crates/native-world` now answers box and capsule overlaps and sweeps
(`overlapBoxes`, `overlapCapsules`, `sweepBoxes`, `sweepCapsules` in a
fixture), next to the rays and sphere queries it had.
`web/examples/native-conformance/volume-queries.json` holds 56 queries whose
answers are written by hand in the test from the dimensions of the shapes.

```sh
cargo test -p this-3d-native-world
cargo build -p this-3d-native-world
THIS_3D_NATIVE_RUNNER="$PWD/target/debug/this-3d-native-world" node --test web/test/native-conformance.test.mjs
```

| | Web world | Native runner |
|---|---|---|
| Overlaps, 28 queries (1 mm either side of a face, a turned face, a compound's parts, a blade, a seam, filters, the hit limit) | all as written | all as written |
| Sweeps on flat contacts, largest error | 152 µm (a capsule after 30 m of travel) | 64 µm (the same) |
| Sweeps on curved contacts, largest error | 170 µm | 170 µm |
| Declared bands | 0.2 mm flat, 2 mm curved | the same |

The two disagree by at most 88 µm on a sweep distance, and on no body, part,
mode or flag, except on a capsule lying across a seam, where each may name
either block. A Web world restored from a checkpoint gives the same answers,
at tick 0 and at the last tick. The comparison is shown to have teeth on both
sides: volumes 1 % larger, a `mode` filter left out and exclusions left out
are each reported as a difference, in the Web world and in the native runner.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 166`: 13 defects in the
world's queries, each caught by a named test: a box and a capsule queried
1 % larger, the mode filter, the exclusions and the sensor rule left out, a
normal left in the turned frame of the volume, the tie band removed, actors
or the ground read without being asked for, actors read in authored order, an
excluded actor read, a family mislabelled, and a field added to the result of
a query without targets.

## Limits

- **Families exist in the Web world only.** The native runner has no actors
  and no terrain; its parity covers authored bodies.
- **Terrain is the ground the world was created with.** Terrain tiles added
  below the world layer are not a target, and the ground has one ID.
- **An actor is one upright capsule.** No per-limb shape, and no `mode`.
- **A curved volume on a seam may name either block**, and a sphere sweep has
  no tie band: two targets within a fraction of a millimetre are ordered by
  the cast.
- **An actor's own height is not constant.** Measured while writing the seam
  test, outside the queries: an actor rises 15 mm above the height it starts
  at, by 0.1 mm a tick while standing or walking, and by 8 mm in one tick when
  it crosses a seam between two blocks (issue #327). A query reads the capsule
  where the world says it is.
- **No convex-hull or mesh query volume**, no rotation during a sweep, no
  all-hits sweep.
- **Not timed.** No throughput claim; every query still visits every collider
  of the families it reads.
