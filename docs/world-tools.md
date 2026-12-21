# Tools outside the engine: a world editor, an inspector, the first divergent tick

Three pieces for a host that builds, watches and debugs worlds. None of them
is a viewport, and none needs one.

- `@this-rs/3d/world-editor` (`web/authoring/world-editor.js`) edits a world
  document by commands: validate, preview, commit, undo.
- `@this-rs/3d/world-inspect` (`web/authoring/world-inspect.js`) reads a
  running world (entities, touching pairs, named probes, resources, cost) and
  finds the first tick at which two traces part.
- [`@this-rs/3d/modules`](world-modules.md) is the extension port; this page
  measures it together with the other two.

```js
import {createWorldEditor} from '@this-rs/3d/world-editor';
import {createWorldInspector, firstDivergence} from '@this-rs/3d/world-inspect';

const editor = createWorldEditor(document);
const batch = [{kind: 'setBody', id: 'ball', body: {mode: 'dynamic', shape, restitution: .8}}];
editor.validate(batch);                    // {ok, findings}: nothing moves
editor.preview(batch);                     // the candidate document and what it changes
editor.commit(editor.revision, batch);     // the whole batch, or none of it

const world = await createWorld(editor.snapshot());
const inspector = createWorldInspector(world, editor.snapshot(), {engineMillis: 4, budget: {millis: 2}});
inspector.step(commands);                  // world.step, timed
const capture = inspector.capture({entities: true, contacts: true});
firstDivergence(traceA, traceB, {ignore: ['cost']});   // {tick, index, path, a, b} or null
```

## The editor

- **A batch is a transaction.** Up to 256 commands are applied to a working
  copy; the result is then put to `validateWorldDocument`, the admission
  `createWorld` itself applies. References are judged on the result, so the
  order inside a batch does not matter: a material can be retired before the
  nodes that used it are moved to its replacement, in the same batch.
- **Commands.** `setTransform` (any node; `null` removes a field, and setting
  one form of orientation drops the other), `setNodeMaterial`, `setBody` and
  `setActor` (the components of an entity, without their `id`; `null` removes
  one), `addEntity` (a root node with its optional body and actor),
  `removeEntity` (a root, every part below it, its body and its actor),
  `setMaterial` / `removeMaterial`, `setTexture` / `removeTexture` (a resource
  of the same `id` is replaced in place).
- **An edited body keeps its place** in `simulation.bodies`: the order of
  bodies is part of the world that is built from the document.
- **`validate` and `preview` change nothing** and do not throw for a refused
  batch. A finding is `{command, path, message}`: `commands[i].field` for a
  fault of one command, `document` with the world's own message for a
  candidate its admission refuses.
- **`commit(expectedRevision, commands)`** throws for a stale revision and
  for a refused batch (the error carries `findings`); document, revision and
  history are then as they were. One accepted batch is one revision and one
  history entry; a batch that changes nothing is neither. `undo` and `redo`
  move the revision forward; an edit after an undo forgets what was undone.
  The history keeps 1 to 64 documents (default 32).
- **Outside the engine.** No world, physics or renderer is created. The editor
  reaches the world's admission, which sits in the same file as the physics
  binding: that package is imported, never started.

## The inspector

`createWorldInspector(world, document, {margin, budget, engineMillis, now})`
reads the world through its read-only calls. It needs `tick` and `pose`; a
read that the world does not offer makes the captures that need it
unavailable, so it also works on a restricted view.

- **`capture({entities, contacts, probes, resources})`** returns
  `{status: 'ok', tick, …, cost: {bytes, millis}}` or
  `{status: 'unavailable', tick, reason}`. It does not throw for anything that
  happens while reading: a missing read, a read that fails, a request out of
  contract and a clock that breaks are all reported with `failed:`; a capture
  larger or slower than its budget with `over budget:`.
- **Entities**: one record per root of the document, with its lifetime, the
  names of its components, whether the world holds it, its pose and, for a
  dynamic body, kinematics and generation.
