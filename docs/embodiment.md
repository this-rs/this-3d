# Per-actor memory with Obrain

> This module stores raw observations per world, session and actor. A character
> whose identity outlives its body, with attested events kept apart from its
> own notes, is [`@this-rs/3d/narrative`](narrative.md) over
> [`@this-rs/3d/incarnation`](incarnation.md); see [the NPC recipe](npc-recipe.md).

`@this-rs/3d/embodiment` connects a trusted host to one actor's observations.
The host provisions the database, authorizes the world, session and actor,
then binds them before the first turn. This also works with a coupled World
exposing the same `actor` and `tick`. Only the actor pose and visible poses
are recorded. This excludes hidden entities, global field data, receipts,
scene documents, checkpoints and model-authored claims.

```js
import {bindActorMemory,createObrainPerceptStore} from '@this-rs/3d/embodiment';

// db is an already authorized @obrain-db/js ObrainDB handle on the host.
const memory = bindActorMemory(world,{
  worldId:'yard',sessionId:'run-1',actorId:'alpha',
  store:createObrainPerceptStore(db),
});
const history = await memory.recall(4);
const current = await memory.remember();
// Hand the detached history and current percept to this actor's controller.
// Validate any resulting action against the world clock before applying it.
```

- Use stable opaque world and session names, each 1–128 ASCII letters, digits,
  dots, underscores or hyphens. The session identifies one simulation timeline.
  Reuse it for a restart on the same timeline. Allocate a new one for a fork,
  a reset or a new incarnation of an actor. The host owns authentication,
  identity mapping and access control. Never hand a database, store, arbitrary
  query capability or other actor's context to a controller.
- `remember()` takes an immediate observation, then awaits persistence. The
  returned `{id,observation}` retains the observation tick even if physics
  advances. Use the existing [decision scheduler](world-decision-witness.md)
  for slow controllers. Memory grants no commands. A host can include these
  records as evidence in a this-harness turn. No LLM is invoked here.
- `recall(limit)` returns 1–32 requested records at most, default 8, newest
  first, through the tick at call time. Old observations describe the past.
  A later observation can contradict them. The adapter rejects malformed,
  duplicate, out-of-order, future or misrouted records. It trusts the host
  and storage to preserve authenticity. Missing storage and I/O errors surface
  explicitly. A successful empty read means no recorded evidence in range.
- A custom host can implement the [two-method store](../web/src/embodiment.d.ts).
  Persist one immutable `data` JSON string per `(source,tick)`. A matching retry
  succeeds, conflicting evidence must fail. A recent query returns just this
  source in descending tick order.

## Graph and durability

Each Obrain `WorldPercept` node has `_agent` equal to
`this.percept/1/<world>/<session>/<actor>`, integer `_tick`, stable `_uuid`
equal to `<source>/<tick>` and `_data` containing the serialized event. The
host may maintain a source index and retention policy separately. Limit the
number of events according to the host's storage budget.

One writer must own the store. Operations sharing a single database handle
are serialized within the module. There is no cross-process uniqueness lock.
The supplied adapter calls `checkpoint()` for durability after every write,
including retries. A failed checkpoint can leave a node visible to that handle.
Retry the same capture before relying on durability. Record meaningful events
outside the render loop, since a checkpoint can block the Node thread.
World snapshots and percept writes are independent. If the host requires an
atomic save across both, it must coordinate it.

## Reproduce the native round trip

With Web dependencies installed, run from the repository root using the
optional native `@obrain-db/js` package, or set `THIS_3D_OBRAIN_BINDING` to
the absolute path of a compatible local Node addon.

```sh
node web/examples/embodiment/restart.mjs
```

The [fixture](../web/examples/embodiment/restart.mjs) records two observers
separated by a wall. It retries one write concurrently, moves the target
for 30 ticks, saves the world, and closes the writer. A new Node process
restores the snapshot and opens the temporary graph read-only. Only alpha
remembers the previous target position. A different session starts empty.
All fixture data is temporary.

To check the same store from this-rs, compile the
[fixture reader](../examples/embodiment/read.rs) as a standalone binary in a
separate Cargo project (edition 2024). Set `THIS_3D_PERCEPT_READER` to its
absolute executable path and run the same Node command. The reader opens the
closed store via `this::storage::ObrainStore::open_read_only` and checks
alpha's evidence using `execute_query`. The reader needs these dependencies
with the path adjusted for the host checkout.

```toml
[dependencies]
this = { package = "this-rs", path = "../this", features = ["obrain"] }
serde_json = "1"
```

Verified locally with the Node binding from Obrain `dba3313d` and this-rs
`2d705cba` (Obrain `1c26b6d5`). The normal
`node --test web/test/embodiment.test.mjs` suite uses a binding double and
requires no native addon.
