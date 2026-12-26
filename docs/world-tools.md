# Tools outside the engine: a world editor, an inspector, a profile, a studio

Pieces for a host that builds, watches and debugs worlds. The first three need
no viewport; the last one is a page made of them.

- `@this-rs/3d/world-editor` (`web/authoring/world-editor.js`) edits a world
  document by commands: validate, preview, commit, undo.
- `@this-rs/3d/world-inspect` (`web/authoring/world-inspect.js`) reads a
  running world (entities, touching pairs, [what the solver did with each
  contact](world-contacts.md), named probes, resources, cost) and finds the
  first tick at which two traces part.
- `@this-rs/3d/world-profile` (`web/authoring/world-profile.js`) measures the
  rest of a running game: GPU time by pass, physics memory, heap.
- [`@this-rs/3d/modules`](world-modules.md) is the extension port, and
  `@this-rs/3d/module-sandbox` the same port for code that is not trusted.
- [`web/examples/world-studio`](#the-studio) puts them on one page.

```js
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {createWorldInspector, firstDivergence} from '@this-rs/3d/world-inspect';

const editor = createWorldEditor(document);
const batch = [{kind: 'setBody', id: 'ball', body: {mode: 'dynamic', shape, restitution: .8}}];
editor.validate(batch);                    // {ok, findings}: nothing moves
editor.preview(batch);                     // the candidate document and what it changes
editor.commit(editor.revision, batch);     // the whole batch, or none of it

const world = await createWorld(editor.snapshot(), {contacts: true, profile: () => performance.now()});
const inspector = createWorldInspector(world, editor.snapshot(), {engineMillis: 4, budget: {millis: 2}});
inspector.step(commands);                  // world.step, timed
const capture = inspector.capture({entities: true, contacts: true, solver: true});
firstDivergence(traceA, traceB, {ignore: ['cost'], tolerance: 1e-9});   // {tick, index, path, a, b} or null
```

## The editor

- **A batch is a transaction.** Up to 256 commands are applied to a working
  copy; the result is then put to `validateWorldDocument`, the admission
  `createWorld` itself applies. References are judged on the result, so the
  order inside a batch does not matter: a material can be retired before the
  nodes that used it are moved to its replacement, in the same batch.
- **Every part of a document has its command**: 28 kinds, listed by
  `COMMAND_KINDS`.

| What | Commands |
|---|---|
| Nodes | `setTransform`, `setNodeMaterial`, `setNode` (any other field), `addNode`, `removeNode` (a part and what hangs from it), `reparent`, `rename` |
| Entities | `addEntity`, `removeEntity`, `setBody`, `setActor`, `setPath` (`null` removes the component) |
| Joints, lights | `addJoint`, `setJoint`, `removeJoint`, `addLight`, `setLight`, `removeLight` |
| Resources | `setMaterial`, `removeMaterial`, `setTexture`, `removeTexture`, `setEffect`, `removeEffect`, `setSurface`, `removeSurface` |
| World, scene | `setWorld` (seed, gravity, terrain, solver), `setScene` (title, caption, camera, environment, post, effect limits) |

- **`reparent` keeps the node where it is** in the world, or keeps its numbers
  (`keep: 'local'`). When a stretched and turned parent would skew it, no
  position, rotation and scale can say so and the command is refused.
- **`rename` is followed everywhere**: parents, components, joints, effects,
  the nodes of a material, the materials of a texture, the bodies of a
  [surface](world-surfaces.md). The renamed document
  runs the same world, name for name.
- **Joints and lights have no name.** `at` is the place of one in the document
  the batch was written for, whatever the batch does before.
- **An edited body keeps its place** in `simulation.bodies`: the order of
  bodies is part of the world that is built from the document.
- **`validate` and `preview` change nothing** and do not throw for a refused
  batch. A fault of one command is `{command, path: 'commands[i].field', message}`.
- **A refusal by the world names its authors.** The finding is
  `{command, with?, path: 'document', message, place}`: `place` is where the
  admission stopped (`{path: 'simulation.joints[0]'}`, with the `id` of what
  has one), `command` and `with` are a smallest set of commands that this
  refusal needs. With any one of them less, the rest does not meet it. The
  search admits at most 64 candidates; past that `command` is null.
- **`commit(expectedRevision, commands)`** throws for a stale revision and
  for a refused batch (the error carries `findings`); document, revision and
  history are then as they were. One accepted batch is one revision and one
  history entry; a batch that changes nothing is neither. `undo` and `redo`
  move the revision forward; an edit after an undo forgets what was undone.
  The history keeps 1 to 64 documents (default 32).
- **Outside the engine.** No world, physics or renderer is created, and no
  package is imported: the admission lives in `@this-rs/3d/world-document`,
  apart from the physics binding.

## The inspector

`createWorldInspector(world, document, {margin, budget, engineMillis, now})`
reads the world through its read-only calls. It needs `tick` and `pose`; a
read that the world does not offer makes the captures that need it
unavailable, so it also works on a restricted view.

- **`capture({entities, contacts, solver, probes, resources, energy})`** returns
  `{status: 'ok', tick, …, cost: {bytes, millis}}` or
  `{status: 'unavailable', tick, reason}`. It does not throw for anything that
  happens while reading: a missing read, a read that fails, a request out of
  contract and a clock that breaks are all reported with `failed:`; a capture
  larger or slower than its budget with `over budget:`.
- **Entities**: one record per root of the document, with its lifetime, the
  names of its components, whether the world holds it, its pose and, for a
  dynamic body, kinematics and generation.
- **Bounds** (`bounds`): the box, along the axes of the world, around all that each body
  and each actor touches the others with, whatever its shape and however it is turned, by
  one read of the world. Whoever was admitted since is there; whoever has left is not, nor
  is a sensor, which holds nothing off.
- **Joints** (`joints`): for each joint of the document, where it holds (`at`), along
  which `axis`, and how far its other end is from there: `apart` in metres, `lean` in
  radians. The solver lets both be a hair, more under a load: this is how much. A hinge
  adds its angle, its limits and its motor, as `world.jointState` has them; what slides,
  its `travel`. With a body missing, `present` is false.
- **Touching pairs** (`contacts`) come from poses: every two solids no further
  apart than `margin` (0 to 0.1 m, default 2 mm), by `world.touching`, in one
  pass for the whole world and for every shape. `grounded` lists what touches
  the ground, flat or a relief. On a view without that read the inspector asks
  one overlap query per moving body, for spheres, boxes and capsules, and says
  what it could not ask in `skipped`.
- **Solver contacts** (`solver`): `world.contacts()`, for a world created with
  `{contacts: true}`. Points, normals and impulses: [their own
  page](world-contacts.md).
- **Probes** are the world's own queries by name (`raycast`, `overlap`,
  `sweep` and `sweepAll` of [any volume](world-volume-queries.md), and those of
  a sphere, a box and a capsule), at most 64 a capture; a probe that finds
  nothing is `null`.
