# A liquid resolved in every direction: waves that turn over, jets, drops, bubbles

`@this-rs/3d/free-surface` is a liquid and the gas over it in a box of cubic
cells, in two directions or three. Neither can be squeezed. The surface is
where it is, not one height above each point: a wave turns over, catches air and
throws drops; a jet leaves a slot; a bubble rises. It is part of
[#336](https://github.com/this-rs/this-3d/issues/336). For water that is much
wider than deep, [shallow water](shallow-water-2d.md) is far cheaper; for a thin
film on a plane, [film.md](film.md).

```js
import {createFreeSurface} from '@this-rs/3d/free-surface';

const tank = createFreeSurface({format: 'this.free-surface/1', nx: 48, ny: 32, nz: 24, cell: .01,
  liquid: {density: 1000, viscosity: 1e-3}, tension: .072, open: ['+y'],
  solids: [{from: [0, 0, 0], to: [48, 1, 24], through: {axis: 'y', openings: [{x: .3, y: .12, radius: .02}]}}],
  fill: cells});                                     // how much of each cell is liquid, i + nx (j + ny k)
const {volume, left, residual} = tank.advance(1 / 60);
tank.surface({closed: true});                        // triangles, a body that rays go into and out of
tank.pieces('gas');                                  // bubbles, the largest first
```

## Water Studio

[Water Studio](../web/examples/water-studio/index.html) shows a drop striking a pool
and a dam release in a 36 cm cube. From the repository root, build a standalone
file with Node 22 or newer and the web development dependencies installed.

```sh
cd web
npm ci
node examples/water-studio/offline.mjs
```

Open `web/build/WaterStudio.html` in a browser with WebGL 2 and
`DecompressionStream`. Drag or use the arrow keys to orbit. The slider moves
through samples taken 10 ms apart. Playback requests one sample every 100 ms.
The colour switch changes absorption and lighting while preserving the motion.
The default file holds 31 samples per experiment on 24³ grids. Pass `--high`
for 35 samples on 48³ and 44³ grids. Computing these frames can take minutes.

For live computation, run `python3 -m http.server 8030 --bind 127.0.0.1`
in `web/` and open <http://127.0.0.1:8030/examples/water-studio/>.
A worker advances the JavaScript solver and transfers each display frame
as bytes. All subsequent steps use the original double-precision state.
The renderer traces the half-filled surface through a Three.js 3D texture.
It smooths normals separately, follows up to five internal bounces and
estimates light on the floor from the uppermost surface under a vertical lamp.
Air gaps and extra interfaces beneath that surface are omitted in the floor lighting.

**PNG** saves a 1600 × 1000 render with four samples per pixel.
**3D** saves a SceneV2 file in metres, with the current camera and water tint.
The mesh comes from the displayed fractions. To fit the native 512 KiB limit,
the exporter averages overlapping cell volumes on successively coarser grids,
starting at up to 40³. It joins diagonal contacts on the export grid so that
each edge has two faces. This can change very thin sheets or small drops.
The saved mesh and studio lights are shared by Three.js and Rust. The native
tracer and the WebGL volume shader have different lighting and surface models.

Use `buildSceneV2` to load the JSON in Three.js. From the repository root
the Rust renderer can draw the file without a display server. Use a fresh
output path for each run.

```sh
cargo run --release -p this-3d-optics --example render -- scene.json 1280 800 output.ppm
node --test web/test/water-studio.test.mjs
node web/scripts/water-studio-browser.mjs
```

The browser check exercises a standalone clip and the live worker in Chromium.
Pass an HTML file as the last argument to check a particular standalone build.

## Contract

- **Every litre is somewhere.** `volume = initial + entered − left`, to round-off,
  whatever breaks. What a pressure that is not found to the last digit would
  make or lose, the surface makes up for.
- **Walls** are the sides of the box and blocks of cells, which may have holes of
  any shape through them, anywhere on the grid. They hold what touches them, or
  not (`slip`). A side may be `open` to the room, and two may be one (`wrap`).
- **`advance(seconds, {given})`** is one atomic step: it happens whole, or throws
  and leaves everything as it was. `given['-y'][i + nx * k]` is m³ of liquid that
  a face of the floor lets in, or drinks if it is less than nothing, evenly over
  the step. A face that does not find what it is to drink refuses the step; with
  `nearby` it has it from the nearest liquid. A room without an open side takes no
  more than it gives.
- **`wall(side)`** tells what stands against a side, face by face: how much of it
  is wet, what presses on it, and how much it can be asked for.
- **Bits.** Sums, products, quotients and square roots only. A checkpoint through
  JSON goes on to the last bit, on the same build.
- `speed()` is half of the last step ahead of `fraction()`: it is what the liquid
  is carried with next.

## How it goes

Each cell has a share of liquid, and the surface in it is a plane. What goes
through a face is what lies behind that plane, one axis after another (Weymouth
and Yue 2010): the liquid is moved as a solid would be, with no smearing. The
momentum goes with the mass that carries it, in the same slices: water a thousand
times as heavy as the air beside it does not stir it, nor is it slowed by it.

A step is of second order, in space and in time. First the speeds in the middle
of it are found, as they are if nothing pulls; they carry the liquid and its
momentum over the whole step; then weight and surface tension pull, viscosity
rubs (implicitly: a thick liquid does not shorten the step), and a pressure takes
out what would make volume. What pulls is given half for the step before and half
for the next, also when the next is longer: so a wave neither dies nor grows.

Weight and tension both act where the surface is, on the same faces as the
pressure that answers them: water at rest is at rest, and so is a drop. Where the
surface is and how it bends is read off the heights of the columns around; where
there are none, off a bowl fitted to the pieces of surface within two cells. What
is thinner than a cell has no surface of its own to speak of, and falls as a
whole.

The pressure is found by conjugate gradients led by ever larger cells: some ten
turns, whatever the size of the box. In all: no more than a part of a cell in a
step (`courant`), and no step longer than what a ripple of one cell takes.

## What is verified

`cd web && node --test test/free-surface.test.mjs` (16 tests, about 50 seconds).
The tables are from `node support/free-surface-study.mjs`.

| Property | Reference | Measured |
| --- | --- | --- |
| Rest: level, round blocks, through a hole, in three directions, along another axis | nothing moves; hydrostatic pressure | under 1.2e-8 m/s after a second; pressure within 6e-6 Pa of 667 |
| Volume, whatever breaks | what came less what went | within 1e-17 m³ of 4e-4 m³, with walls that give and drink, a hole and an open side |
| Two eddies that nothing slows | their energy | 0.10 % lost in a second on 32 × 32, 0.013 % on 64 × 64, whatever the step |
| A swell so high that its steps are not all as long | its energy | 0.4 % less after three periods on 48 × 48, and never more |
| A drop thrown in still air, 4 cells of radius | a stone; its own shape | within 0.08 of a cell over 24 cells; 4 % out of round without tension, 1.2 % with |
| A drop at rest, 6.4 and then 12.8 cells for its width | `σ/R` | 4.6 % and 1.3 % high; speeds under 1e-4 of `√(σ/ρD)` |
| A film down a wall that holds it, 12 cells | Nusselt | 0.24 % |
| A slice, in three directions | the same in two | 2e-11 |
| Its skin, closed | what the cells hold | watertight; a ball of 9 cells 0.7 % short |

**A standing wave** of 1 cm in a box 1 m by 1 m, half full, against two liquids
of those depths (`wave`):

| Cells a side | Period, off by | Height after 4 periods | Energy after 4 periods |
| --- | --- | --- | --- |
| 16 | 0.430 % | 0.9860 | 1.112 |
| 32 | 0.151 % | 0.9964 | 0.990 |
| 64 | 0.036 % | 0.9984 | 0.996 |
| 128 | 0.012 % | 0.9992 | 1.001 |

**A ripple** 1 cm long that its surface alone brings back, `ω² = σk³/ρ` over and
under a depth of half its length (`ripple`):

| Cells for its length | Period, off by | Height after 4 periods |
| --- | --- | --- |
| 8 | 8.3 % | 0.892 |
| 16 | 2.5 % | 0.964 |
| 32 | 0.83 % | 0.992 |
| 64 | 0.32 % | 0.995 |

**A wave that turns over.** 1 m long over half a metre of water, 9 cm high, so
steep that it breaks at once. The reference is the surface alone, moved by the
flow that a sheet of vortices on it makes, without cells and without air
(`web/support/overturning-wave.mjs`; it keeps its volume within 3e-7 and its
energy within 1e-6 up to 0.46 s, when the tongue is well over). The mean distance
between the two (`turning`):

| Cells a metre | 0.1 s | 0.2 s | 0.3 s | 0.4 s | 0.46 s |
| --- | --- | --- | --- | --- | --- |
| 32 | 0.38 mm | 1.20 mm | 2.62 mm | 3.76 mm | 3.44 mm |
| 64 | 0.18 mm | 0.50 mm | 0.99 mm | 1.65 mm | 1.60 mm |
| 128 | 0.11 mm | 0.30 mm | 0.49 mm | 1.15 mm | 1.22 mm |

What is left at 128 is not of the cells alone: here there is air over the water,
of a thousandth of its density, and there is none.

**It breaks** (`breaking`). The tongue comes down after 0.65 to 0.72 s, shuts a tube
of air in, throws drops. Energy over that of the water at rest:

| Cells a metre | Time | Energy, J/m | Air under water, cm² | Bubbles | Drops |
| --- | --- | --- | --- | --- | --- |
| 64 | 0.6 s | 45.9 | 0.0 | 0 | 1 |
| 64 | 1.0 s | 27.4 | 6.6 | 4 | 3 |
| 64 | 1.4 s | 17.9 | 24.0 | 6 | 0 |
| 64 | 2.0 s | 13.0 | 9.4 | 6 | 0 |
| 128 | 0.6 s | 46.3 | 0.0 | 0 | 0 |
| 128 | 1.0 s | 35.0 | 0.4 | 13 | 17 |
| 128 | 1.4 s | 22.6 | 36.8 | 26 | 5 |
| 128 | 2.0 s | 15.0 | 39.2 | 26 | 3 |

How much is lost holds from one grid to the other within 2 J/m at the end; how
many bubbles and drops there are, and how large, does not.

**A bore.** Water 25 cm deep pushed into 10 cm that stands still, as fast as
Bélanger asks (`bore`). Behind it the water should be 25 cm deep; the roller is
what runs down its face faster than it goes; both in depths of the still water:

| Cells for the still water | Height behind / Bélanger | Roller, h₁² | Air under water, h₁² |
| --- | --- | --- | --- |
| 8 | 1.017 | 1.21 | 0.98 |
| 16 | 1.018 | 1.00 | 1.19 |

[Shallow water](shallow-water-2d.md) makes a step of it, four cells wide.

**A bubble that rises**, 0.5 m wide in a liquid ten times as heavy: the first case
of Hysing and others (2009), on which three codes agree: 0.2417 m/s at the most,
at 0.921 s; its middle at 1.0813 m after 3 s (`bubble`):

| Cells across the box | Fastest, m/s | When, s | Middle after 3 s, m |
| --- | --- | --- | --- |
| 20 | 0.2408 | 0.92 | 1.0807 |
| 40 | 0.2416 | 0.92 | 1.0795 |
| 80 | 0.2417 | 0.92 | 1.0806 |

**Out of a slot, under pressure.** A jet narrows after its slot: von Mises has
0.6444 of it for a slot half as wide as the channel, 0.6186 for a quarter
(`slot`):

| Cells for half the slot | Half | A quarter |
| --- | --- | --- |
| 4 | 0.8220 | 0.8025 |
| 8 | 0.7358 | 0.7175 |
| 16 | 0.6866 | 0.6620 |
| 32 | 0.6687 | 0.6387 |

**Out of a round hole in the floor**, 4 cm wide in a tank of 10 cm, under its own
weight, while the water falls from 6.5 to 5 cm (`hole`):

| Cells for the radius | `Q / (A √(2gH))` |
| --- | --- |
| 4 | 0.815 |
| 6 | 0.758 |
| 8 | 0.722 |

Both go down at first order: the lip is a wall one cell thick, and holds the jet
as wide as itself for that long. The last two of each go on to 0.651, 0.615 and
0.61; a sharp round hole is known to let 0.61 of it through. For an opening of a
few cells, take the discharge from a law and give it to a wall.

**What it costs**, one core of the machine these tables were made on:

| Scene | Cells | ms a step |
| --- | --- | --- |
| The wave as it breaks | 32² | 1.8 |
| The wave as it breaks | 64² | 8.0 |
| The wave as it breaks | 128² | 40 |
| A block of water that falls apart | 32³ | 102 |

For rollback, the first call to `advance` reserves nine double-precision
fields in 3D and seven in 2D. Further calls copy into those same buffers.
For a 24 × 16 × 12 tank, the four guard cells on each side bring each
field to 32 × 24 × 20 doubles. Reusing the nine fields avoids 1,105,920
bytes of fresh allocations per subsequent step. The buffers stay resident
for the lifetime of the tank.

## In a network

[`tankSide`](liquid-sides.md) puts one in a coupling network: a film falls over the
edge of its tray into the tank, whose floor is porous.

## Limits

- **What is thinner than a cell** is not resolved: a sheet of water tears when it
  is about one cell thick, so the size of the smallest drops and bubbles is that
  of the cells, and their number changes with it. A film on a wall wants
  [film.md](film.md).
- **No contact angle.** The surface meets every wall at a right angle.
- **No model of turbulence.** What is smaller than a cell is lost to the scheme.
- **Gas does not give way.** A bubble keeps its volume whatever presses on it, and
  a shut box that is filled wants an open side.
- **A thin lip** is first order, see the slot and the hole.
- **Small drops with a strong tension** in three directions are stirred by it:
  0.5 % of `√(σ/ρR)` with 7 cells of radius, 2 to 7 % with 5.
- Gas that is squeezed out from between two waters is fast, and what is fastest
  sets the step: the shortest one of a breaking wave is a quarter of most.
- Walls stand still, and are made of whole cells but for the holes through them.
- A ripple wants 16 cells or more to run right.

