# Authoritative render-state replication

`this_3d_world::replication::StateAuthority` groups the existing pose snapshot
and delta types into one bounded producer. A native host can drive multiple
viewers from one committed world without maintaining per-peer frame buffers
inside the engine. This is a typed, in-process boundary, not a network server.

1. Choose a new run ID and create a validated `Snapshot` from the host's world.
2. After each accepted 60 Hz simulation tick, call `commit(tick, poses)` with
   the complete visible pose set. A duplicate, stale or skipped tick is rejected.
3. For each viewer, `packet_for(cursor)` uses that viewer's latest **applied**
   `StateClient::cursor()`. Sending a packet is not an acknowledgement.
4. Deliver the returned `Packet` to `StateClient::receive`. The client still
   rejects stale packets and deltas for another baseline. Return a cursor only
   after application. A deliberate world switch requires a client reset.

Example: a viewer that last applied tick 2 can receive a delta from 2 directly
to 5 even if updates 3 and 4 were lost. That skips transmissions, not authority
ticks. If 2 has fallen out of retained history, the server sends the complete
latest snapshot. A viewer already at the latest tick gets no packet. A
disconnected client can request a snapshot without supplying a cursor.

## Bounds and identity

Choose a history size in 1..=32 including the latest frame. The existing
4,096-entity limit applies to each frame; storage also retains at most 16,384
distinct lifetime identities, including departed ones. These are entry
bounds, not a byte, throughput or latency qualification. The authority
charges no per-peer history and allocates space for a staged frame before
evicting anything. Any validation refusal preserves frame history and the
incarnation ledger. `packet_for` does not mutate them.

Leaving an ID out of the committed set removes it. Reusing the ID for a new
object requires a strictly greater incarnation, even if its old frames were
evicted. A viewer that skipped the disappearance therefore does not animate
a ghost path between two occupants. Interpolation is still clamped between
two received frames, with no extrapolation; coalesced deltas do not recreate
intermediate movement or events. The producer starts a new run, not a
resumable authority checkpoint; restart with a fresh world ID.

## Boundary and verification

The host owns simulation, access policy, interest management, transport,
wire decoding, authentication, rate limiting, and binding acknowledgements
to their peers. A cursor is only a hint, not proof: supplying the current
tick can suppress a needed update, and supplying a different retained tick
can yield an unusable delta. On uncertain client state call `packet_for(None)`
and arrange a client reset if the run or applied state is no longer known.
Ticks alone never identify a frame; two authorities must not share a run ID
in the same session, even if they have identical ticks. Only supply poses
every receiver is allowed to see. One
authority does not implement per-client visibility, replication of gameplay
inputs or events, or prediction and resimulation. Render snapshots are not
local opaque physics checkpoints.

Run `cargo test --locked -p this-3d-world --test replication`. The public
producer and client run a fixed virtual delivery schedule with three independent
clients: one receives every tick, one loses tick 1 and receives 3 before 2
with a duplicate, and one resumes after its frame has been evicted. Assertions
compare against explicit independent poses, removals and incarnation-aware
interpolation, followed by invalid tick/pose/identity and budget controls.
This does not use sockets or qualify an installed multiplayer game.
