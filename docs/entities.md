# Entities: components, parts and transactions at a tick

`@this-rs/3d/entities` states what the entities of a world document are,
where each of their parts is at the committed tick, and builds the command
batches that give birth to several of them, or retire them, in one tick. It
reads documents and worlds; it never steps or edits one.

```js
import {describeEntities, resolveNodePoses, spawnEntities, despawnEntities} from '@this-rs/3d/entities';

describeEntities(document);
// [{schema: 'this.entity/1', id: 'south.deck', lifetime: 'host',
//   components: {transform, visual, body}, parts: ['south.mast', 'south.flag']}, …]

world.step([], {spawns: spawnEntities(['north.deck', 'south.deck'], world.tick,
  {'south.deck': {position: [3, 2, 2], rotation: [0, .2955, 0, .9553]}})});
resolveNodePoses(document, world);
// {tick, nodes: [{id, entity, position, rotation, matrix}, …], absent: []}
world.step([], {despawns: despawnEntities(world, ['south.deck'], world.tick)});
```

## Contract

- **Identity and generation.** An entity is a root node of the scene; its ID
  is the node ID. A body born on a host command at tick `t` exists from tick
  `t + 1`, and that tick is its generation. A command that carries a
  generation is refused when the world holds another one.
- **Component schema** (`this.entity/1`). Every entity has `transform`
  (authored position, unit quaternion, per-axis scale) and `visual` (the
  source of what is drawn). It may have `body`, `sensor` or `actor`.
  `lifetime` says who decides when it is in the world: `authored` (from the
  first tick), `host` (born once, on a command) or `streamed` (born and
  retired by the host, any number of times).
- **Parts.** The descendants of a root are parts. They have no body and no
  life of their own: they are present exactly when their entity is.
- **Parent, local, world.** A root the world simulates takes its pose from
  the world at the committed tick; any other root keeps its authored
  transform. A child's world matrix is its parent's matrix times its own
  `T · R · S`. Nodes are resolved roots first, in authored order, each
  followed by its descendants, parents before children. Authored degrees are
  applied about X, then Y, then Z in the node's own frame. `rotation` is the
  composition of the quaternions from the root down, which is exact unless an
  ancestor is scaled non-uniformly; `matrix` is always exact.
- **Transactions.** `spawnEntities` and `despawnEntities` only build the
  lists; the world validates the whole batch of a step before changing
  anything, so several entities are born or retired in the same tick or not
  at all. A retire batch is bound to the generations the world holds when it
  is built.

## Verified

`cd web && node --test test/entities.test.mjs` (5 tests). The scene is a
composition library instantiated twice: a cart whose dynamic deck is born on
a host command, with a mast on the deck and a flag on the mast.

- **Two copies, one modified, one retired.** Both carts are born in one
  batch, the second at a pose the host chooses. One is turned by a torque;
  the other keeps its heading. A ray meets the turned deck 0.1 m above the
  pose the world reports. The other cart is retired by a batch bound to its
  generation; its parts leave with it and a ray at its place meets the floor.
  Receipts list both births and the retirement.
- **Two independent oracles for the parts.** After every step, every node's
  matrix equals the world matrix of a Three scene graph given the same
  document and the same root poses (2 µm), including a statically placed pair
  with three authored angles, a non-uniform scale and a turned child. The
  mast and the flag are also checked against the closed form: parent position
  plus the authored offset rotated by the parent's quaternion.
- **Refusals leave checkpoint and journal identical**: a generation that is
  not the one held (on a despawn, on a force), an identity born twice, twice
  in one batch, 33 births in one tick, a batch whose last command names an
  unknown body, a part given for an entity. A composition that uses itself
  and parts that are each other's parent never reach a world.
- **Replay.** A cold world fed the journal, and a world restored from the
  tick-20 checkpoint, give the same receipts, the same checkpoint and the same
  poses for every part.

Twelve controlled defects are listed for this lot in
`scripts/controlled-defects.json`, among them a stale generation accepted, a
double birth in one batch, a restore that forgets births, parts placed from
the authored transform instead of the world, a matrix product on the wrong
side, a wrong angle order and a retire batch without generation.

## Composition instances at run time

An instance of a [composition](compositions.md) is several entities. Three
functions treat it as one thing, from the document and the records that
`instantiate` returned:

```js
import {describeInstances, spawnInstances, despawnInstances} from '@this-rs/3d/entities';

describeInstances(document, instances, world);
// [{name: 'east', composition: {id: 'crate', revision: 2}, tick: 20, state: 'partial',
//   entities: [{id: 'east.box', kind: 'body', lifetime: 'host', present: false},
//              {id: 'east.pad', kind: 'sensor', lifetime: 'authored', present: true}]}, …]
world.step([], {spawns: spawnInstances(document, instances, ['east', 'west'], world.tick, {west: [0, 0, -2]})});
world.step([], {despawns: despawnInstances(world, document, instances, ['east'], world.tick)});
```

- `spawnInstances` lists every reserved body of the named instances for one
  tick. An offset moves a whole instance from its authored place; the bodies
  keep their arrangement. An instance that reserved nothing is refused: it is
  in the world from the first tick.
- `despawnInstances` lists every dynamic body the world holds for the named
  instances, each bound to its generation.
- The world validates the whole step before changing anything, so the
  instances are born, or retired, together or not at all.

`cd web && node --test test/composition-runtime.test.mjs`, fourth test: two
crates are offered for birth three times with a batch the world refuses late
(a last command naming a body that cannot be born, a wrench out of range, a
stale tick). After each refusal the checkpoint, the journal, the poses a
renderer would draw, the instance states and the state of a running module
are identical. Accepted, both are born in the same tick, the moved one at its
new place with its label 0.5 m above it. A retirement batch built one tick
earlier, and one carrying a wrong generation, are refused whole. The run,
births and retirements included, replays on a cold world.

## The limit actually supported

A scene holds at most 256 nodes and a world at most 256 bodies, so the
largest population of one-node entities next to a floor is **255**; a
thousand is refused at admission, before any world exists. One tick carries
at most 32 births. The test builds 1, 100 and 255 entities and reports, on
the machine that runs it and without any claim: about 0.2, 2.4 and 1.4 ms
per tick, and checkpoints of 10.6 kB, 387 kB and 1.03 MB (binary physics
state plus the JSON around it) — about 4 kB per body. An earlier version of
this page gave figures about ten times larger: they counted the characters of
`JSON.stringify`, which writes each byte of the binary state as an
`"index":value` pair, and were a measure of that encoding, not of the
checkpoint.

## Limits

- Web/Node only; nothing here exists in the native Rust runner.
- A part cannot have a body, a sensor or an actor: bodies and actors are
  roots. A joint between two entities is declared in the document, not by
  this module.
- No new entity can be added to a running world: every identity is reserved
  in the document and only its presence changes.
- Poses are those of the committed tick. Interpolation between ticks is the
  presentation layer's concern.
- The cost figures are observations on an unnamed virtual machine.