- **Resources**: counts from the document and the world, and the weight of a
  checkpoint (binary physics state plus the JSON of the rest).
- **`step(commands, options)`** is `world.step` with its wall time noted. The
  receipt is the world's own and so are its errors; a clock that fails costs
  the measurement, never the step.
- **Two budgets.** `budget: {bytes, millis}` applies to one capture, and is
  looked at between two reads: the capture stops at the first that finds it
  spent. `engineMillis` applies to one step, and the ticks beyond it are
  listed. `report()` gives both totals: capture time is never in the engine's,
  nor the reverse.
- **`firstDivergence(a, b, {ignore, tolerance})`** compares two lists of
  records in order (receipts, captures, checkpoints, frames of the native
  runner), down to the first differing leaf, typed arrays element by element.
  It returns the tick, the index, the path and both values, or null.
  `tolerance` lets numbers differ that little, for engines that round
  differently.

### Rigid energy

Request `energy` for translation, rotation and gravitational potential in
joules, summed and per live dynamic body. Each sample also carries
`linearMomentum` (kg·m/s) and `angularMomentum` (kg·m²/s), both as
three-component vectors in world axes. Angular momentum includes the
orbital term about the document origin, even across a physics rebase.
These totals include spawned copies. A fixed support can transfer momentum
to the bodies without appearing in the totals.

For just one dynamic body, `world.rigidBodySpin(id)` returns
`{rotationJ, angularMomentum}` about its centre of mass, or `undefined`
if absent. The calculation uses the backend's principal axes and moments
directly. This avoids inverting a poorly conditioned single-precision
world matrix on slender rotating parts.

```js
import {createWorldInspector, rigidEnergyChange} from '@this-rs/3d/world-inspect';
const inspector = createWorldInspector(world, document);
const before = inspector.capture({energy: true});
const receipt = world.step();
const after = inspector.capture({energy: true});
if (before.status === 'ok' && after.status === 'ok') {
  const balance = rigidEnergyChange(before.energy, receipt, after.energy);
  console.log(balance.changeJ, balance.forceWorkJ, balance.motorWorkJ, balance.residualJ);
}
```

