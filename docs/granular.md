# Grains, and bodies on them: heaps, slides, tracks, wheels in sand

`@this-rs/3d/granular` is a layer of dry grains over a bed: sand, gravel, corn, snow that
does not stick. It is poured, dug, heaps up, slides and comes to rest.
`@this-rs/3d/soft-ground` puts the bodies of a [World](world-architecture.md) on such a layer:
they sink until it bears them, leave their mark, push up a rim, plough, roll, and are pushed
along by what slides against them. `@this-rs/3d/ground-skin` is its surface as numbers, for
whoever draws. All three are optional: nobody who does not import them has any of it.

```js
import {createGranularLayer} from '@this-rs/3d/granular';

const sand = createGranularLayer({nx: 64, nz: 64, dx: .05, depth: .3, friction: .6});   // rests at 31°
sand.advance(1 / 60, {exchange: [{cell: 2080, volume: 1e-4}]});     // m³ poured in a cell; less than nothing digs
const {depth} = sand.state();
```

```js
import {createSoftGround} from '@this-rs/3d/soft-ground';

const ground = createSoftGround(world, {nx: 96, nz: 64, dx: .03, depth: .3, friction: .6,
  density: 1600, bearing: 40, grip: .5, packing: .4, origin: [-1.4, 0, -1]});
const {receipt, bodies} = ground.step(commands, {wrenches});        // instead of world.step
bodies.crate.force; bodies.crate.depth;                             // N, m
```

`web/examples/sandbox` has a spout, a wheel, a ball and a crate in a box of sand.

## Contract

- **Every grain is somewhere.** What there was, and what was poured, is what there is, what fell
  over an `open` side, what was dug and what was `packed()` closer, to round-off.
- **What rests is at rest**, to the last bit, and costs nothing: a layer that does not move is not
  worked on, and neither is the part of one that does not. A heap comes to rest by itself.
- **`step` and `advance` happen whole, or not at all.** A World that refuses a command leaves
  its ground as it was.
- **Bits.** Sums, products, quotients and square roots only: Node, Chrome, Firefox and Safari
  find the same ones. A checkpoint goes through JSON and on to the last bit, on the same
  build; that of a ground goes with one of its World at the same tick.
- **Only one steps a World.** Ropes and cloth have [a World of their own](lattice-world.md). Who wants
  both builds a [network](coupling-network.md) of `groundSide`, `worldSide` and the others, with
  `bodiesOnGround` between them.

## How it goes

**The layer** is told by its depth in the middle of each cell and by its speed on the faces
between cells (Savage and Hutter 1989). In a step the grains go where their speed takes them, with
their momentum; then weight draws them down the slope of their surface, and friction holds
them back by `friction` times their weight, whichever way they go. Where that is more than
what draws them, they stay. So a surface no steeper than `friction` rests, on any bed, and a
steeper one slides until it is not.

**The ground under a body** has no spring. The skin of the body is cut in some two hundred
pieces. On each, the ground can push with no more than

> `bearing` × the weight of the grains above that depth × 1 straight down, 0.37 sideways, 0.25 on the way up,

and what it takes to set going the grains in its way, `ρv²`; it can rub with no more than `grip`
times what it pushes with, and it leans on it with what loose grains lean on a wall with. All
pieces together give what holds the body where it is, or all that they can. A crate stands
where the ground bears it, a wheel that slips digs itself in, and nothing is thrown back.

What a body takes the place of comes up beside it: all round for what comes down, before
it for what goes along, and `packing` of it packs closer instead. A cell that was pressed bears
again what it has borne, until grains come back over it.

## What was measured of real grains

`bearing` is what a plate pushed straight down meets, over the weight of the grains above it.

| Grains | Rest at | `friction` | `bearing` | |
| --- | --- | --- | --- | --- |
| Glass beads, 3 mm | 21° | 0.38 | 18 | Li, Zhang and Goldman 2013 |
| Glass beads | 22° | 0.40 | 13 | Kang and others 2018 |
| Glass beads, 0.3 mm, loose | 25° | 0.47 | 17 | Li and others |
| the same, close | 35° | 0.70 | 26 | Li and others |
| Millet | 32° | 0.62 | 60 | Kang and others |
| Poppy seeds, loose | 36° | 0.73 | 56 | Li and others |
| the same, close | 47° | 1.07 | 84 | Li and others |

40, the default, is between those that rest at 31°, where dry sand does. The shares sideways
and on the way up are those of the fit that Li and others give for all their beds.

## Verified

`cd web && node --test test/granular.test.mjs test/soft-ground.test.mjs test/ground-skin.test.mjs` (28 tests, about
twenty seconds). The tables are from `node support/granular-study.mjs` and `node support/soft-ground-study.mjs`.

**The layer**

| Property | Reference | Measured |
| --- | --- | --- |
| A sheet on a plane that is too steep, then on one that holds it | a block: `g(sin θ − μ cos θ)`, then `v²/2a` | speed within 1e-12 m/s; stops within a step of the time |
| Any surface no steeper than it may be, over a bed of holes and steps | it stays | not one bit changes in 300 steps, and nothing is worked on |
| 30 L poured slowly at one place | a cone of that angle | as wide within 0.4 %, the same on its eight sides to 1e-15 m, volume to 1e-17 m³; still for good after 2 to 16 s |
| Volume over an open side | what is there and what fell | within 1e-12 m³; nowhere steeper than it may be |

