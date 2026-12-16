# Host-owned fixed-tick input sequencing

The Rust `this_3d_world::input::InputQueue<T>` admits typed inputs before a
host's authoritative simulation step. It does not expose a wire API or let
peers move objects directly. It complements `StateAuthority`, which publishes
render poses only after the actual simulation committed.

1. For a fresh run, give the queue its unique world ID, last committed tick,
   and an admission window of 1–32 ticks ahead (at the engine's 60 Hz clock).
2. The host resolves a sender to an admitted entity and its current incarnation,
   validates the game payload, and grants that entity a lease through an
   inclusive expiry tick. The binding is not a credential; never reconstruct
   it from peer claims. A reconnect or handoff grants a fresh lease, even for
   the same entity/incarnation. Replacing or revoking a lease drops its
   pending inputs. The host revokes or replaces on despawn and reassignment.
3. `submit` takes the host's lease, target tick and payload. The first accepted
   input for an entity/tick wins. Later retries and different same-slot
   payloads report `Occupied`. Stale, too-distant, wrong-run, expired and
   revoked submissions do not alter an accepted input or tick.
4. `advance` calls the host once for the exact next tick with the pending
   inputs sorted by entity ID. Missing input is absent, never repeated. If
   the host refuses the step, the queue keeps the tick, inputs and leases so
   the host can retry; the host must also leave its own simulation unchanged
   on failure. Only after success does the queue emit its owned receipt.
   The host may then publish the accepted sim state via the pose authority.

The clock, simulation, identity policy, payload constraints, prediction and
transport remain host responsibilities. Use a fresh world ID when rebuilding
the queue: generation counters are local and leases are not persistent. Up to
128 live leases and 32 future ticks mean at most 4,096 pending input entries,
not a bound on application memory or allotted network traffic. Expired
leases release their slots after the joined tick commits. The successful
receipt is the canonical ordered input log; competing inputs for a single
slot are resolved by arrival order, so replay the receipt, not the original
packets. No resimulation, rollback of host effects, latency compensation or
automatic lease persistence is supplied.

## Acceptance

Run `cargo test --locked -p this-3d-world --test input`. The same two game
entities receive a fixed virtual loss/delay/duplication schedule with two
arrival orders for distinct slots. The test compares typed committed receipts,
recomputes outputs from the receipt log, and propagates the committed poses
through independent pose authority and client state. Additional controls cover
handoff, late/out-of-window inputs, host refusal and saturation. No sockets,
live users, browser runtime, or gameplay physics qualification is required.

## Local digital action sampling

The optional headless JavaScript subpath `@this-rs/3d/input-actions` is upstream
of the host's queue. It maps host-normalized keyboard, gamepad and touch digital
controls to logical actions, without polling devices or touching the world.
The host supplies stable per-device IDs, delivers events in order, and calls
`sample(tick, events)` once per increasing tick. Digital events carry the focus
epoch captured at collection (initially 0). The host supplies focus changes
explicitly; every actual focus transition increments the epoch and drops all
held inputs. Unfocused, stale-epoch and unbound reports are ignored. Device
disconnects must be normalized by the host to releases, or to a focus reset.

Each receipt has sorted held actions and net pressed/released edges relative
to the previous sample. Two held controls can own the same action, and a
same-tick handoff does not falsely release it. Repeats are idempotent. A pulse
pressed and released entirely inside one tick is deliberately not retained.
Malformed events or budget overflow reject the entire sample with its tick
still available. The binding table is fixed per sampler, at most 256 bindings,
events per tick and held device/control slots; to change it, the host hands
off to another sampler after releasing existing inputs and discarding the old
sampler’s queued events. No browser bindings,
analog deadzones, input accessibility UI, host queue integration or transfer
of state across sessions is implied.
