# Commit an authored body removal

A trusted simulation host can request an explicit body removal from
`@this-rs/3d/world` at a fixed tick boundary:

```js
const receipt = world.step(actorIntents, {
  despawns: [{body: 'payload', atTick: world.tick}],
});
```

The target must be a live **dynamic body** (or a [streamed cell](world-host-spawn.md#streamed-fixed-bodies)).
A body that a joint links to others written in the document from the first
tick cannot be removed. Reserved bodies linked by joints are removed together,
in one batch, with their joints: see [assemblies](entities.md#assemblies-bodies-and-their-joints).
Actors, other fixed or kinematic bodies, sensors, unknown and removed bodies
are outside this contract.
At most 32 distinct removals may be requested in a tick. `atTick`
must equal the starting committed tick. It is not a permission grant,
a prospective queue or an actor capability. The host must authorize the
request itself. Do not feed untrusted inputs directly to this API.

All actor intents, wrenches and removal commands are checked before
applying any. A wrench and a removal on the same body in the same batch
are an error. On success the target is still solid for the interval
from the current tick to the next tick, then removed from the committed
body and collider state. The removed position is the pose at the end of
that last physical interval. If a body already fell outside the World
in that interval, its natural removal reason is retained and emitted
only once. Existing sampled sensor pairs can emit `exit` at this same
commit. Spatial queries and following actor steps no longer see that
collider.

`receipt.despawns` contains canonical accepted inputs sorted by body
ID (omitted for an empty batch). `receipt.despawned` contains outcome
records; an explicit removal uses `reason: 'host-request'`.
`world.removal(id)` reads a detached tombstone. Replay a recorded tick
with its `commands` and both accepted host input fields:
`world.step(row.commands, {wrenches: row.wrenches, despawns: row.despawns})`.
Same-build `world.checkpoint()` preserves the absence and reason.
Older producer fingerprints are rejected under the existing checkpoint
policy; no migration is provided.

This does not delete scene document nodes or assets, drive renderer
visibility, respawn or reuse IDs, retire actors/joint graphs, authorize
host commands over the network, or add native/WASM runner lifecycle
commands. The host owns view binding, replication and those policies.

## Optional body generation guard

A host can resolve `world.rigidBodyReference(id)` for a live dynamic body. The
read-only method returns a detached `{body, generation}`: initially authored
bodies have generation 0; a reserved body born later uses its accepted birth
tick. It returns nothing for a reserved/removed body, actor, or fixed/kinematic
body. Add that reference to a wrench or host despawn command alongside the
usual `atTick`. A mismatched generation rejects the whole batch before any
mutations, even when the ID and current tick are otherwise valid. The guard
is retained in accepted receipts, so same-build cold or checkpoint replay
must validate it too. Existing commands without the optional guard retain
their existing meaning and receipt shape.

This guard distinguishes different birth ticks across replay branches of
the same document (e.g. born at 1 vs born at 2). It is not a session ID,
authorization capability, cross-document identifier, scope namespace or a
complete reusable entity lifecycle. Two independently replayed births of the
same authored ID at the same tick intentionally have the same generation.
