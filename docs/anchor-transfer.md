# Closed anchored transfers

`this_3d::anchor_transfer` is a dependency-free staged budget for directed,
quantized transfers at stable host-assigned ports. A port is an anchor/channel
pair, not a physics handle or renderer node. Freeze the unit and quantum for
each channel in the host's schema. This module does not interpret what it moves,
invent equilibrium, or convert between channels. Quantization error and channel
balances against an external reservoir are the responsibility of the caller;
an explicit reservoir can be another endpoint.

## One synchronous host tick

1. Read committed tick *t*, clock, pose, anchor map and channel balances. All
   modules propose from that same snapshot; no module sees a peer's future
   incoming credits. Validate admission before changing the world.
2. Stage the transfer ledger. Then bind proposal provenance to body ID and
   generation and lift any actuator forces from their local anchors into
   world coordinates. When a force acts away from the centre of mass,
   compute the equivalent torque about it. Aggregate one finite
   `{body, atTick:t, force, torque}` per body; use the existing typed
   World wrench step, not a second Rapier or integration loop.
3. Accept the paired receipt at *t+1* before committing staged plugin data.
   On refusal, drop the stage; do not make a per-adapter atomicity claim when
   a downstream host does not give that guarantee. Publish a joint receipt:
   document revision, observed/accepted tick, anchor IDs/epochs and totals,
   applied wrenches and optional finite geometry parameters. Consumers may
   use it for an overlay, without the renderer owning or modifying state.

The Web coupled-world host already stages field state before applying typed
wrenches and publishes it after World accepts the step. The existing native
conformance harness is not currently a full public native World host. A new
generic adapter must demonstrate the same transaction ordering, rather than
promise native/browser physics parity from the budget alone.

The fixed tick remains the existing simulation clock. Existing hydraulic,
field and fluid operators continue to decide the flux; they are not replaced
by the accounting layer. Anatomy, procedural genome, behavior, virtual organ
laws, training, asset materials and media ingestion belong to the plugin or
lab, not this interface.

## Neutral integration witness

Run `bash wasm/build.sh --field`, `bash experiments/anchor-coupled/build.sh`, then
`node --test experiments/anchor-coupled/probe.mjs` after installing the declared
Web dependencies. A fixture-only ABI invokes this Rust budget in WASM; the
existing coupled World uses its genuine field WASM and Rapier. The adapter owns
two virtual ports and publishes one immutable read object containing both
balances and the committed scene/field tick. It exercises an actual typed force,
reverses a transfer, tests stale input and confirms that a rejected wrench
never advances any layer. The fixture is not a public WASM ABI or a new World
constructor; it does not demonstrate concurrent readers or distributed atomicity.