- **Touching pairs** are derived from poses, not from the solver. Each moving
  body's declared shape (sphere, box or capsule), grown by `margin` (0 to
  0.1 m, default 2 mm), is put to the world's overlap query at its committed
  pose. `pairs` lists `[a, b]` once, in order; `grounded` lists the bodies
  whose lowest point is within the margin of the implicit ground at y = 0
  (null when the world has a terrain); `skipped` lists moving bodies of
  another shape. There is no contact point, normal or impulse.
- **Probes** are the world's own queries by name (`raycast`, three overlaps,
  three sweeps), at most 64 a capture; a probe that finds nothing is `null`.
- **Resources**: counts from the document and the world, and the weight of a
  checkpoint (binary physics state plus the JSON of the rest).
- **`step(commands, options)`** is `world.step` with its wall time noted. The
  receipt is the world's own and so are its errors; a clock that fails costs
  the measurement, never the step.
- **Two budgets.** `budget: {bytes, millis}` applies to one capture;
  `engineMillis` to one step, and the ticks beyond it are listed.
  `report()` gives both totals: capture time is never in the engine's, nor the
  reverse. The clock is the host's (`now`, in milliseconds).
- **`firstDivergence(a, b, {ignore})`** compares two lists of records in order
  (receipts, captures, checkpoints), down to the first differing leaf, typed
  arrays element by element. It returns the tick, the index, the path and both
  values, or null. `ignore` names top-level fields to leave out: a capture's
  `cost` is wall time and differs between two honest runs.

## Measured

`cd web && node --test test/world-tools.test.mjs` (13 tests, about 3 s), on a
yard of eight entities: a stack on a fixed base, a ball above a pad, a puck on
the ground, a sensor, an actor.

- **Validate, preview, commit.** After `validate` and `preview` the document,
  the revision and the history are unchanged and the candidate is the
  caller's copy. A stale revision is refused. Undo and redo return the two
  documents exactly. With a history of two, the third undo is refused.
- **Refusals.** 25 batches are refused with the expected path and message,
  19 for a fault of a command or of the batch and 6 by the world's admission; after each one
  the document, the revision and the history are as they were, including when
  a valid command comes before the fault. The same broken document is refused
  by `createWorld` with the same words.
- **One transaction.** A texture, a material that uses it, two nodes moved to
  it and the old material retired are accepted in either order; removing the
  texture alone afterwards is refused. An entity is added with its body,
  another removed with its part and its body. Every revision, walked back to
  the first, is a document the world creates and steps.
- **An edit has its physical effect.** Restitution 0.8 written on the ball and
  the pad by the editor: the ball still meets the pad at tick 31 (free fall of
  1.3 m takes 30.9 ticks) and now rises 0.814 m for an analytic e² × drop of
  0.832 m, 2.2 % less. Before the edit it never rises above its rest.
- **Outside the engine.** Followed statically, the inspector's imports name no
  package at all and the editor's name the physics binding only; neither names
  a renderer. In a separate process where every way of starting WebAssembly is
  counted, editing, validating, undoing and comparing traces start none;
  creating a world from the edited document does.
- **Captures.** At tick 0 the pairs are base–crate and crate–lid, not the
  sensor that overlaps the stack and not the ball in the air; the puck is
  grounded. The ball is listed against the pad from tick 31 on, every tick.
  Probes return what the world's own call returns. The checkpoint weight
  equals `support/checkpoint-size.mjs`.
- **The margin decides.** With no gravity, two boxes 1.5 mm apart are a pair
  at a margin of 2 mm and none at 1 mm; a sphere and a capsule 1.5 mm above
  the ground are grounded at 2 mm and not at 1 mm; a box turned 45° is
  grounded when its lowest edge is, not when its centre would be.
- **Read-only.** 150 ticks unwatched, watched with a full capture every tick,
  and watched with every capture refused: the same receipts and the same
  final checkpoint; a world resumed from a checkpoint taken while watched
  ends on the same checkpoint. Two watched runs give the same captures, cost
  aside.
- **Unavailable captures.** Over the byte budget, over the time budget, a
  world without the read, a read that throws, five requests out of contract
  and a broken clock: each is returned as `unavailable` with its reason, and
  the next capture works. With the clock broken the step is still taken and
  returned, and counted as not timed. An error of the step itself is thrown.
