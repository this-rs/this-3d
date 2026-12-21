# Cells published whole: view and collision together, at a tick boundary

`@this-rs/3d/cell-publication` (`web/support/cell-publication.js`) is the
[cell residency](cell-residency.md) with the wiring a host needs: the collision
of a cell (a body declared `activation: 'streamed'`) and its view appear, are
replaced and leave in the same tick boundary, or neither does.

```js
import {createCellPublisher} from '@this-rs/3d/cell-publication';

const publisher = createCellPublisher({cellSize: 4, loadRadius: 1, keepRadius: 2, maxResident: 15, maxLoading: 3,
  bodyOf: ([i, j]) => `cell-${i}-${j}`,                  // or null for a cell that is only seen
  prepare: async (cell, {signal, revision}) => ({visual: await build(cell, revision, signal), dispose() { /* free it */ }}),
  view: {show: (cell, visual) => scene.add(visual), swap: (cell, visual, previous) => { scene.remove(previous); scene.add(visual); },
    hide: (cell, visual) => scene.remove(visual)}});

// once per tick:
publisher.focus([x, z]);
publisher.pump();
const {receipt, added, removed, failed} = publisher.step(world, commands);
```

## Contract

- **One act.** `step(world, commands, options)` is one `world.step` carrying
  this tick's births and removals of cell bodies, next to the caller's own.
  If the world refuses the step, nothing is published and the view is not
  touched; the same publication is offered again at the next step.
- **The view follows the world.** `show`, `swap` and `hide` are called after
  the world has accepted, inside the same call. They must not throw; if one
  does, the fault is recorded (`takeFaults()`), the step is not undone and the
  cell stays published, because its collision is already in the world.
- **A new revision is a view matter.** `invalidate(cell)` asks for a new
  revision of a cell (a finer level of detail, a changed source). When it
  arrives, a resident cell gets `swap`; its body is neither removed nor born
  again, and the world receives nothing. A revision that fails or is late
  leaves the resident pair in place.
- **What is published** is listed by `published()`: cell, revision and body.
  `close()` takes every cell off stage and releases it; the world is left as
  it is.
- **Budgets** are those of the residency: `maxResident` cells, `maxLoading`
  arrivals in flight, `maxReplacing` new revisions in flight.

## A defect found and fixed in the residency

Before this slice, asking for a new revision of one cell could change the
collision of others, in two ways, both measured on the journey below:

- the new revision took one of the loading slots, so a cell arriving at the
  same moment was prepared twelve ticks later and its body was born twelve
  ticks later (first difference at tick 54);
- any wanted cell that could not start, for lack of a slot or of room, made the
  farthest spare cells leave at the next commit, even when memory was not the
  reason (first difference at tick 42).

New revisions now have a budget of their own, and only a new cell that finds
no room retires a spare one. With the fix, the journey with a refresh every
twenty ticks produces the same world, byte for byte, as the journey with none.

## Measured

`cd web && node --test test/cell-publication.test.mjs` (4 tests) on a strip of
24 streamed cells of 4 m, a walker at 3 m/s, 960 ticks: east, back west before
the cells ahead have arrived, east again, a weave, then home; the three cells
of the last column are asked for and never arrive.

- **View, collision and queries agree.** At each of the 960 ticks the cells on
  stage, the bodies in the world and `published()` are the same set, and the
  walker's events equal those of a world where everything is loaded. Every ten
  ticks, 17 rays around the walker's cell (its four edges, a centimetre either
  side of each, its four corners): 1,632 rays, 768 of them on a seam or a
  corner. A ray finds ground exactly where a cell is seen, the body that
  answers is one that is seen, and where every cell sharing the point is
  published the answer equals the whole world's.
- **Requests that never arrive, reversals.** Cells leave and come again; the
  three of the last column are dropped when the walker turns back, never
  published. Peaks: 12 resident, 15 held, 3 loading, inside the budgets.
- **Replay.** The same journey again gives the same publications tick for
  tick and the same checkpoint; the journal alone rebuilds the world on a
  cold one.
- **Corrupt, late, refused.** A new revision that fails is reported and the
  old view and the body stay; one that is late leaves them for fifty ticks,
  then replaces the view in one step with no birth and no removal. A step the
  world refuses publishes neither half and leaves the tick where it was; the
  next step publishes all nine cells. A view that throws is recorded and the
  cell is published.
- **Only the level of detail changes.** With the walker's cell asked again
  every twenty ticks (47 swaps), journal and checkpoint equal those of the
  journey with none.
- **Released once.** After `close`, the stage is empty and every view made was
  released exactly once.

### In a real browser

`CHROME_PATH=… node scripts/cell-streaming-browser.cjs` (part of
`npm run test:browser`): the same journey in a page, each cell drawn by Three
as a square seen from above, 20 pixels to the metre, finer cells in another
colour, the world running in the page.

- 18,212 probes, 15,908 of them on seams and corners, no disagreement: each
  of the 24 cells is drawn at its centre if and only if its body is in the
  world, in the colour of its revision; three pixels either side of every seam
  of the walker's cell and at its corners, a pixel is drawn exactly where a ray
  finds ground; along the edge shared by two drawn cells no pixel is bare.
- The journal of the page, drawn and refreshed 47 times, has the SHA-256 of
  the journal Node produces with no view and no refresh.
- WebGL objects, counted at creation and deletion: at most 24 buffers
  (720 bytes), 12 vertex arrays, 1 program; none left after `close`.

Cost of one tick, Chrome 158 on `ANGLE (Mesa, llvmpipe)`, a software
rasteriser on an unnamed virtual machine; the page clock has a resolution of
0.1 ms. An observation, not a claim about any device:

| | median | p95 | p99 | peak |
|---|---|---|---|---|
| CPU: preparing what is due, the world step, the view changes | 0.4 ms | 0.7 ms | 1.8 ms | 8.3 ms |
| CPU: handing the frame to WebGL (`renderer.render`) | 0.2 ms | 0.4 ms | 1.1 ms | 16.4 ms |
| WebGL: until the frame is drawn (`gl.finish`) | 0.0 ms | 0.1 ms | 0.5 ms | 2.8 ms |

In Node, without a view: the publishing step has a median of 0.06 ms, a p95
of 0.29 ms, a p99 of 4.2 ms and a peak of 8.4 ms, against 0.05 ms and 1.2 ms
(median, p99) for the plain step of the whole world.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 173` (needs `CHROME_PATH`
for three of them): 15 defects, each caught by a named test or by the browser
witness. Six in the publisher (view changed before the world accepts, a
replacement born again, a body left behind, a view left behind, a replacement
shown beside the old view, a view fault thrown into the step), six in the
residency (a refresh taking a loading slot, a refresh counted as a cell, a
wait for a slot retiring a spare cell, a late result installed, a failed
replacement dropping the resident version, a resource never released), and
three of them again in the browser.

## Limits

- **Streamed collision is a fixed box declared in the document**, 256 bodies
  at most. No terrain tile, no heightfield, no unbounded map.
- **No large coordinates and no recentring.** The strip is 32 m long.
- **The loader is a timer.** Latency is injected in ticks; no real file or
  network was read, and no I/O cost is measured.
- **GPU cost is the wait in `gl.finish` on a software rasteriser.** No GPU
  memory figure beyond the bytes handed to WebGL buffers, no timer query, no
  measurement on a named device.
- **Memory is counted in cells and in WebGL objects**, not in bytes of RAM.
- **The view is one square per cell.** No texture, no mesh streaming, no
  levels of detail beyond one swap.
- **A view fault is not rolled back**: the world has stepped. The host is told
  and the cell stays published.