Use adjacent samples from the same world and the receipt between them.
The helper subtracts applied force work (force dotted with centre displacement)
and reported motor work from the change in mechanical energy. The signed
residual can include friction, damping, work by moving surfaces, contact
corrections, other solvers and numerical error. It cannot isolate heat loss.
The comparison rejects changed body populations or generations, skipped
ticks and external torques whose work is unavailable.

## Where the time and the memory go

- **Inside a step.** `createWorld(document, {profile: clock})` makes
  `world.profile()` tell, for the last step, the milliseconds of its six
  parts (commands admitted, actors, solve, births and departures, sensors,
  receipt), which add up to the total, and the backend's own four (broad
  phase, narrow phase, solver, swept bodies). The inspector adds them up in
  `report().engine.parts`. The clock changes nothing of the run.
- **On the GPU.** `createGpuTimer(gl)` runs `time(name, draw)` in a timer
  query and `poll()` reads those that are ready, once a frame, without ever
  waiting. A reading taken while the GPU was interrupted is thrown away, and
  so are the queries of a context that was lost or cleaned by its owner.
  Without the extension it only draws: `status` is `unsupported`.
- **Memory.** `watchWasmMemory()`, called before the first world, follows the
  memory of the physics; it grows and never shrinks. `readHeap()` gives the
  JavaScript heap where the host tells it, `null` where it does not.

## The studio

`web/examples/world-studio` is a page over these tools: a viewport, a clock
and four panels. An object is chosen by pressing it; its fields become
commands; a batch can be written by hand. Every edit builds the new world,
brings it to the tick that was shown, and puts its run against the one before:
the page names the first tick, object and quantity that part. The second panel
lists the contacts of the last step, drawn as arrows in the view; the fourth
shows where a step spends its time.

`studio.mjs` holds all of it without a page: `createStudio(document,
{commands, clock})` gives `commit`, `undo`, `redo`, `seek`, `step`, `inspect`,
`report` and `trace`. Any world document takes the place of the sample: paste it in the
command box, or set `globalThis.worldStudioOpen = {document}` before the page
starts. The edited document can be copied out.

```sh
cd web && python3 -m http.server --bind 127.0.0.1 8080   # then /examples/world-studio/
node scripts/world-studio-browser.mjs blink gecko webkit
```

## Measured

`cd web && node --test test/world-editor.test.mjs test/world-tools.test.mjs
test/world-profile.test.mjs test/world-studio.test.mjs`

- **Every command, and back.** Each of the 26 kinds changes what it names in a
  document that has a bit of everything, and the edited document is a world
  that takes a step; undone, it is the same text to the letter.
- **Reparenting** leaves every node where it is, by Three's own scene graph: on
  400 random trees of seven nodes, turned, scaled and stretched, within 10⁻⁹,
  or refused where Three finds a skew.
- **Refusals.** 25 batches are refused with the expected path and message, 19
  for a fault of a command or of the batch and 6 by the world's admission; after
  each one the document, the revision and the history are as they were. The
  same broken document is refused by `createWorld` with the same words.
- **The commands named are a smallest set**: on more than 300 random batches of
  three to seven commands that the world refuses, every part of the set named is
  tried and none meets the same refusal alone. One bad command is found among
  256; ten that a budget needs together are all named; sixty-one are not told
  apart, and the finding says so.
- **An edit has its physical effect.** Restitution 0.8 written on the ball and
  the pad by the editor: the ball still meets the pad at tick 31 (free fall of
  1.3 m takes 30.9 ticks) and now rises 0.814 m for an analytic e² × drop of
  0.832 m, 2.2 % less. Before the edit it never rises above its rest.
- **Read-only.** 150 ticks unwatched, watched with a full capture every tick,
  and watched with every capture refused: the same receipts and the same
  final checkpoint. Two watched runs give the same captures, cost aside.
- **Bounds and joints** are those that Three finds from the pose of each body, with the
  points of each shape and the ends of each joint: within 3 µm for a ball, a box, a
  capsule, a cylinder, a hull, a compound, a relief and an actor, thrown and turning for
  90 ticks; and within 1 µm for a pendulum, two hinges and a lift in a leaning shaft, over
  240 ticks in which no end is more than 0.13 mm from its place. The lift goes down as
  far as paper says (`cd web && node --test test/world-bounds-joints.test.mjs`).
