# Commit a reserved body at a host pose

A trusted simulation host can bring a **reserved** dynamic body into
`@this-rs/3d/world` at a fixed tick boundary, at its authored pose or at a
pose chosen for that birth:

```js
const receipt = world.step(actorIntents, {
  spawns: [
    {body: 'west.crate', atTick: world.tick},
    {body: 'east.crate', atTick: world.tick, position: [6, 2.5, -3], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2]},
  ],
});
```

## Source contract

A reserved body is an authored `mode:'dynamic'` body with `activation:'host'`
and no other option. Its node is an unscaled scene root whose primitive **is**
the collider, with every dimension written out:

| Shape | Node primitive must state |
| --- | --- |
| `{kind:'sphere', radius}` | the same `radius` |
| `{kind:'box', halfExtents}` (0.01–3 m per axis) | `width`, `height`, `depth` equal to twice each half extent |
| `{kind:'capsule', radius, halfHeight}` | the same `radius` and `halfHeight`, local Y axis |

A collider is never inferred from a render mesh, a default dimension, a scale
or a child node. Compound, cylinder and convex shapes, fixed or kinematic
modes, material options, authored velocity and parented nodes are refused when
the world is created. Several reserved bodies may share one definition; each
still has its own stable ID.

Joints may link reserved bodies to one another and to fixed bodies: they are
then born and retired [as one assembly](entities.md#assemblies-bodies-and-their-joints).
A birth may also carry `like`, and give a name of its own to a copy of a
reserved body: see [identities the document does not name](entities.md#identities-the-document-does-not-name).

## Birth

- `atTick` must equal the committed tick. `position` is optional, within
  ±1,000 m per component (the dynamic-body range); `rotation` is an optional
  `[x, y, z, w]` quaternion within 1e-4 of unit norm. Omitted fields use the
  authored node pose. At most 32 births per tick.
- Every actor intent, wrench, removal, resize and birth of the batch is
  validated before any state changes, including the birth pose. An invalid
  last operation leaves poses, events, journal and checkpoint identical.
- Births are inserted in lexical ID order after the solver interval, so a new
  body is visible to poses, queries and sensors at the new tick and first
  takes part in a timed interval on the following step. It may enter a sensor
  on its birth tick.
- The reserved ID is absent from poses, queries and `rigidBodyReference`
  before birth. After birth its generation is the birth tick; a wrench or
  removal carrying another generation is refused. An ID is born once: it is
  not reused after removal or restore.
- No overlap test is made at birth. The host owns placement; use
  [volume queries](world-volume-queries.md) first if clearance matters.

## Thrown, turning, or another solid

Of a dynamic body, a birth may also say how it goes and what it is, for that
life only:

```js
world.step([], {spawns: [{body: 'shard-3', like: 'scrap', atTick: world.tick, position, rotation,
  velocity: [2, 5, 0],                     // m/s, of its centre of mass; at most 400
  spin: [0, 3, 0],                         // rad/s about the axes of the World; at most 1000 each
  solid: {shape: {kind: 'compound', parts}, density: 420, friction: .6, restitution: .1}}]});
```

- `solid` takes any shape that can move: box, sphere, capsule,
  [cylinder](rigid-cylinder.md), or a compound of 1 to 16 of them. What it does not say
  (`density`, `friction`, `restitution`) is that of the model. Queries,
  [zones](world-sensors.md), contacts and the budget of colliders know the solid
  that is there, not that of the document.
- The receipt says all that was asked; a checkpoint keeps it, and so does
  [`world.visible()`](world-session.md). The next life of that name
  is that of the model again.
- A body that does not move by itself has none of the three, and is refused with
  one.

A solid born so goes as if the document had always had it: 0.44 mm away at most
after 150 steps, contacts and all. The [native runner](native-world-conformance.md)
takes the same births and goes the same way to the bit
(`test/world-born-solids.test.mjs`, `test/native-families.test.mjs`).

## Streamed fixed bodies

`activation:'streamed'` reserves a **fixed** solid instead: static collision
that a host lays and takes up while the world runs. Any shape that does not move
will do, a box, a hull, a compound, a [surface](world-surfaces.md); on an
unscaled scene root, with `friction`, `restitution` and `collisionGroups` if you
wish, and in no joint. It differs from a one-shot body in this:

- it is removed with an ordinary host removal (`despawns`), although it is
  fixed;
- once removed it may be born again, any number of times. Its generation is
  the tick of its latest birth, so a removal carrying the generation of an
  earlier life is refused, and `world.removal(id)` is cleared by a rebirth;
- it may be born up to 32,768 m from [the frame of the world](world-origin.md).

**Copies.** With `like`, one body of the document is the model of any number of
pieces, each under a name of its own, which is free again once it has left:

```js
world.step([], {spawns: [{body: 'ground-3-n2', like: 'tile', atTick: world.tick, position: [192, 0, -128],
  surface: {kind: 'heights', cells: [32, 32], size: [64, 64], apron: 1, heights}}]});
```

**Its own ground.** Where the model is a surface, a birth may bring another, for
that life only: [heights or triangles](height-fields.md), typed arrays or plain
numbers. The receipt has them in plain numbers, so that a journal alone lays
them again; a checkpoint has those that are there. What you do to your arrays
afterwards is your own business.

**One laid over another.** A removal and a birth in one step: the new ground is
there before the old has gone, and nobody on it falls. Only a name cannot be
taken up and laid in the same tick; give the new one another.

**How many.** Beside the 256 bodies of a world, 1,024 pieces that stand still at
once, of 4,096 parts and four million triangles brought by births; and no end to
how many come and go: three thousand tiles, ninety-six at a time, leave a state
of the same size. 32 births and 32 removals a tick.

A one-shot `activation:'host'` body is unchanged: it is still born once.
[Cell streams](cell-publication.md) do all of this from files.

`cd web && node --test test/streamed-surfaces.test.mjs`

## Nothing that comes or goes blinds scene queries

Now and then the backend takes its tree of colliders apart to put it in better
order, and gives it back in the second half of a step. A birth or a removal is
followed by steps of no duration, which have no second half: about one time in
eight, after a few removals, there was no tree at all until the next step.
Nothing was found anywhere. For one tick an actor, however far from what came or
went, had no ground: it dropped by 2.7 mm, was reported ungrounded, and a jump
asked for then was `unsupported`.

This was first seen as something that a second step of no duration cured, and
most often it did. The world now looks whether the tree is there, and takes one
more such step when it is not. A walker beside eighty tiles that come and go by
ones and threes, a kilometre away, walks to the bit as if nothing did, for 600
ticks (`test/streamed-surfaces.test.mjs`; also `test/query-refresh.test.mjs`).

## Receipts, replay and checkpoints

`receipt.spawns` holds the accepted commands in lexical body order, including
the detached `position` and `rotation` when given. `receipt.spawned` holds
`{id, tick, position}`. Replay a recorded tick with
`world.step(row.commands, {wrenches: row.wrenches, despawns: row.despawns, spawns: row.spawns})`;
a cold world built from the same document reproduces the same receipts and
checkpoint. A same-build checkpoint keeps the born pose in the physics state
and only `{id, tick}` as birth metadata; forged metadata is refused.

## Measured on this slice

`cd web && node --test test/world-spawn-compositions.test.mjs` instantiates
one definition (reserved body, render-only child, fixed sensor zone) twice,
gives one copy a quarter-turned host pose, pushes one copy and removes the
other, then replays cold and from the birth checkpoint. It also covers 15
rejected commands placed first and last in a mixed batch, stale generations,
15 source mutations, forged checkpoints, and 224 bodies born 32 per tick.

Births, including the step that commits them (Node 22, 2-core Xeon 2.3 GHz,
median of 7, zero gravity, box colliders):

| Reserved bodies | Total | Per birth |
| --- | --- | --- |
| 1 | 0.4 ms | 378 µs |
| 32 | 1.8 ms | 57 µs |
| 224 | 24 ms | 108 µs |

The supported ceiling is the existing budget of 256 bodies at once, so 1,000
simultaneous entities are **not** supported by this path. No memory figure is
claimed.

## Not covered

No prefab or manifest format, no generic component schema, no visual/body/sensor
transaction beyond a body birth, no reuse of an identity the document reserves
for one life, no sensor or kinematic birth, no hull that moves, no
parent/local transform propagation for bodies.
