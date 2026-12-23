# Cell residency: streaming a partitioned world at tick boundaries

`@this-rs/3d/cell-residency` decides which cells of a partitioned world
should be resident around whoever moves, and how finely. It requests them
asynchronously under budgets of cells and of bytes, cancels what is no longer
wanted, and publishes arrivals and departures together at a tick boundary. It
is the bookkeeping alone: [cell publication](cell-publication.md) puts a world
and a view behind it, and [cell tiles](cell-tiles.md) a disk or a server.

```js
import {createCellResidency} from '@this-rs/3d/cell-residency';

const residency = createCellResidency({
  cellSize: 64, levels: [1, 3, 6], keepRadius: 7, maxResident: 225, maxLoading: 12, maxReplacing: 6,
  maxBytes: {gpu: 32e6},
  // Build everything the cell needs at that level.
  async prepare([i, j], {signal, revision, level}) { return {bytes: {gpu: 81_920}, dispose() {}}; },
});

// once per tick
residency.focus([x, z]);
residency.pump();
residency.commit(tick, ({added, removed, failed}) => { /* the host makes its own change here */ });
```

## Rules

- **Interest.** Cell `[i, j]` is centred on `[i·cellSize, j·cellSize]`. Cells
  within `loadRadius` of the focus cell (Chebyshev distance) are requested,
  nearest first, then by column and row. Resident cells are kept up to
  `keepRadius`: that gap is the hysteresis. `focus` also takes several places,
  up to 64: a cell is as near as it is to the nearest of them.
- **Levels of detail.** With `levels: [r₀, r₁, …]` instead of `loadRadius`, a
  cell is wanted at the first level whose radius holds it. Nearer, it is asked
  for finer at once. Farther, it is asked for coarser only past the same margin
  that keeps cells: going back and forth over a border asks for nothing twice.
  What is resident stays until its next version is there; a version on its way
  that nobody wants any more is given up; a cell that has nothing takes
  whatever comes.
- **Budgets of cells.** At most `maxLoading` new cells in flight. The cells
  held (resident, arriving or waiting) never exceed `maxResident`, which must
  hold the whole load radius. When a new cell finds no room, the farthest spare
  cells (beyond the load radius) are retired at the next commit; a cell that
  only waits for a loading slot retires nothing.
- **A new version has a budget of its own.** At most `maxReplacing` (default 1)
  versions of resident cells are in flight or waiting for their commit. While
  both exist the cell holds one resource more, so the resources held can reach
  `maxResident + maxReplacing`; but asking for one never makes another cell
  leave and never takes the slot of a cell that is arriving.
- **A budget of bytes.** With `maxBytes: {gpu: …, ram: …}`, under names of your
  own, what is resident never takes more than that, counted from the `bytes` of
  each resource. When it is short, everything comes at its coarsest first,
  nearest first, and then the nearest finer. Who has what depends only on where
  the centres are and on what cells weigh, so that nothing comes and goes by
  itself. A size that is not known yet is taken to be that of the biggest cell
  seen at that level; say it with `bytesOf` and nothing is asked for in vain.
  What a version weighed when it was here is remembered, and counts from then
  on, whatever was said of it. A cell that alone is bigger than the budget is
  reported and not asked for again.
- **So many at a time.** `maxPublishing` versions at most become resident in
  one commit, the nearest first, and `maxRetiring` leave, the farthest first.
  Ten tiles that arrive together need not be laid in one frame.
- **Cancellation.** A request for a cell that leaves the keep radius gets its
  `AbortSignal`. Whether or not the loader honours it, a result that arrives
  after cancellation is disposed at once and never published; asking for the
  cell again starts a fresh request.
- **Atomic commit.** `commit(tick, apply)` gathers every finished cell still
  wanted and every departure, and calls `apply` once, synchronously. The host
  makes its own change there. If `apply` throws, nothing is published and
  nothing is released; the same tick can be committed again. It may refuse some
  versions, by returning `{refused: [{cell, reason}]}`: they are released, and
  what they were to replace stays. Departed resources are disposed after it
  returns.
- **Old version on failure or delay.** `invalidate(cell)` asks for a new
  revision. The resident version stays until the new one is published; if its
  preparation fails, the failure is reported by the next commit and the old
  version remains. A version that failed is not asked for again by itself: it is
  once its cell has changed, wants another level, or was left behind and is met
  again.
- **`withdraw(cell, reason)`** takes a resident cell out at the next commit, in
  the same way.
- **`missing()`** lists what is wanted and not resident, nearest first.
- **Ownership.** Every object `prepare` returns is disposed exactly once: when
  it leaves, when it is superseded, when it is discarded, or by `close()`.

The native host has the same bookkeeping, rule by rule
(`crates/native-world/src/residency.rs`): see
[its parity](native-world-conformance.md#ground-streamed-from-files).

## Verified

`cd web && node --test test/cell-residency.test.mjs test/cell-levels.test.mjs`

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
- three levels around a centre that moves by one cell, then two: what is asked
  for is what the rings say, and forty crossings of one border ask for nothing
  after the first;
- four budgets of memory, from too little for everything at its coarsest to
  enough for all, over 500 ticks at random with a loader that answers late:
  never above the budget at any commit, and at rest **the same cells at the
  same levels as an allocation made by hand in the test**;
- three centres and room for less than all of them want; four versions a
  commit and three departures; refusals and withdrawals;
- **against a fully loaded world**: an actor walks 880 ticks across cells
  loaded 12 ticks late, east, weaving and back, with cells retired and born
  again behind it. Its events equal, tick for tick, those of a world where
  all 24 cells were published at the start, and over 300 rays on and across
  the seams of its cell agree. The journal alone rebuilds the streamed world
  and a restore answers the same queries;
- **controls**: with a 200-tick loader the actor walks off loaded ground at
  the seam near x = 10; with one corrupt cell the failure is reported and
  the actor falls into the hole near x = 14.

What it costs, for the widest view there may be, 2,450 cells at four levels
under a budget: 1.3 ms when the centre enters another cell, nothing while
nothing has changed, 0.3 ms to commit (`node scripts/cell-cost.mjs`, Intel Xeon
at 2.10 GHz, Node 22).

## Limits

- Cells are squares of one size, at every level. A view of tens of kilometres
  wants cells that grow with distance: several of these, one for each size.
- A centre is where someone is, not where they will be. Nothing is asked for
  first because one looks or goes that way; give a second centre ahead.
- Cells that are only kept, beyond the load radius, may stand apart from the
  rest of a view until they leave.
- A loader that never answers is waited for: a timeout is its own business.
