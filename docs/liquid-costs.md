# What liquids cost, on machines that are named

Two machines, and nothing extrapolated from them:

- an **Apple M1**: a Mac that GitHub hosts (`macos-26`, a virtual machine of three
  cores and 7 GB that hands its drawing to the chip of its host), Node 24.24;
- an **Intel Xeon at 2.1 GHz**: two cores of a server, Node 22.23, no graphics
  processor.

Both ran the same programs on 2026-12-23. Milliseconds, the middle one of the
repeats and, after it, the 95th in a hundred. One core each time.

## To work a liquid out

`cargo run --release -p this-3d-liquid --example liquid_cost` in Rust, `node
web/scripts/liquid-cost.mjs` in JavaScript, each solver in the middle of its own
scene. The second column is the time of that scene that is worked out meanwhile.

| | Cells | Goes on by | Rust, M1 | Rust, Xeon | JavaScript, M1 | JavaScript, Xeon |
| --- | --- | --- | --- | --- | --- | --- |
| [Tray](tray-recipe.md), as it was first built | 24 × 12 | 100 ms | 0.007 | 0.007 | 0.01 | 0.02 |
| | 48 × 24 | 100 ms | 0.016 | 0.018 | 0.05 | 0.06 |
| Tray over a porous slab | 24 × 12 × 8 | 100 ms | 0.18, 0.31 | 0.22, 0.48 | 0.33, 0.72 | 0.47, 4.1 |
| | 48 × 24 × 16 | 100 ms | 1.7, 11 | 2.1, 15 | 3.8, 26 | 5.8, 76 |
| its [film](film.md) alone | 48 × 24 | 100 ms | 0.36 | 0.44 | 0.80 | 1.1 |
| its [slab](porous-medium.md) alone | 48 × 24 × 16 | 100 ms | 0.71, 5.4 | 1.4, 10 | 1.7, 4.0 | 2.3, 5.7 |
| the [mesh](film-scene.md) of its film | 48 × 24 | | 0.05 | 0.06 | 0.39 | 0.77 |
| [Basin](shallow-water-2d.md), second order | 64 × 64 | 17 ms | | | 2.2 | 5.4 |
| [Free surface](free-surface.md) | 64 × 64 | 4 ms | | | 21, 46 | 23, 54 |
| | 128 × 128 | 4 ms | | | 175, 271 | 233, 417 |
| | 32 × 32 × 32 | 4 ms | | | 154, 182 | 198, 212 |
| the skin of the last | | | | | 13, 146 | 14, 30 |
| [Tank](liquid-sides.md) | 6 × 6 × 12 | 100 ms | | | 34, 56 | 49, 68 |

Trays, films, slabs, basins and tanks of that size go faster than their own time, by
two for the tank and by twenty or more for a tray. A free surface is five to sixty
times slower than its own: it is worked out ahead and played back. Some ticks take far
longer than the middle one: the solver then goes by shorter steps.

## To draw it

A frame of the scenes of [clear-bodies.md](clear-bodies.md), as `mountSceneV2`
draws them with one thickness for a whole body (`light: 'screen'`, the default), with
the light followed through each pixel (`'followed'`) or through the document itself
(`'traced'`): `node web/scripts/liquid-light-browser.mjs --gpu --cost`. Until the
picture is there, by the page's clock; and what the graphics processor says of itself,
which only Chrome tells.

| On the Apple M1, 2026-12-24 | Pixels | Chrome 159: frame, graphics | Firefox 162 | Safari 27.2 |
| --- | --- | --- | --- | --- |
| Ripples that fill the picture, one thickness | 1080 × 720 | 9.0, 5.5 | 12 | 8 |
| the same, followed | | 15, 9.9 | 20 | 16 |
| the same and rough, 16 facets a pixel | | 71, 65 | 76 | 68 |
| the smooth ones, `traced` | | 242, 237 | 426 | 229 |
| A ball, a block and a rod of glass, one thickness | 1440 × 720 | 9.7, 6.4 | 14 | 8 |
| the same, followed | | 16, 12 | 24 | 15 |
| and the light that they gather on the floor | | 16, 12 | 22 | 15 |
| and one of them moves: its light is followed anew | | 61, 57 | 66 | 64 |
| All of it `traced`, at rest; one of them moves | | 166, 162; 215, 210 | 315; 370 | 167; 222 |

A page tells the graphics processor a frame in 0.4 to 7 ms. On that chip the light that
is followed costs twice the approximation, and a picture of that size takes 15 to 24 ms:
40 to 65 of them a second. Rough liquids, bodies that move and gather light, and rays
[through the whole document](same-picture.md) are for pictures that one waits for.

Without a graphics processor (the Xeon, llvmpipe), the same frames take 200 ms with
one thickness and 560 followed; 4.0 s rough; 240, 780 and 880 ms for the glass, 5.8 s
as it moves, on 2026-12-23.

## Limits

- One chip that draws, in a virtual machine that shares it: no phone, no discrete
  card, no telling of what else its host did meanwhile.
- No memory is measured here, and no energy.
- The solvers use one core, and no graphics processor.
