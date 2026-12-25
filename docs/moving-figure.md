# A figure that moves, edited while it looks about

`web/examples/moving-figure`: a bust with a neck, a head and two ears that move, cheeks that
blow out and brows that go up, stands four times in a world, one of them falling. While it
looks about, sixty-eight strokes give it curls, a brow and two horns. Each file takes the
place of the one before between two ticks, and the figure goes on in the same movement.

```sh
bash scripts/build-mesh-authoring.sh     # the editor, in WebAssembly
cd web && python3 -m http.server         # then /examples/moving-figure/index.html: press on a figure to sculpt it
node scripts/moving-figure-browser.mjs blink gecko webkit [--gpu] [--native=PATH]
```

It is [the detailed figure](detailed-figure.md) again: the same workshop, the same strokes
and the same journal. This page is about what a figure that moves has more.

## The way there

```js
import {cookFigureGlb, openFigure} from '@this-rs/3d/figure-asset';
import {createSculpt} from '@this-rs/3d/sculpt';
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';

const figure = openFigure(bytes), [body] = figure.bodies;                          // a GLB of the catalogue, taken apart
const sculpt = await createSculpt(body, {edit, levels: [1], cook: mesh => figure.with({[body.name]: mesh}).bytes});
await sculpt.stroke(brush); const [{bytes: next, sha256}] = await sculpt.cook(0);  // a file again, that moves as before

const view = createAssetRevisions(built, scene, {assetCatalog, animators: {hero: animator}});
await view.stage(nextCatalog); view.commit(world.tick);                            // the animator goes on, on the other one
```

1. **Taken apart.** `openFigure` gives the surface as the editor takes it: one point for what
   a file has two or three times, for a seam of its texture or another material, with the
   weights of its bones as groups of their names and the way that each shape moves it. What
   moves the figure, its nodes, its bones at rest and its clips, never leaves the file: it
   goes from one to the next byte for byte.
2. **Cut, stroked, made coarser.** Where the editor makes points, what they carry is made by
   the same rule as their place: a surface that is smoothed has smooth weights. Where it
   makes others altogether (`decimate`, `remesh`), `{op: 'transfer'}` gives each what the
   nearest place of the surface before had, among the faces that look the same way: two
   fingers that touch do not trade their bones.
3. **Put together.** A GLB of the catalogue tells a point four bones at the most: the four
   that weigh the most, one together, and `report.weightLeftOut` says what that cost.
4. **Shown.** A revision that would not stand as the one before does, at each moment of each
   clip, is refused by the first thing that is not the same, before anything is decoded.
   One that does takes its place as it stands, and its animator goes on: the same tick of the
   same clip, or the same part of the same fade.
5. **Levels.** The finest is cut twice and stroked; the two others are the finest made
   coarser. One animator plays them all: `prepare(root, clips)`, then `moveTo(it)`.

| | Triangles | GLB |
| --- | --- | --- |
| Where it starts from | 3,138 | 136 kB |
| What is stroked, on four nodes | 12,552 | 515 kB |
| From close by | 50,208 | 2.0 MB |
| From 5 m on; from 10 m on | 12,000; 3,000 | 492; 130 kB |
| The journal of the sixty-eight strokes | | 7.8 kB |

## What is checked

In Chrome, Firefox and WebKit, by the page's own pixels:

- **It goes on.** Thirteen files are shown on four nodes while it looks about, each at a later
  tick of a world that does not stop. At three moments of the clip the file of before is put
  back: the picture is that of before, to the last pixel, and that of a page whose figure
  nobody ever touched; with the new file, 55,000 pixels of it are others.
- **The world does not know.** Its checkpoint is that of a world that nobody looked at.
- **No part comes open.** Skin and collar are two parts of one surface that the neck bends. At
  seven moments, from four sides, they cover the same pixels as that surface drawn in one
  piece, to the last one, and are lit as it is to a byte. Cut and stroked apart, the same two
  parts show a gap in each of the 28 pictures.
- **One outline from level to level**, within a pixel of the page where a level takes over
  (540 high, 36 degrees of view). That rule was written before the first picture:

| | Seen from | A pixel there | The furthest that its outline is off, in 28 pictures |
| --- | --- | --- | --- |
| 12,000 triangles | 5 m | 6.0 mm | 4.3 mm |
| 3,000 triangles | 10 m | 12.0 mm | 11.0 mm |

- **A press is a stroke on the still figure.** Pressed where a cheek is at that moment, it is
  told where that is in the file (`still`, in `play.mjs`), and the pull is turned back with it.
- **The same bytes everywhere**, for the five files, from the WebAssembly of each browser and
  from the native editor.

In Node, against a tube whose skin is a formula (`web/support/bent-tube.mjs`):

- cut finer, its points go where the formula has them, four times nearer for rows twice as
  close; its seams stay closed however it bends;
- replaced in the middle of a clip, of a fade or of a [graph](pose-graph.md), each bone and
  each shape stands as in a figure that nobody touched, at every tick after;
- another rest, another parent, a clip that is longer or goes elsewhere, a level that does not
  move as the figure does: each is refused by its name.

`cd web && node --test test/figure-asset.test.mjs test/figure-revisions.test.mjs test/moving-figure.test.mjs`,
and `cargo test -p this-3d-mesh-edit --test attributes` for the editor.

## What the first trials found

- **A level that is only cut less is not the same figure.** Stroked in the same places with
  12,552 triangles, its horns end 30 mm from where those of the finest do, five times what
  the rule allows. So the coarser levels are made out of the finest one.
- **The editor did not read its own numbers.** Its reader was off by one in the last digit of
  some, and a journal made a file whose bones were told in another order. It reads what it
  wrote, now, to the bit; a file by its journal is that of its strokes to the byte.

## Limits

- One mesh goes with one skeleton. Tangents, a second set of texture coordinates, or colours
  that change across an edge do not follow an edit: `openFigure` refuses them by name, or
  leaves them out if it is told to.
- `transfer` knows places, not what they are: two surfaces that lie on one another and look
  the same way, a sleeve on an arm, may trade their bones. Edit them as two bodies.
- A stroke is made on the figure at rest. What a shape does to a pull is not undone: on a
  cheek that is blown out, it goes the way that the bones have it.
- The solid of the figure is the one that its document declares, a box here: no edit changes
  it, and none of its movements does.
- Bones, clips and shapes are those of the file: they are not edited here.
