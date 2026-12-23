# Ground and view, published at a tick boundary

`@this-rs/3d/cell-publication` puts a [cell residency](cell-residency.md)
behind a world and a view. There are two ways to hold the two together.

- **`createCellStreams`**: the ground that the world needs around whoever
  moves, and the view of it from farther and at several levels of detail, each
  with its own reach and budgets. This is what an open country wants.
- **`createCellPublisher`**: cells published whole. The collision of a cell and
  its view appear, are replaced and leave in the same tick, or neither does.

```js
import {createCellStreams} from '@this-rs/3d/cell-publication';

const streams = createCellStreams({cellSize: 64, recentre: {beyond: 256},
  ground: {loadRadius: 2, maxResident: 60,
    prepare: async (cell, {signal, revision}) => ({spawn: {like: 'tile', surface: await heightsOf(cell, signal)}, dispose() {}})},
  view: {levels: [1, 3, 6], maxResident: 225, maxLoading: 12, maxReplacing: 6,
    prepare: async (cell, {signal, level}) => ({visual: await build(cell, level, signal), dispose() { /* free it */ }}),
    show: (cell, visual, at) => { visual.position.set(...at); scene.add(visual); },
    swap: (cell, visual, previous, at) => { visual.position.set(...at); scene.add(visual); scene.remove(previous); },
    move: (cell, visual, at) => visual.position.set(...at),
    hide: (cell, visual) => scene.remove(visual)}});

// once per tick:
streams.follow(world, ['rover', 'walker']);
streams.pump();
const {receipt, ground, view} = streams.step(world, commands);
```

[Cell tiles](cell-tiles.md) has all of this ready for tiles read from files and
drawn by Three.

## Contract

- **One act.** `step(world, commands, options)` is one `world.step` carrying
  this tick's births and removals of ground, next to the caller's own. If the
  world refuses the step, nothing is published, neither ground nor view, and the
  same publication is offered again at the next step.
- **What a cell puts in the world** is `spawn`: a body that the document
  reserves (`{body: 'cell-3-1'}`), or a copy of one with a place and a ground of
  its own (`{like: 'tile', surface}`). A copy is named after its cell, and lies
  at the middle of it, unless you say. `bodyOf(cell)` is the short way for a
  publisher whose cells are all in the document.
- **Ground that changes.** `invalidate(cell)` asks for a new revision. If it
  comes with a body of the same name, the ground has not changed: only the view
  is swapped, and the world hears nothing. Under another name, the new ground is
  laid over the old in one step, and nobody on it falls.
- **Thirty-two births and thirty-two removals** is what a world takes in a tick.
  What the caller asks for itself comes first; the rest waits for the next.
- **The frame follows**, with `recentre: {beyond}`: once whoever is followed is
  farther than that from [the frame of the world](world-origin.md), the step
  moves it to them. `focus` is told places of the document; `follow(world, ids)`
  reads them from the world, wherever its frame is.
- **`missing()`** lists where ground is wanted and not there yet: a host that
  goes faster than its network can hold its walkers back from it.
- **Budgets** are those of the residency, for each stream. `close()` takes every
  cell off stage and releases it; the world is left as it is.

### The view

The view follows the world: `show`, `swap`, `hide` and `move` are called after
the world has accepted, inside the same call. What throws is told by
`takeFaults()` and does not stop the step.

**The world is never rolled back for a view.** The tick has been told to
others by then; a checkpoint taken at every tick would cost more than the tick;
and a picture that fails is no reason for a server and a player to live in two
worlds. What a view could not show is taken out again instead:

| What throws | What happens |
|---|---|
| `stage`, asked for every cell before the world hears of it | that cell is not published, neither half; the others are |
| `show` | the cell is taken off stage. A publisher takes its ground out at the next step: it was there for one tick. With two streams the ground stays: better to stand on what one does not see than to fall |
| `swap` | the old version stays, with the ground it stands for. If the ground was replaced too, the whole cell leaves at the next step |
| `move`, after the frame has moved | the cell leaves the stage |
| `hide` | it is asked again at every step, and nothing is released while it may still be on stage |

In each case the reason is in `failed`, once, and the cell is asked for again
only when its source has changed or it has been left behind and met again.

## Whatever is seen, the world is the same

The two streams of `createCellStreams` share nothing but the tick. The same
journey of 1,300 ticks, with no view, a near one, one of 169 cells at three
levels, the same one 70 ticks late, one under a budget of 600 KB, and one whose
calls fail one time in three: **six times the same journal and the same
checkpoint, to the byte**. So a server without a screen and a page with one can
follow one world.

## Measured

`cd web && node --test test/cell-streams.test.mjs test/cell-publication.test.mjs`