- **Unavailable captures.** Over the byte budget, over the time budget, a
  world without the read, a read that throws, requests out of contract and a
  broken clock: each is returned as `unavailable` with its reason, and the next
  capture works.
- **First divergent tick.** A push on the puck at tick 0, 36 or 128 is found
  at the next tick, in the receipts and in the captures; two identical runs
  give null. The edit of restitution is invisible to the receipts and found in
  the captures at tick 32, on the ball.
- **The profile** has one clock reading at each boundary, and on a clock that
  counts, the parts are exactly the total. Time is found where the work was
  put: actors, solver, sensors, births.
- **The studio** shows what the document does: after an edit, and at any tick
  sought back or forward, positions and contacts equal those of a world built
  by hand and stepped from the start, bit for bit. An edit of the pad's bounce
  is told at the tick when the drop first presses the pad (38 to 40, for a free
  fall of 39.3), and a change of colour or of title is told to change nothing.

### Outside Node

`node scripts/world-tools-browser.mjs blink gecko webkit`, with the native
runner in `THIS_3D_NATIVE_RUNNER`:

| | Editor | 240 ticks captured against Node's | GPU timer | Heap |
|---|---|---|---|---|
| Chrome 158, 159 | same account | the same, bit for bit | yes | `performance.memory` |
| Firefox 162 | same account | parts at tick 1, by 3·10⁻²¹; within 10⁻⁹ to the end | no | not told |
| WebKitGTK 2.52 | same account | the same, bit for bit | no | not told |

The native runner's frames agree with those of each browser within 20 µm until
the ball of the shared fixture lands, where they part; an edit of 10 cm made
by the editor is found at tick 1 from either side of the language.

`world-studio-browser.mjs` drives the page with the mouse itself in the three
engines: an object is chosen where the document's camera puts it, a drag
chooses nothing, a field gives the same first difference as in Node, a refusal
marks its command, the pad carries 0.33 N under a drop of 0.329 N, and the
arrow is found in the picture. The document copied out is opened again. Every
control has a name, and the page holds in 390 px.

### Cost

`web/support/world-tools-bench.mjs`: boxes at rest on the ground, kept awake.
Median milliseconds on an Intel Xeon at 2.10 GHz, two cores, Node 22.

| | 16 bodies | 64 | 256 |
|---|---|---|---|
| One step | 0.09 | 0.30 | 1.12 |
| One step, contacts kept | 0.11 | 0.42 | 1.39 |
| Capture: entities | 0.15 | 0.90 | 3.12 |
| Capture: touching pairs | 0.17 | 0.69 | 2.66 |
| Capture: solver contacts | 0.55 | 1.30 | 5.21 |
| Capture: resources | 0.12 | 0.23 | 0.85 |
| Batch of 64 commands, accepted | 0.5 | 1.0 | 4.4 |
| The same, refused with its author found | 2.1 | 6.1 | 25.7 |

Touching pairs used to be one overlap query per body, 16 ms at 256 bodies when
a query looked at every solid; 2.2 to 2.5 ms now on the same machine. A query
looks at a few since ([their cost](world-volume-queries.md#cost)), and a view
without the one pass pays about as much. `world-tools-browser.mjs --budget` holds
Node to written thresholds on the CI runner; the browsers' own figures are in
its report, with the processor they were taken on.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 179` (25 defects) and
`--issue 325` (51): each is caught by a named test, six of them by the browser
witnesses.

A defect that did not hold: removing the inspector's filter on sensors changed
nothing, because the world's queries never return a sensor. The filter was
dead code and was removed instead of being called a control.

## Limits

- **The history keeps whole documents**, and the studio rebuilds the world
  from its first tick for every edit: 300 ticks compared each time.
- **`mesh` and `asset` nodes** are edited by their fields; their vertices are
  not ([mesh authoring](mesh-authoring.md) does that).
- **The smallest set of culprits is one of them.** A batch can break the same
  rule in two ways; the finding names one.
- **Budgets are read between two reads**, not during one.
- **A GPU timer exists only in Chromium** among the browsers tried; the time
  told is that of the pass, not of the frame on the screen. The heap is told
  by Chromium alone, rounded by it.
- **`firstDivergence` finds what the records contain.** Receipts do not see
  what no actor feels; captures see poses and kinematics, at the ticks where
  one was taken.