- **Two budgets.** On a test clock that charges 4 ms a step and 0.5 ms a
  read: 20 steps total 80 ms, all 20 over an engine budget of 3 ms, and the
  20 captures total 280 ms (28 reads each) with none of it in the engine's
  total. With the budgets exchanged the captures are refused and no step is
  over.
- **First divergent tick.** A push on the puck at tick 0, 36 or 128 is found
  at the next tick, in the receipts (path `wrenches`) and in the captures
  (path `entities[5].pose.position[0]`); two identical runs give null. The
  edit of restitution is invisible to the receipts and found in the captures
  at tick 32, on the ball: at tick 31 the ball is first listed against the
  pad, already 2 cm into it, and restitution acts in the following step.
- **Modules and captures together.** 120 ticks with an authorised module
  driving the actor: a replacement whose migration throws (rolled back), a
  second module over its command budget (fault, then suspended) and a capture
  refused every tick each leave the journal and the final checkpoint equal to
  the plain run. The control, the same second module inside its budget,
  parts from it at the tick after it starts.

`node scripts/check-consumers.mjs` runs `tools-consumer` from a fresh install
under strict TypeScript: it edits a document, builds the world, inspects it,
replays its journal on a cold world, finds the divergence between the edited
and the original run, then runs an authorised module and replays that run
with no module.

### Cost

`web/support/world-tools-bench.mjs`: boxes resting on the ground, none
touching another. Median of 20, Node 22, on an unnamed two-core virtual
machine. An observation, not a claim about any device.

| Bodies | One step | Capture: entities | Capture: touching pairs | Capture: resources |
|---|---|---|---|---|
| 8 | 0.06 ms | 0.08 ms (6 kB) | 0.06 ms | 0.05 ms |
| 64 | 0.30 ms | 0.6 ms (49 kB) | 1.2 ms | 0.25 ms |
| 256 | 1.1 ms | 2.5 ms (193 kB) | 14 ms | 0.9 ms |

Touching pairs cost one overlap query per moving body, and each query costs
more in a larger scene: at 256 bodies one such capture is thirteen steps.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 179`: 25 defects, each
caught by a named test. Ten in the editor and the admission it uses (preview
that commits, stale revision accepted, candidate not admitted, faulty command
skipped, body order lost, removed entity keeping its components, undo that
does not restore, unbounded history, physics started in the background,
admission that checks nothing), twelve in the inspector (physics imported,
capture that steps the world, error thrown, byte and time budgets ignored,
capture time charged to the engine, step that needs its clock, margin
ignored, ground ignoring rotation, pairs duplicated, a field of the second
trace unseen, the longer trace unread) and three in the module host (command
budget, failed migration committed, ungranted capability registered).

A twenty-sixth did not hold: removing the inspector's filter on sensors
changed nothing, because the world's queries never return a sensor. The
filter was dead code and was removed instead of being called a control.

## Limits

- **Touching pairs are not solver contacts.** No point, normal, impulse or
  manifold; spheres, boxes and capsules only; actors are not covered (their
  `blocked` and `grounded` flags are in the receipts); a body touching more
  than 64 others is truncated; the ground is known only when it is the
  implicit flat one.
- **A refusal by the world's admission names no path**: the finding is
  `document` with the world's message, not the command that caused it.
- **The editor's vocabulary stops there.** No joints, paths, terrain, lights,
  environment, camera or effects; no reparenting or renaming; a mesh or asset
  node can be added whole but not edited beyond its transform and material.
  The history keeps whole documents.
- **The editor imports the physics binding** without starting it: a host that
  bundles the editor bundles that package.
- **Budgets are read after the fact.** A capture over its time budget has
  already taken that time; nothing is preempted. This is a discipline for
  trusted host code, as the module port is, not a sandbox.
- **Profiling is one wall time per step.** No breakdown inside a step, no
  memory, no GPU.
- **`firstDivergence` finds what the records contain.** Receipts do not see
  what no actor feels; captures see poses and kinematics, at the ticks where
  one was taken.
- **Node only.** Nothing here was run in a browser or against the native
  runner, and the cost figures come from one unnamed machine.