- **As over all of it at once.** A ball driven at 32 m/s for 3.1 km, with a
  walker who sets out with it, over tiles laid ahead twelve ticks after they are
  asked for, in a frame that moves twelve times: at each of 6,300 ticks the ball
  and the walker are where they are over 392 tiles laid at the start, **to the
  last bit**. Of 1,890 rays around the ball, each finds ground exactly where a
  cell is published, at its height to 0.2 mm, and names it. At most 60 tiles,
  1.3 MB.
- **On stage, in the world, in the books**: the same cells at each tick, each at
  its place in the frame of now.
- **Every failure of the table above**, one by one: what the world has, what is
  on stage and what was released, tick by tick.
- **A journey with reversals and requests that never arrive**, cell by cell and
  across every seam, in the older witness of the publisher: 1,632 rays, 768 of
  them on a seam or a corner.
- **Released once.** After `close`, the stage is empty and every version made
  was released exactly once, those still on their way included.

### In a real browser

`node scripts/open-country-browser.mjs [blink] [gecko] [webkit]`: 1,500 ticks,
735 m, tiles read over HTTP from a server twelve milliseconds away, decoded in a
worker, drawn by Three at three levels while the world runs in the page.

- **What is seen is what is solid.** Every sixty ticks the ground around the
  ball is drawn from above, each pixel telling its own place, and a ray of the
  world is cast there: 31,608 rays, the two within 4 µm. A cell that is on stage
  is seen, one that is not is not.
- **No crack.** Sixteen views each time, low and high, all around: below the line
  of the hills no pixel is sky. Without skirts there are 181.
- **The same world as Node's**, to the last bit, whenever the files came.
- **Its bytes.** At every frame what the streams say that the view takes is what
  WebGL was given; after `close`, none is left.
- **The page is not held.** Sixteen tiles of 128 × 128 cells come while the page
  does nothing else: with the worker its longest standstill is 0.3 to 4 ms in
  Chrome, 1 in Firefox and 3 to 5 in WebKitGTK; without it, 10 to 14, 4 to 7 and
  12 to 15.

`node scripts/cell-streaming-browser.cjs` is the older witness of the publisher
in Chrome: 18,212 probes of cells and seams, no disagreement.

**On a graphics processor.** The same country, 5,400 ticks and 2,652 m of it,
on a GitHub-hosted Mac (Apple M1, virtual, 3 cores, 7 GB, macOS 26.7) in a view
of 640 × 360 (`open-country-browser.mjs blink gecko webkit --gpu --long`, run
[51210973190](https://github.com/this-rs/this-3d/actions/runs/51210973190)):

| | Chrome 159 | Firefox 162 | Safari 27.2 |
|---|---|---|---|
| the pass, told by the processor itself (4,096 frames) | 0.55 ms, 13.4 at most | no timer | no timer |
| drawing calls, on the main thread: median, 99th, most | 0.2, 2.5, 224 ms | under 1, 2, 342 ms | under 1, 1, 131 ms |
| a tick that publishes: median, 95th, most | 0.6, 2.9, 39 ms | 1, 2, 83 ms | 1, 3, 31 ms |
| a tick that does not: median, 95th, most | 0.3, 1.1, 14 ms | under 1, 1, 7 ms | under 1, 1, 17 ms |
| main thread held while sixteen big tiles come: by a worker, by itself | 1.4, 12 ms | 4, 11 ms | 1, 12 ms |
| memory of the processor held at most, by the ledger | 1.11 MB | 1.10 MB | 1.10 MB |
| rays where what is seen is not what is solid | 0 of 118,530 | 0 of 118,530 | 0 of 118,530 |
| holes, over 90 stops × 16 views | 0 (182 without skirts) | 0 (182) | 0 (182) |

The longest drawing call is the first one: it compiles. A pass is timed by
`EXT_disjoint_timer_query_webgl2`, which only Chrome gives; for the others the
bytes and the calls are known, not the time the processor took. A country of
flat colours over at most 196 tiles costs little to draw: these are the costs of
publishing it, not a budget for a scene.

What a tick costs, in the page (Chrome 158, software rasteriser, two cores):
0.3 ms while nothing comes, 0.5 to 0.8 ms and 6 ms at worst in twenty when
something is published.

### Two defects found and fixed in the residency by the first slice

Asking for a new revision of one cell could change the collision of others: it
took a loading slot from a cell that was arriving, and any cell that had to wait
made the farthest ones leave. New versions have a budget of their own since, and
only a new cell that finds no room retires a spare one.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 173` and `--issue 330` (some
need `CHROME_PATH`, some a native toolchain): each rule above has a defect that
breaks it and a named test that notices.

## Limits

- **Whoever outruns their files falls.** At 32 m/s over cells of 64 m with a
  reach of two, a tile has two seconds to come. Nothing here slows anyone down:
  `missing()` says where not to go.
- **One frame for a world**: see [a frame that moves](world-origin.md#limits).
- **A view changes level at once**, and light may break between two levels.
- **A cell of the view that fails is a hole in it** until its source changes.
