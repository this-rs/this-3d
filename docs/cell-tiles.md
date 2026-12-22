# Tiles of ground as files, read and decoded off the main thread

Three small modules bring an open country from a disk or a server to the world
and to the screen. None knows the others' business, and each can be replaced.

| | |
|---|---|
| `@this-rs/3d/cell-tiles` | the file of a tile: `encodeTile`, `decodeTile`; and what a view needs of it: `tileMesh`, `tileIndex`, `skirtOf` |
| `@this-rs/3d/cell-loader`, `…/cell-loader/node` | reads files in workers, again when the network failed |
| `@this-rs/3d/cell-three` | puts tiles in a Three scene |

```js
const loader = createCellLoader({urlOf: ([i, j], {level}) => `/country/${i}_${j}_${level}.t3d`});
const stage = createTileStage({parent: scene, material: grass});
const streams = createCellStreams({cellSize: 64, recentre: {beyond: 256},
  ground: {loadRadius: 2, maxResident: 60, async prepare(cell, {signal}) {
    const {tile} = await loader.load(cell, {signal, heights: true, priority: 'high'});
    return {spawn: {like: 'tile', surface: {kind: 'heights', cells: tile.cells, size: tile.size, apron: tile.apron, heights: tile.heights}},
      bytes: {ram: groundBytes(tile)}, dispose() {}};
  }},
  view: {...stage, levels: [1, 3, 6], maxResident: 225, maxLoading: 12, maxReplacing: 6, maxBytes: {gpu: 32e6},
    prepare: async (cell, {signal, level}) => stage.visual(cell, await loader.load(cell, {signal, level, mesh: true}), {level})}});

// once a tick
streams.follow(world, ['rover']);
streams.pump();
streams.step(world, intents);
```

