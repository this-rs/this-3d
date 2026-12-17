# Moving a byte-bounded terrain window

This independent Cargo application depends on the public `this-3d-world`
crate, not on internal engine files. Run it from this directory:

```sh
cargo run --locked
cargo test --locked
```

With the Rust `wasm32-unknown-unknown` target and Node installed, run the
same assertions in WebAssembly:

```sh
cargo build --locked --target wasm32-unknown-unknown --lib
node check-wasm.mjs
```

The example keeps nine 16×16-cell chunks around an interest point. Its
height field is synthetic, deterministic, and needs neither files nor
network access. Each chunk has 15,392 bytes of geometry payload and a
2,888-byte temporary height halo. The four resident slice lengths are
measured independently of the cache accounting.

| Transition | New chunks | Height calls | Accounted staging peak including halo |
| --- | ---: | ---: | ---: |
| Cold window, centered on negative x | 9 | 3,249 | 141,416 B |
| Shift across x=0, with six retained chunks | 3 | 1,083 | 187,592 B |
| Disjoint jump under the 187,592 B cap | 0 | 0 | 279,944 B required, refused |
| Same jump after clearing the old window | 9 | 3,249 | 141,416 B |

The shift retains all four buffer allocations for each overlapping chunk.
Across the three admitted windows, 612 pairs of border vertices are compared
bit for bit (position, normal and UV), including 51 pairs between fresh and
reused chunks. These are comparisons, not a count of distinct vertices.

A failed jump leaves the old keys and buffers in place. The count-only
control admits the same jump and makes 3,249 height calls. The budgeted
consumer drops evicted buffers, then clears and drops both full windows,
ending with zero resident bytes. Shared generation here means reusing
chunks where **two successive windows** overlap, not deduplicating height
queries between neighboring chunks or across multiple caches.

This is a headless interest-window test, not a renderer or a measurement
of process memory, allocator behavior, frame time, or GPU residency.

## Several independently moving points of interest

The same executable also exercises the public `update_windows` entry.
Each `TerrainWindow` describes a centre in metres and a radius in chunks.
The engine admits the union, not the enclosing rectangle and not a
separate cache per centre. Duplicate windows and input ordering do not
alter the result; generation and diffs are ordered by chunk (z, x).

The initial pair covers 12 chunks rather than 18, with 4,332 height calls.
One point then moves while the other stays: 12 allocations are reused
and only three chunks are generated (1,083 calls). The 15 resident chunks
account for 230,880 B; staging fits exactly at 233,768 B including one halo.
A remote pair would fit as an empty-cache request but needs 418,472 B
with the old set held: it is refused at zero calls without evicting.
Moving the first point independently now evicts three old chunks and
needs no generation. The empty slice releases the remaining 12 in order;
two distant radius-zero points then use only two chunks, and final
residency is zero.

Across the three overlapping windows the consumer checks 952 bit-exact
border-vertex pairs, including 51 between retained and fresh chunks.
The WASM runner executes both this scenario and the single-window trace.
The union is limited to 16 windows; its coordinate-set metadata and any
returned buffers the consumer keeps are outside the geometry byte caps.
There is no network interest routing, automatic eviction policy or
renderer behavior in this API.

For the same terrain API feeding actual browser geometry, see the
[Three host](../../web/examples/terrain-union).

The same module also pins the procedural relief of
[`terrain_relief`](../../docs/terrain-relief.md): `relief_digest` hashes the
bits of 4,096 heights, and `check-wasm.mjs` requires the WebAssembly build to
return the value the native engine tests pin.
