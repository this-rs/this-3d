# Entities: components, parts and transactions at a tick

`@this-rs/3d/entities` states what the entities of a world document are,
where each of their parts is at the committed tick, and builds the command
batches that give birth to several of them, or retire them, in one tick. It
reads documents and worlds; it never steps or edits one.

Three more things a host can do at run time are below: give birth to an
[articulated assembly](#assemblies-bodies-and-their-joints) with its joints,
admit [an identity the document never named](#identities-the-document-does-not-name),
and give birth to a [composition instance](#composition-instances-at-run-time).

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

## Assemblies: bodies and their joints

Reserved bodies that joints link together, directly or through one another, are
one **assembly**. The joints are written in the document like any other; they
exist exactly while the bodies do.

```js
import {describeAssemblies, spawnAssembly, despawnAssembly} from '@this-rs/3d/entities';

describeAssemblies(document);
// [{bodies: ['cab', 'trailer'], joints: [1], anchors: []}, {bodies: ['lamp'], joints: [0], anchors: ['gantry']}]
world.step([], {spawns: spawnAssembly(document, 'cab', world.tick, {position: [0, .25, 5], rotation: [0, .38, 0, .92]})});
world.step([], {despawns: despawnAssembly(world, document, 'cab', world.tick)});
```

- **Whole or not at all.** A batch that names one body of an assembly and not
  the others is refused, for a birth as for a retirement. When the world has
  removed one of them on its own (it fell out), the rest is retired without it.
- **Assembled.** `spawnAssembly` moves and turns the named body and carries the
  others along. A host that writes the poses itself has to make the joints
  meet: anchors within 1 mm, hinge axes within 10⁻⁴, a slider in the frame of
  its guide. Otherwise the batch is refused before the tick runs.
- **What it may hang on.** The other end of a joint is a reserved body too, or
  a fixed body of the document. A moving one is refused at admission: where it
  will be at the end of the tick is not known when the batch is checked.
- An assembly has at most 32 bodies, the births of one tick.
- A [composition](compositions.md) may hold the joints: `spawnInstances` and
  `despawnInstances` name every body of the instance, hence whole assemblies.

`cd web && node --test test/entity-assemblies.test.mjs` (8 tests). A lamp
hinged on a gantry, and a cab with its trailer on a ball joint:

- born a quarter radian away from the vertical, the lamp stays within
  0.002 rad of the pendulum integrated separately, for 4 s; the trailer follows
  the cab. In the same document without joints the lamp falls and the trailer
  stays behind;
- a born assembly moves **bit for bit** like the same one written in the
  document, over 240 ticks;
- twelve batches, wrong at their first or at their last command, leave the
  checkpoint and the journal identical;
- the run replays on a cold world and from checkpoints taken before the birth,
  during the life and after the retirement;
- a checkpoint with half an assembly, two birth ticks or a joint missing is
  refused.

## Identities the document does not name

A birth may give a name of its own to a copy of a reserved body:

```js
world.step([], {spawns: [{body: 'parcel-17', like: 'crate', atTick: world.tick, position: [0, 1.5, 0]}]});
world.admitted();                       // [{id: 'parcel-17', like: 'crate', generation: 8}]
world.rigidBodyReference('parcel-17');  // {body: 'parcel-17', generation: 8}
```

`crate` is written once, with `activation: 'host'`; it may itself be born or
not. The copy has its shape, mass, options and parts. From its first tick it is
a body like any other: queries, sensors, actors, forces and removals know it.

- **Name.** A valid node ID that no node of the document bears and that the
  world does not hold at that tick.
- **Generation.** The tick of its birth, as for a reserved body. Once it has
  left, its name is free: another life has another generation, and a command
  bound to the former one is refused.
- **Memory.** The world forgets an identity when it leaves. Its removal is in
  the receipt of that tick; `world.removal(id)` does not answer for it. So the
  state does not grow with the number of identities seen.
- **Limits.** 256 bodies in the world at once and 32 births a tick, as before.
  A body held by a joint is not a model, nor is a fixed one that is not streamed.
  Copies of a [streamed body](world-host-spawn.md#streamed-fixed-bodies) stand
  still and are counted apart, 1,024 at once.
- **Drawing.** `resolveNodePoses(document, world)` lists each identity with the
  parts of its model, named `parcel-17/label`. The renderer builds only what the
  document describes: the host draws copies, for instance
  `objects.get('crate').clone()` in Three.

`cd web && node --test test/entity-admission.test.mjs` (5 tests): an admitted
body moves bit for bit like the reserved one it copies, for 300 ticks;
29 refusals leave checkpoint and journal identical; **2,000 identities**, about
a hundred at a time, pass through a world whose checkpoint weighs the same at
tick 100 and at tick 240, and the run replays cold and from its middle; ten
forged checkpoints are refused.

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

### What these 4 kB are

`cd web && node --test test/checkpoint-anatomy.test.mjs` weighs six crowds that
hold bodies and contacts in different proportions, counts what they hold with a
bare Rapier, and solves for the price of each thing:

| Thing | Bytes | In the crowd above, per body |
| --- | --- | --- |
| a body: pose, velocities, mass, collider, broad phase | 761 | 1 → 761 |
| a contact with a mesh (the ground, or a slab over 24 m wide) | 557 | 1.8 → 1,009 |
| each face of the mesh in that contact | 42 | 3.9 → 164 |
| each contact point kept there | 242 | 8 → 1,934 |
| a contact between two solids | 325 | 0 |
| each contact point kept there | 133 | 0 |
| JSON: the document's own text for that body | 220 | 220 |
| JSON: its name, handle and birth | 58 to 106 | 58 |

The law predicts six other crowds, packed or not, within 5 %. **Half of the
weight is contact points**: the solver starts each tick from the forces of the
last one, and a restore that forgot them would not continue bit for bit. The
crowd above also pays twice for its ground: the slab of the document is flush
with the ground of the world, so everything stands on both. The same crowd with
the slab two metres lower takes 2.4 kB a body instead of 3.8.

### Cost of a capture and of a restore

`cd web && node scripts/checkpoint-cost.mjs --budget` takes and restores the
checkpoint of the crowd above 45 times and prints the machine with the figures.
CI runs it on each change against thresholds written before its first run, and
fails beyond them. Restoring means `createWorld(document, {snapshot})`:
admission of the document, then of the state.

Profile **GitHub-hosted ubuntu26, Intel Xeon Platinum 8370C at 2.80 GHz, 4
cores, 15.6 GB, Node 24.24**, milliseconds, median and 95th percentile of 40
runs after 5 left out ([job](https://github.com/this-rs/this-3d/actions/runs/51037809793/job/157578005712)):

| Bodies | Checkpoint | Capture | Restore | First tick after |
| --- | --- | --- | --- | --- |
| 2 | 10.7 kB | 0.06 (0.11) | 0.40 (0.70) | 0.09 (0.15) |
| 101 | 387 kB | 0.32 (0.67) | 1.5 (6.7) | 0.16 (0.38) |
| 256 | 1.03 MB | 0.76 (1.05) | 3.2 (5.4) | 0.21 (0.34) |

So a full world at rest is restored within a fifth of a tick at 60 Hz. The
runner is not always the same: on a Xeon 6975P-C the median restores were 0.32,
1.2 and 2.1 ms.

## Limits

- Web/Node only; nothing here exists in the native Rust runner.
- A part cannot have a body, a sensor or an actor: bodies and actors are
  roots. A joint is declared in the document, not by this module, and an
  identity the document does not name cannot have one.
- No new kind of entity can be added to a running world: every admitted
  identity copies a body the document reserves.
- Poses are those of the committed tick. Interpolation between ticks is the
  presentation layer's concern.
- The cost figures are observations on an unnamed virtual machine, except those
  of [checkpoint capture and restore](#cost-of-a-capture-and-of-a-restore).
