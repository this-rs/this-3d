# Cell residency: streaming a partitioned world at tick boundaries

`@this-rs/3d/cell-residency` decides which cells of a partitioned world
should be resident around a moving focus. It requests them asynchronously
under a budget, cancels what is no longer wanted, and publishes arrivals and
departures together at a tick boundary. With streamed bodies
([`activation:'streamed'`](world-host-spawn.md#streamed-fixed-bodies)) the
published cells are real colliders in one running World.

```js
import {createCellResidency} from '@this-rs/3d/cell-residency';

const residency = createCellResidency({
  cellSize: 4, loadRadius: 1, keepRadius: 2, maxResident: 15, maxLoading: 3,
  // Build everything the cell needs, render and collider data together.
  async prepare([i, j], {signal, revision}) { return {body: `cell-${i}-${j}`, dispose() {}}; },
});

// once per tick
residency.focus([x, z]);
residency.pump();
residency.commit(world.tick, ({added, removed}) => {
  world.step(intents, {
    spawns: added.filter(row => !row.replaces).map(row => ({body: row.resource.body, atTick: world.tick})),
    despawns: removed.map(row => ({body: row.resource.body, atTick: world.tick})),
  });
});
```

## Rules

- **Interest.** Cell `[i, j]` is centred on `[i·cellSize, j·cellSize]`. Cells
  within `loadRadius` of the focus cell (Chebyshev distance) are requested,
  nearest first, then by column and row. Resident cells are kept up to
  `keepRadius`: that gap is the hysteresis.
- **Budgets.** At most `maxLoading` new cells in flight. The cells held
  (resident, arriving or waiting) never exceed `maxResident`, which must hold
  the whole load radius. When a new cell finds no room, the farthest spare
  cells (beyond the load radius) are retired at the next commit; a cell that
  only waits for a loading slot retires nothing.
- **A new revision has a budget of its own.** At most `maxReplacing` (default
  1) new revisions of resident cells are in flight or waiting for their
  commit. While both versions of a cell exist it holds one resource more, so
  the resources held can reach `maxResident + maxReplacing`; but asking for a
  new revision never makes another cell leave and never takes the loading slot
  of a cell that is arriving. Before this rule a refresh could do both: see
  [cell-publication.md](cell-publication.md).
- **Cancellation.** A request for a cell that leaves the keep radius gets its
  `AbortSignal`. Whether or not the loader honours it, a result that arrives
  after cancellation is disposed at once and never published; asking for the
  cell again starts a fresh request.
- **Atomic commit.** `commit(tick, apply)` gathers every finished cell still
  wanted and every departure, and calls `apply` once, synchronously. The host
  makes its own change there. If `apply` throws, nothing is published and
  nothing is released; the same tick can be committed again. Departed
  resources are disposed after `apply` returns.
- **Old version on failure or delay.** `invalidate(cell)` asks for a new
  revision. The resident version stays until the new one is published; if its
  preparation fails, the failure is reported by the next commit and the old
  version remains. A failed revision is not retried by itself.
- **Ownership.** Every object `prepare` returns is disposed exactly once: when
  it leaves, when it is superseded, when it is discarded, or by `close()`.

## Verified

`cd web && node --test test/cell-residency.test.mjs` (7 tests):

- nearest-first requests under `maxLoading`, nothing published until whole,
  the whole neighbourhood in one commit, hysteresis over two moves, and a
  full budget retiring the column behind one commit before admitting the
  column ahead;
- nine requests abandoned by a reversal: the loader sees the abort, the late
  results are released at once and never published, the same cells are
  requested afresh and publish; a candidate ready but no longer wanted at
  commit is released;
- a corrupt replacement and a late one both leave the resident version in
  use; a commit the host refuses publishes and releases nothing;
- **against a fully loaded world**: an actor walks 880 ticks across cells
  loaded 12 ticks late, east, weaving and back, with cells retired and born
  again behind it. Its events equal, tick for tick, those of a world where
  all 24 cells were published at the start, and over 300 rays on and across
  the seams of its cell agree. The journal alone rebuilds the streamed world
  and a restore answers the same queries;
- **controls**: with a 200-tick loader the actor walks off loaded ground at
  the seam near x = 10; with one corrupt cell the failure is reported and
  the actor falls into the hole near x = 14;
- streamed bodies: source rules, stale generations, rebirth, tombstones and
  forged checkpoints.

Twelve injected defects (late result installed, no abort signal, either
budget ignored, publication despite a refused commit, old version released on
failure, no hysteresis, departures never released, an unwanted candidate
published, a rebirth keeping its old generation or its tombstone, a dynamic
streamed body admitted) each make the test fail.

## Limits

- Streamed colliders are fixed boxes of at most 6 m, declared in the
  document: the world still has a 256-body budget, so this streams residency,
  not an unbounded map. Terrain tiles and heightfields are not streamed here.
- No large-coordinate recentring, no visual LOD policy, no memory or GPU
  measurement: `maxResident` counts cells, not bytes.
- A collider cannot be replaced within one tick; a revision that changes
  collision takes a removal and a birth on successive ticks.
- The focus is a single point. No per-client interest, no prediction of the
  path, no prioritisation by view direction.
- Loader timing in the tests is scripted; no real file or network I/O.
