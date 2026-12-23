# Fields of heights: one ground out of many tiles

A grid of heights is the light way to have ground. For the same shape:

| Cells of a tile | | Laid in | Kept in a checkpoint |
|---|---|---|---|
| 32 × 32 | heights | 0.7 ms | 6.6 KB |
| | triangles | 7.3 ms | 284 KB |
| 64 × 64 | heights | 0.7 ms | 23 KB |
| | triangles | 12.9 ms | 1.1 MB |
| 128 × 128 | heights | 2.2 ms | 84 KB |
| | triangles | 55 ms | 4.5 MB |

(`node scripts/cell-cost.mjs`: the step in which a tile is born, less an empty
one. Intel Xeon at 2.10 GHz, Node 22.)

Only heights are light enough to be [laid while a game runs](cell-publication.md).
Four things were wrong with them. All four were in the engine before, on
terrain tiles and on surfaces; the first three come from the backend, Rapier
0.36, and are the same without this package.

## What was wrong, and what holds now

**Fields side by side were not one ground.** Each field takes its own border
for an edge that stands out, and throws what comes at it. A ball that rolled
over the border of two level tiles at 10 m/s or more was thrown up to 8 m
high; a capsule and a drum up to 13 m. Before each step, a solid near a field
whose centre is not over it is now looked at here (`web/src/height-fields.js`,
`crates/native-world/src/fields.rs`): the field keeps the pair when the way of
the solid goes through the field, or when what is nearest to it is not on the
border. Any other pair could only meet the border, and is left out of the step.

**A ray fell between two cells.** Of 4,000 vertical rays within a micrometre of
a line of the grid, 410 found nothing under them. An actor or a wheel that
looks for its ground on whole coordinates falls through. Rays at a field are
cast here, cell by cell, each with its two triangles.

**A fast cylinder went through.** A drum at 46 m/s or more could pass a field
in one step. Cylinders are now held on fields as they were
[on triangles](physics-velocity-limit.md#over-the-inner-edges-of-a-sheet).

**A terrain tile kept its inner edges.** `addTerrainTile` did not ask the
backend to leave them out, as surfaces do: a ball at 24 m/s hopped by 18 cm on
level ground.

## An apron: heights that go on

A tile can know a little of its neighbours. With `apron: n`, `heights` go on
for `n` more cells on every side:

```js
{kind: 'heights', cells: [32, 32], size: [64, 64], apron: 1, heights}   // (32 + 1 + 2) × (32 + 1 + 2) of them
```

What is over the tile is then held by this tile alone, across its border too,
and the neighbours leave it. Over ground cut in tiles, a body then goes where it
goes over the whole, or nearly. Of eighteen throws of each solid over hills,
bowls and ridges, at 12, 30 and 60 m/s, those that end within 5 cm of where
they end over one field:

| | sphere | capsule | log | wheel | drum | two in one |
|---|---|---|---|---|---|---|
| with an apron | 100 % | 100 % | 100 % | 72 % | 78 % | 94 % |
| without | 78 % | 67 % | 78 % | 61 % | 61 % | 78 % |

The apron is also what [normals](cell-tiles.md) are made of, so that light does
not break at a border. One cell is enough for that; a solid that reaches more
than a cell beyond the tile needs more, up to eight.

Neighbours must say the same heights where they meet. The [file of a
tile](cell-tiles.md) sees to it by counting in whole quanta from one zero.

## Measured

`cd web && node --test test/height-fields.test.mjs test/streamed-surfaces.test.mjs`

- Seven solids over 182 borders at 1.5 to 120 m/s: none is thrown.
- 30,000 rays within a millimetre of a line of the grid, straight down or along
  it: each meets the ground at its height.
- Something dropped on a border is held by the tile it comes to, and past the
  last tile there is nothing. A tile replaced under what rolls holds it on.
- Turned or tilted, a field does the same.

What it costs: 240 bodies of every shape rolling over 25 tiles take 3.0 ms a
step with an apron, 3.6 ms without, 2.2 ms over one sheet of triangles.

## Limits

- **A drum on its end may still catch** at a border between tiles that have no
  apron.
- **What lands on an edge tumbles**, and the last bit of a number says how: a
  wheel or a drum thrown at 60 m/s may end elsewhere than over one field.
- **A field is thin.** What is put under it falls.
- **256 cells a side**, heights within 1,000 m of the middle of the tile.