A dam of 10 cm that breaks on a slope of 30° that holds 20° (Mangeney, Heinrich and Roche 2000), after
half a second, mean distance to the exact solution as a share of the depth behind the dam:

| Cells for 4 m | 100 | 200 | 400 | 800 | 1600 |
| --- | --- | --- | --- | --- | --- |
| | 1.16 % | 0.74 % | 0.46 % | 0.28 % | 0.16 % |

**Bodies on it**

| Property | Reference | Measured |
| --- | --- | --- |
| A crate let down, and one let go | `W/kA`, and twice that | within 5 %, and 10 %; then not one bit changes |
| A ball pressed in, a tenth to three quarters of its radius | Archimedes' law, `bearing` times over (Kang and others 2018) | weight within 6 % |
| A wheel of 60 cm drawn along, 200 to 1700 N, where all packs | Bekker's rigid wheel, `z = (3W/2bk√D)^⅔` | 8 to 13 % deeper, and held back by 5 to 11 % more than `bkz²/2` |
| A cart on four wheels | its weight, a quarter on each | within 0.2 %; it goes when they are turned |
| Sand that slides against a crate | — | pushes it on; behind a wall it does not |
| A shot that goes under | — | the grains close over it |

Balls let fall on loose beads of 0.3 mm, 24° and `bearing` 17, how deep in mm, and how deep in the
laboratory: `0.14 (ρ/ρ_g μ²)^½ D^⅔ H^⅓` (Uehara, Ambroso, Ojha and Durian 2003). Nothing was fitted.

| Ball | from 5 cm | from 20 cm | from 80 cm |
| --- | --- | --- | --- |
| 5 cm, 1140 kg/m³ | 15 / 15 | 20 / 23 | 28 / 35 |
| 5 cm, 2200 | 22 / 21 | 31 / 32 | 41 / 49 |
| 5 cm, 7800 | 39 / 44 | 58 / 62 | 89 / 93 |
| 10 cm, 1140 | 28 / 25 | 39 / 36 | 48 / 56 |
| 10 cm, 2200 | 38 / 36 | 50 / 52 | 74 / 78 |
| 10 cm, 7800 | 68 / 78 | 94 / 104 | 149 / 151 |
| 20 cm, 1140 | 51 / 42 | 66 / 60 | 90 / 90 |
| 20 cm, 2200 | 67 / 63 | 88 / 86 | 124 / 127 |
| 20 cm, 7800 | 121 / 141 | 157 / 177 | 233 / 248 |

## Where it runs, and what it costs

Node, and the browsers of the three engines, with the same bits: `node scripts/sandbox-browser.mjs blink
gecko webkit` runs the box of sand in each, 6,144 cells and three bodies, and looks in the picture for the
height that the numbers say. It is not in Rust.

On an Apple M1 a step of that box is held to 3 ms half of the time and to 6 ms nineteen times out of
twenty, in Node and in each browser, a sixth and a third of a frame: limits that were written before
that machine had run it. In one box alone the second one was not met there: 8.0 ms. Two things come on
top of the step itself. A runtime that has just been started is still making the code fast: the first
box of a process is held to one frame. And that Mac is shared: what else it does stops a step now and
then, never the same one. So each of the 360 steps is told by the middle of what it took in five boxes,
and those are held to the two limits; what one box shows is told beside them.

Half of the steps take no longer than this there, in Node:

| | Cells | Bodies | Parts of a step | A step |
| --- | --- | --- | --- | --- |
| Sand that slides, alone | 4,096 | – | 3 on the mean | 1.0 ms |
| | 16,384 | – | 5.5 | 6.0 ms |
| | 65,536 | – | 11 | 44 ms |
| Bodies at rest on it, or drawn along through it | 4,096 | 1 | 8 | 0.5 or 0.8 ms |
| | 4,096 | 10 | 8 | 1.6 or 2.8 ms |
| | 16,384 | 10 | 8 | 2.1 or 3.4 ms |
| | 16,384 | 40 | 4 | 5.1 or 12.7 ms |

## Limits

- **One height above each point.** No overhang, no cave. Grains do not lie on what stands
  in them, until they are over all of it.
- **Told by its depth alone**, a layer weighs the grains that fall as if they did not. A column
  let go spreads by 1.5 to 1.8 times its height with `friction` 0.6, ten to forty cells for its radius,
  where the laboratory has 1.24 (Lube and others 2004). It is known of all such layers, and
  others take a higher friction for it (Mangeney-Castelnau and others 2005): 0.8 gives 1.1 to 1.4.
- **A steep bed told by `bedElevation`** has sheets of grains go down it faster than they
  should, by `1/cos² θ`: a third at 30°. Where they stop is right. Tell the plane by `gravity` and
  `pull`, and its relief by `bedElevation`.
- Fronts are smeared over a few cells, and lag: 10 % behind in the dam above, at any size.
- Dry, of one kind, and as strong wherever they are as deep: no cohesion, no water, no dust. What
  begins to slide and what goes on sliding do so at one angle.
- **A body that is stopped within one step of the World** ends as if it had been stopped evenly
  in the course of it: a small light ball that comes at 4 m/s goes half as deep as it should.
- A body thinner than a cell is borne, and leaves no mark. Meshes are not seen, only convex solids.
- **Actors are not borne**: they walk on what the World has under the grains, and leave a furrow.
- A body on it does not sleep, and costs the same at rest: some two hundred pieces looked at.
- Not in Rust.
