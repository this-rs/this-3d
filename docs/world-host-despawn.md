# Commit an authored body removal

A trusted simulation host can request an explicit body removal from
`@this-rs/3d/world` at a fixed tick boundary:

```js
const receipt = world.step(actorIntents, {
  despawns: [{body: 'payload', atTick: world.tick}],
});
```

The target must be a live **authored dynamic body** without an authored
joint endpoint. Actors, fixed/kinematic bodies, sensors, unknown or
removed bodies and joint endpoints are outside this first contract.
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
