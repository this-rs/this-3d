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
modes, material options, authored velocity, parented nodes and joint endpoints
are refused when the world is created. Several reserved bodies may share one
definition; each still has its own stable ID.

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

The supported ceiling is the existing document budget of 256 bodies, so
1,000 entities are **not** supported by this path. No memory figure is
claimed.

## Not covered

No prefab or manifest format, no generic component schema, no visual/body/sensor
transaction beyond a body birth, no runtime creation of an ID absent from the
document, no reuse of an identity, no sensor, joint, compound or kinematic
birth, no parent/local transform propagation for bodies, and no native Rust
runner command.
