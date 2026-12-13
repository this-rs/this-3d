# Fixed-step host and two clients

`this_3d_world::host::FixedHost<S, T>` combines the input queue and pose
authority. Supply an initial model and matching run-tagged snapshot. It
derives a lease incarnation from its current snapshot; authorization of the
sender and validation of payload data remain in the host application.

At each tick, the simulation callback reads the committed model and canonical
inputs, then returns a staged model and complete pose set. The host only
commits if the model stages successfully and pose publication validates.
A rejected step leaves the model, applied pose frame, leases and pending input
unchanged. The stage must not have external side effects or write through
interior mutability. A removed or replaced entity also loses its lease and
future queued inputs. The pose authority can supply packets to independent
clients according to their applied cursors. No client mutates the world
directly.

## Run the standalone in-process example

```sh
cargo run --locked -p this-3d-world --example two_clients
cargo run --locked -p this-3d-world --example two_clients -- --loopback
cargo test --locked -p this-3d-world --test fixed_host
```

The example runs a two-lane arena with a simple integer position rule and an
end wall, not Rapier. The two clients have separate views and applied cursors.
Inputs and pose packets cross an in-process link with scripted delivery ticks.
Amber's first state update is dropped, then its tick-2 pose packet arrives
after tick 3 and is refused as stale. Blue's first command is lost, a conflicting
second payload for its tick-2 slot cannot replace the original, and it reconnects
at tick 3. Its old future command is cancelled and its old peer has no binding.
The new client receives a full snapshot. Both views must converge on the final
authority state, and replaying the committed receipts must reproduce every
frame. The independent acceptance test also compares the five exact frames
and canonical batch membership, and separately rejects a failed model and
invalid pose publication before retrying the same input.

The default run tests the in-process link with no sockets. With `--loopback`,
the same scheduled deliveries cross real TCP connections on an ephemeral
IPv4 localhost port; both clients get their own connections and reconnect
opens a fresh one. The example-only codec caps each frame at 16 bytes, uses
read/write deadlines, and understands only this arena's two entities, fixed
orientations and tick range. The schedule drops or reorders application
messages *before* they enter TCP, not TCP stream bytes. The socket and codec
are not shipped by the library. Neither run exposes a public service or
qualifies production identity, prediction, browser WASM or gameplay physics.