`like: 'tile'` is a body of the document with `activation: 'streamed'` and a
surface for its shape: every piece of ground is [a copy of it with its own
heights](world-host-spawn.md#streamed-fixed-bodies). What the streams do with all
this is told in [cell publication](cell-publication.md).

## The file

Forty bytes, then the heights.

| Byte | |
|---|---|
| 0 | `T3DT`, then a version, 1, and the apron, a byte each |
| 6 | cells along x and along z, 16 bits each; two bytes of nothing |
| 12 | metres along x and along z, the quantum, 32-bit floats; the base, a 32-bit integer |
| 28 | the skirt, a 32-bit float; bytes of what follows; a checksum of all the rest |
| 40 | the heights, x by x, z by z |

A height is a whole number of quanta (1/128 m unless you say), **counted from
the same zero in every tile**. Two tiles that share a border round the same
number the same way: they agree there to the last bit, whatever made them. Each
height is written as what it differs from the plane of its three neighbours,
in blocks of 64 that each say how many bits they use (Rice codes). It takes no
library to read: forty lines in JavaScript, as many in the native runner.

| 64 × 64 cells and an apron of one | |
|---|---|
| as 32-bit floats | 17,956 bytes |
| the hills of the tests | 1,500 to 3,000 bytes |
| a slope, a plain | 1,800, 650 bytes |
| noise of 3 km | 11,200 bytes |

A file cut short, with one bit changed anywhere, or of another kind is refused
whole, with its reason.

**Levels.** Write one file for each level, each read off the country itself at
its own spacing, so that its apron is one of its own cells. `skirtOf(finest,
steps)` is the widest gap between any two of these levels along the border of
the tile; give it to every level as `skirt`.

## What a view draws

`tileMesh(tile)` gives one vertex for each height, about the middle of the
tile, with normals taken across the border when there is an apron.
`tileIndex(cells)` gives the triangles, the same for every tile of so many
cells, and **the same that the world collides with**: at the finest level what
is seen is what is solid.

Where two levels meet, the border of one is a broken line and the border of the
other a shorter one. The skirt hangs from every border as far as the widest gap
between them and a twentieth of a cell more, facing out: no light comes through.

## The loader

- **In a worker.** Reading, decoding and building the mesh happen there. The
  arrays are handed over, not copied. `workers: 0` does it all where the loader
  is. A cell always goes to the same worker, which holds the last files it read
  (`maxCached`, 4 MB): the ground and the view of a cell read it once.
- **Given up at once.** Abort the signal and the promise is rejected, the
  request is dropped on the wire, and what comes all the same is thrown away.
- **Again, when that may help.** No answer, 5xx, 408, 429 or a damaged file are
  tried `retries` more times (2), after 250 ms and twice as long each time,
  past the cache of the browser. A 404 is told at once.
- **A worker that dies** takes what it was doing with it; the next request
  starts another.
- In Node, `@this-rs/3d/cell-loader/node` does the same in a thread, and reads
  `file:` addresses from the disk.

## The scene

`createTileStage({parent, material})` is a [view](cell-publication.md#the-view)
as it stands. Tiles of the same cells share one list of triangles, a third of
what a tile would take otherwise. Three frees such a list with the first
geometry that goes, under those that still draw with it; here only the last that
was drawn takes it along. And a tile is drawn once when it comes, wherever the
camera looks: it takes its memory then, not in the frame in which one turns
round.

## Memory, in bytes

`stats()` of the streams counts bytes by kind of memory, for what each version
says it takes, and `maxBytes` holds them to a budget.

- **On the graphics processor**: what is said is what WebGL was given, at each
  frame of a journey in three browsers, by counting every buffer made, filled
  and deleted.
- **In main memory**: `groundBytes(tile)` and `stage.visual().bytes.ram` count
  the heights as the world keeps them, the engine's own copy, the vertices that
  Three keeps, and the objects around each. Against `process.memoryUsage()` and
  the memory of the engine, for 441 tiles of ground and 841 of a view:

| Cells | Said | Taken: arrays | objects | engine |
|---|---|---|---|---|
| 16 | 10.1 MB | 2.8 MB | 5.8 to 6.6 MB | 1.2 MB |
| 32 | 18.4 MB | 9.1 MB | 5.8 to 6.6 MB | 3.1 MB |
| 64 | 49.3 MB | 32.9 MB | 5.8 to 6.2 MB | 10.4 MB |

  The arrays are told to a hundredth, the whole to a tenth. After ten more
  countries the arrays are the same and the engine has asked for three pages
  more. `cd web && node --test test/cell-memory.test.mjs`.

A tile of 32 × 32 cells is 21 KB of main memory as ground. It was 50 KB: the
world kept the heights of each birth a second time as plain numbers.

## Measured

What a file costs, from the disk, one after the other, in a worker thread
(`node scripts/cell-cost.mjs`, Intel Xeon at 2.10 GHz, two cores, Node 22):

| Cells | File | Waited for | of which decoded, meshed |
|---|---|---|---|
| 32 | 0.7 KB | 0.8 ms | 0.15, 0.15 ms |
| 64 | 1.5 KB | 1.2 ms | 0.3, 0.4 ms |
| 128 | 3.8 KB | 3.2 ms | 1.1, 1.5 ms |

In a page, 32 cells and coarser, from a server twelve milliseconds away, on the
same machine (`node scripts/open-country-browser.mjs`):

| | Waited for | Decoded | Meshed |
|---|---|---|---|
| Chrome 158 | 34 to 36 ms | 0.15 ms | 0.07 ms |
| Firefox 162 | 37 to 41 ms | 0.07 ms | 0.05 ms |
| WebKitGTK 2.52 | 33 to 37 ms | 0.1 ms | 0.13 ms |

## Limits

- **One height for a place.** No cave, no overhang, no hole: those are bodies
  of their own, streamed beside the tiles.
- **Light may break where levels meet.** Each level has the normals of its own
  spacing; two neighbours of one level agree, two of different levels nearly.
- **A cell changes level at once.** There is no blend between the two.
- **No texture is streamed.** A material is yours, one for all or chosen for
  each tile; what a texture takes is not counted.
- **A page needs module workers** and WebGL 2. With a policy that forbids
  workers, `workers: 0`.
