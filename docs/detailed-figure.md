# A detailed figure, edited while its world runs

`web/examples/detailed-figure`: a head of 2,006 triangles stands four times in a world, one
of them falling. Sixty-eight strokes give it curls, a brow and two horns, at 12,552,
50,208 and 200,832 triangles, while the world goes on. The page is only ever handed
finished assets; the scene says `asset: 'figure'` and nothing more.

```sh
bash scripts/build-mesh-authoring.sh     # the editor, in WebAssembly
cd web && python3 -m http.server         # then /examples/detailed-figure/index.html: press on a figure to sculpt it
node scripts/detailed-figure-browser.mjs blink gecko webkit [--gpu] [--native=PATH]
```

## The way there

1. **A source of its own.** The head is a list of points and triangles that no scene sees
   (`start.mjs`). `remesh` gives it triangles of one size, 3,138, so that a brush finds as
   many points everywhere.
2. **A workshop in a Worker** (`workshop.mjs`) has the Rust editor in WebAssembly, the
   strokes ([`createSculpt`](mesh-authoring.md#strokes-several-levels-at-once-a-way-back-and-a-journal))
   and the cook. Two levels are edited; the third is made at the end, out of the journal.
3. **A revision of the asset** goes to the page as GLB bytes and their SHA-256. The
   catalogue admits them, [`createAssetRevisions`](asset-revisions.md) decodes them and
   puts them under every node that has the figure, between two ticks.
4. **Levels by distance.** The hero shows 200,832 triangles from close by, in six assets
   for no GLB may have more than 160,000, then 50,208, then 12,552
   (`createAssetLod`). While it does, the three others stand at 12,552.

| | Triangles | GLB |
| --- | --- | --- |
| Where it starts from | 2,006 | 37 kB |
| From afar | 12,552 | 227 kB |
| From nearer; what is edited, on four nodes | 50,208 | 905 kB |
| From close by | 200,832 | 3.7 MB in six parts |
| What the documents say of all this | | 1.5 kB for the scene, 0.8 kB for the levels |

An asset may have 160,000 triangles and a scene 320,000: they were not raised. A scene is held
to its ceiling by its document, and what a page puts in it beside that is for the page to add:
this one has 238,500 in view with its finest hero. With the three others as they were edited
there would be 351,468, which it refuses before anything is changed (`levels`, in `stage.mjs`).

## What is checked

In Chrome, Firefox and WebKit, by the page's own pixels, from eight sides for the third
and the fourth:

- **Undo and redo.** The last stroke is taken back: the very bytes of the revision before,
  and another picture; made again, the bytes and the picture of after, to the last one.
  The journal, 7.8 kB, gives both levels again to the byte.
- **The world does not know.** Its checkpoint after some four thousand ticks is that of a
  world that nobody looked at and that never saw a revision. What falls rests on its box.
- **Another outline, another relief.** 6 to 10 % more pixels covered than before, and 15 to
  30 % of those that were covered lit otherwise by more than 8 bytes of 255.
- **No hole and no seam.** The six parts cover the same pixels, to the last one, as the
  editor's own points and triangles drawn in one piece without the cook, and are lit as
  they are to a byte. The 2,612 points that two parts share have one normal each.
  Drawn as large, the medium level covers all but 0.5 % of the same pixels, and the far one
  all but 1.6 %.
- **One picture.** The finest level by the tracer in WebAssembly, by its shader and by
  Three with its light [`traced`](same-picture.md): the same to a byte. By Three's own
  materials, one pixel in a thousand is out, where the map of its shadow lets light
  through next to what shades it. A [Leptos view](../crates/leptos/README.md#bodies-by-reference)
  draws it by its three backends from the same six assets.
- **What is refused costs nothing.** A cut that would go beyond the budget, a shape of a
  billion facets, a GLB that says it holds a gigabyte are turned away before that memory
  is asked for (`crates/mesh-edit/tests/allocation.rs`, `web/test/assets.test.mjs`).

## What it costs

Everything above and below was run on 2026-12-24 on an Apple M1 (a Mac that GitHub hosts,
`macos-26`, a virtual machine of three cores and 7 GB that hands its drawing to the chip
of its host), the editor and the tracer in WebAssembly. A 960 × 540 picture with shadows,
600 frames each time; milliseconds.

| | Chrome 159 | Firefox 162 | Safari 27.2 |
| --- | --- | --- | --- |
| **From a frame to the next: middle, 95th and 99th in a hundred** | | | |
| Four heads of 2,006 triangles | 17, 18, 42 | 17, 18, 27 | 17, 18, 19 |
| while they are edited, 50,208 each | 17, 20, 43 | 17, 18, 19 | 17, 33, 59 |
| The hero at 200,832, three at 50,208 | 17, 18, 34 | 17, 18, 26 | 17, 18, 35 |
| The hero at 12,552 | 17, 18, 20 | 17, 18, 25 | 33, 35, 37 |
| **Work of the page in it, 95th**: at first, edited, 200,832 | 1.5, 1.4, 1.1 | 2, 2, 2 | 1, 1, 1 |
| **Of the graphics processor, middle**: the same three | 2.6, 3.9, 4.4 | not told | not told |
| **In the Worker**: a stroke, on two levels | 277 | 208 | 152 |
| six strokes, cooked, admitted and shown | 1,635 | 1,266 | 990 |
| the finest level out of the journal; its cook | 1,762; 274 | 1,606; 307 | 2,049; 658 |

| Megabytes: at first, edited, with the finest level | Chrome 159 | Firefox 162 | Safari 27.2 |
| --- | --- | --- | --- |
| Buffers that WebGL was given | 0.1, 7.2, 11 | the same | the same |
| Heap of the page | 20, 40, 62 | not told | not told |
| WebAssembly of the editor, in its Worker | 1.2, 45, 175 | the same | the same |
| All the processes of the browser, at the most | 962, 1,210, 1,245 | 2,100, 2,415, 2,578 | not seen |

- The world and the picture keep their pace while the figure is edited: what is long is in
  the Worker. Safari hands out half of its frames for a while, with a millisecond of work
  in each.
- A stroke is long for what it does. The editor reads and writes a whole mesh as text
  each time: 3 MB each way for the medium level.
- **The same bytes everywhere.** The three levels have the same SHA-256 from the
  WebAssembly of these three browsers and from the native editor on a Xeon under Linux.

On that Xeon, without a graphics processor (llvmpipe), a frame takes 100 ms with the heads
of 2,006 triangles, 350 while they are edited, 400 with the finest one.

## Limits

- Still figures. One that has a skeleton, shapes and clips goes the same way, with
  [more to carry](moving-figure.md).
- A stroke moves points and makes none: a horn drawn out of a head stretches its
  triangles. Cut finer where that shows, or `remesh` and start another source.
- A journal is of one source to the last bit. Keep the source with it: `remesh` on another
  machine may give other triangles.
- The four nodes have four copies of the asset, so that a host may change one of them. A
  scene that is mounted from what `prepareSceneAssets` decoded holds one.
