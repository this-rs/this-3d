# Host modules: declared capabilities, budgets and reload at the tick boundary

`@this-rs/3d/modules` is a port for host-supplied behaviour that should
not live in the engine core. A module is a pure tick function. The host
hands it only what it declared and was granted, bounds what it may return,
and can replace it between two ticks with rollback.

The port is measured together with the world editor and the inspector in
[world-tools.md](world-tools.md): a refused migration, a module over budget
and a failed capture leave the run as it was.

```js
import {MODULE_API, createModuleHost} from '@this-rs/3d/modules';

const host = createModuleHost(world, {grants: {seeker: ['pose', 'raycast', 'intent:scout']}});
host.register({
  api: MODULE_API, id: 'seeker', version: 1,
  requires: ['pose', 'intent:scout'],
  budget: {commands: 4, stateBytes: 256, millis: 2},
  tick({tick, state, view}) {
    const me = view.pose('scout').position;
    return {state: {steps: (state?.steps ?? 0) + 1}, intents: [{actor: 'scout', move: [1, 0]}]};
  },
});
const {receipt, modules} = host.step(hostCommands, hostOptions);
host.stage(nextVersion);   // takes effect, or is rolled back, at the next step
```

**This host is not a sandbox.** A module is ordinary JavaScript in the host's
process: nothing here stops it from importing the world or looping forever.
The port gives trusted code a narrow, checked contract. For code that is not
trusted, the same contract is held by a [cell apart](#code-that-is-not-trusted).

## Contract

- **Capabilities.** World reads by name (`pose`, `raycast`, the overlap and
  sweep queries, `rigidBodyKinematics`, `rigidBodyReference`, `jointState`,
  `removal`), `observe:<actor>`, `intent:<actor>` and `wrench:<body>`. A
  module must declare what it uses in `requires`, and every entry must be in
  the host's grant for that module ID, or registration is refused. The view
  it receives is frozen and holds only what it declared: a granted but
  undeclared read is not handed over.
- **Output.** `{state, intents, wrenches}` and nothing else. An intent is
  accepted only for an actor the module may command, a wrench only for a body
  it may push; moves stay in the unit disc, forces within 10⁶. The host adds
  the tick itself.
- **State.** JSON, held by the host, copied before each call and bounded in
  bytes. The module keeps nothing between ticks that the host cannot see,
  save and migrate.
- **Budgets.** Commands per tick, state bytes, and optionally milliseconds
  on the host's clock. Any overrun, a thrown error, an unknown output key or
  a forbidden target is a **fault**: that tick's whole output is discarded,
  the last good state stays, and the report carries the reason. After
  `maxStrikes` consecutive faults (default 3) the module is suspended until
  `resume`; a good tick clears the count.
- **Reload.** `stage(module)` refuses a statically invalid replacement at
  once. A valid one is tried at the next tick boundary: its `migrate`
  receives the old state and version (a version change with no `migrate` is
  refused), then it runs that tick. If either step fails, the old module runs
  that tick with its old state and the report says `rolled-back` and why.
- **One world step.** All accepted commands and the host's own go to a
  single `world.step`. If the world refuses the batch, nothing is committed:
  module states, strikes and staged replacements are as they were.
- **Replay needs no module.** Module output becomes ordinary receipt
  commands, so a journal replays on a world with no module host.

## Verified

`cd web && node --test test/modules.test.mjs` (6 tests):

- an authorized module walks its actor toward a crate; a cold world replays
  all 60 receipts with no module, and two hosts agree tick for tick;
- the view of a module holds exactly `pose`, `observe.guard` and `tick`
  although `raycast` was granted too; fourteen malformed definitions and
  four ungranted capability lists are refused;
- a read-only module (rays and observations every tick) leaves 40 receipts
  and the checkpoint identical to a world without it;
- nine kinds of fault (foreign actor, too many commands, move outside the
  disc, oversized state, cyclic state, extra output key, forbidden wrench,
  thrown error, no output) each move nothing, keep the last good state and
  give their reason; an injected clock triggers the time budget, three in a
  row suspend the module and `resume` restores it;
- five failing replacements (no migration, migration throws, migrated state
  too large, first tick faults, first tick throws) are rolled back with the
  old module, journal, poses and state identical to a host that never staged
  anything; a valid one migrates its state and takes over on that tick;
- a tick the world refuses leaves module state, checkpoint and journal
  untouched and the staged replacement still pending.

Eleven injected defects in the host (ungranted read handed over, grant not
checked, foreign intent accepted, each of the three budgets ignored, faulty
state kept, failed replacement installed, missing migration tolerated, no
suspension, state committed before the world's refusal) each make the test
fail.

## Logic shared between objects: typed ports

A module names world IDs, so it belongs to one object. A **logic** is the
same thing written against named, typed ports. The host keeps a registry of
the logics it provides; a [composition](compositions.md) only names one and
wires its ports. A scene never brings code, a path or a URL.

```js
import {MODULE_API, createModuleHost, createModuleRegistry} from '@this-rs/3d/modules';

const registry = createModuleRegistry([{
  api: MODULE_API, ref: 'seek', version: 2,
  ports: {self: 'actor'},                          // 'actor' | 'body' | 'sensor' | 'node'
  requires: ['pose', 'intent:self'],               // capabilities name ports, not IDs
  config: {x: {type: 'number', min: -50, max: 50, default: 0}, reach: {type: 'number', min: .1, max: 5, default: .5}},
  budget: {commands: 1, stateBytes: 128}, initial: {steps: 0},
  tick({state, view, ports, config}) {
    const me = view.pose(ports.self).position;     // ports.self is 'mara.body' for one instance, 'scout.hull' for another
    return {state: {steps: state.steps + 1}, intents: [{actor: ports.self, move: [Math.sign(config.x - me[0]), 0]}]};
  }}]);
// The host decides, instance by instance, in port terms.
const bound = registry.bind(document, instances, {grants: {mara: {seek: ['pose', 'intent:self']}, scout: {seek: ['pose', 'intent:self']}}});
const host = createModuleHost(world, {grants: bound.grants});
for (const row of bound.modules) host.register(row.module, row.initial);
```

- **Typed ports.** `intent` and `observe` need an `actor` port, `wrench` a
  `body` port. Binding checks every wire against the document: an actor port
  on a body, a body port on a sensor or a socket, a missing or an unknown
  port are refused with the instance and the port in the message.
- **Version.** The composition pins `ref` and `version`. A host that provides
  the logic at another version is told which ones it has.
- **Grants.** `grants[instance][ref]` lists what the host allows that
  instance, in port terms. Each bound module gets them resolved to its own
  IDs and nothing else: `mara.seek` may command `mara.body`, not `noor.body`.
- **Configuration.** Declared as numbers with a range, choices or booleans;
  validated per instance and frozen, like the wiring.
- **One module per instance.** `bind` returns ordinary modules named
  `<instance>.<ref>`, each with its own state, started from its own copy of
  `initial`. Everything above on budgets, faults, suspension and reload
  applies to each one separately: a new version can be staged for one
  instance and rolled back without touching its twin.

Verified by `cd web && node --test test/composition-runtime.test.mjs`
(see [compositions.md](compositions.md)) and from an installed package by
`scripts/fixtures/consumers/tools-consumer.mts`.

A world read such as `pose` is not narrowed to the instance: a logic granted
`pose` can read any pose, as any module can. An **external controller** — a
rule outside the tick, a player, a model behind a harness — does not go
through a module: it holds a [decision ticket](world-decision-witness.md).

## Code that is not trusted

`@this-rs/3d/module-sandbox` runs each module in a cell of its own: a process
under Node, a worker inside a frame without an origin in a page. The contract
is the one above, with two differences for who writes the module: its code is
a text, and its reads are awaited.

```js
import {MODULE_API} from '@this-rs/3d/modules';
import {createSandboxedModuleHost, openBrowserCell} from '@this-rs/3d/module-sandbox';
import {openNodeCell} from '@this-rs/3d/module-sandbox/node';   // under Node

const host = createSandboxedModuleHost(world, {open: openBrowserCell, grants: {seeker: ['pose', 'intent:scout']}});
host.register({
  api: MODULE_API, id: 'seeker', version: 1, requires: ['pose', 'intent:scout'],
  budget: {commands: 4, stateBytes: 256, millis: 20},             // the time budget is required
  code: `return {async tick({state, view}) {
    const {position} = await view.pose('scout');
    return {state: {steps: (state?.steps ?? 0) + 1}, intents: [{actor: 'scout', move: [Math.sign(3 - position[0]), 0]}]};
  }};`,
});
const {receipt, modules} = await host.step(hostCommands, hostOptions);
host.close();                                                    // ends every cell
```

- **The cell holds nothing of the world.** A read is a message; the host
  answers it if the module declared it and was granted it, and ends the cell
  if not. At most 256 reads a tick, and every message has a bounded length,
  known before it is parsed.
- **A tick that is not answered in time is ended**, whatever the module is
  doing: an endless loop, a promise that never settles, promises that never
  end. The host's own thread is never held. The fault counts as any other; the
  module starts again in a new cell from its last good state. A cell may be
  given up to 10 s; a module in the host's own thread, 1 s.
- **All modules read the committed state at the same time**, and their commands
  go to the world together, in the order of their IDs whoever answered first:
  one world step, the same journal as with trusted modules, to the bit.
- **Under Node** the cell is a process with an empty environment, none of
  Node's permissions (files, processes, threads), no code from text, a heap of
  64 MB by default, and in it a context where only the language exists: no
  `require`, no `process`, no clock. It needs Node 22.13.
- **In a page** the frame has an origin of its own and a policy that lets
  nothing load: no network, no storage, nothing of the page. The document
  must allow the frame; a page whose policy forbids inline scripts in it
  cannot host one.

A thread was tried for Node and rejected: a heap limit given to the process
overrides that of its threads, and one allocation larger than what is left
ends the whole process.

`cd web && node --test test/module-sandbox.test.mjs` (6 tests) and, in Chrome,
Firefox and WebKitGTK, `node scripts/module-sandbox-browser.mjs blink gecko
webkit`: the same run as in the thread of the host, bit for bit; the three ways of
not answering above, each ended in time with the others served; memory, reads,
messages and grants bounded; what is out of reach, name by name. A cell starts
in 54 to 69 ms in Chrome, 17 ms in Firefox and WebKitGTK; a tick takes 0.4 to
1 ms, a read 0.1 to 0.25 ms, on the machine named in [world tools](world-tools.md#cost).

## Limits

For a module host: no pre-emption or memory accounting, that is what the cell
is for. For both: no dependencies or ordering between modules beyond ID order,
no module-to-module messages, no access to births, removals or resizes, and no
persistence of module state in the world checkpoint (the host saves
`state(id)` itself).

For a cell:

- **Memory in a page is not bounded.** A browser gives no limit for a worker:
  a module can fill the tab within its time. Under Node it is bounded.
- **The network is within reach of an escape** from the context under Node 22
  and 24, whose permissions do not cover it. The context itself offers none.
- **The time budget is wall time.** A busy machine can end an honest module; a
  cell of 20 ms on a tick of 16 is a choice of the host.
- **A tick is asynchronous**: the world must not be stepped by anyone else
  while its modules think, and the host refuses to commit if it was.
