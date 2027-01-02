# Surface: where something made of layers folds, or tears

`this-3d-surface` takes any surface, what presses or pulls it, and the layers it is made of. It says where it folds or tears, line by line, at each thickness, and what that
makes of its height. It knows nothing of what the surface is of. The first that uses it is the skin of a face ([people](people.md)); a trunk that swells is one of its tests.

It is the fourth and the fifth of the [generative systems](https://github.com/this-rs/this-3d/blob/main/docs/generative-systems.md) (fields on a surface, and what a surface does of them), and the first that goes down the scales
with the solver as that page asks.

![The same man of 66, before and after](surface-face.jpg)

The same man of 66: with the twenty-four lines that everyone shared, then with those of his own life. Drawn on a processor with the light formulas of `people`, outside the engine.

```rust
use this_3d_surface::{Ask, Layer, Load, Sheet, Way, fold};

let sheet = Sheet::new(wide, &places, 0.02)?;            // the surface, laid flat: a grid of its points, in metres
let mut load = Load::none(&sheet);
load.add(&sheet, &moved, Way::Pressed, 0.4);             // where a move takes each point, and how much of it stays
load.spread(&sheet, 0.0025);
let layers = [Layer::folds(dermis, 15.0, 0.25), Layer::folds(epidermis, 24.0, 0.24)];
let folds = fold(&Ask { sheet: &sheet, load: &load, layers: &layers, uneven: 0.3, chance: &chance, seed: 7, enough: 1.0 })?;
let (height, hidden) = folds.carved(point, 0.000_08);    // metres; how much of the sky the folds hide there
```

## One law

A stiff layer on a soft one, pressed, folds across what presses it. For a layer `h` thick, `r` times stiffer than what is under it, shortened by `s`:

| | |
|---|---|
| from one fold to the next | `2 pi h (r / 3)^(1/3)` |
| it begins at | `s0 = (3 / r)^(2/3) / 4` |
| how deep | `h sqrt(s / s0 - 1)` |

(X. Chen and J. W. Hutchinson, 2004; Z. Huang, W. Hong and Z. Suo, 2005.) So a dermis has its folds a centimetre apart and an epidermis a millimetre, and nobody told them.
Pulled, a layer tears instead, along what does not pull; how far apart is then for whoever knows the matter to say (`Layer::tears`).

## One question, at every thickness

Many lines could be folds. No two may be nearer than the layer can bend, a branch needs its stem, and those that take the most of what presses are the ones there are. That is
a question for `this_inert_generator::descent`, asked of one window of the surface at a time, from the thickest layer. What its folds take, the thinner layers no longer have to:
where something is left the window is cut into smaller ones and the same question is asked of the next layer; where nothing is left nobody goes.

- Pressed both ways, a surface folds both ways, and its folds cross. Folded one way it is stiffer the other way, so that they cross less where they are deep.
- A fold does not turn shorter than the distance to the next one: where what presses it does, it ends.
- Between two folds the surface is round, and the bottom of a fold is a crease that sees less of the sky.

## What hangs

Flesh lies on what bears it, is held there more or less from place to place, and weighs. `hang` says where it goes: at each point its weight, the pull of the sheet around it and
the hold of what is under it balance, which is one linear system (three numbers to a point, conjugate gradients). Where the sheet is drawn together it grows thick, where it spreads
it grows thin, so that its volume stays. A bulge is therefore found above what holds, and nobody drew it.

```rust
let out = outwards(&places, &triangles, 8);              // which way is out of what bears it, smoother than its skin
let moved = hang(&Hung { places: &places, triangles: &triangles, out: &out, thick: &thick, held: &held, pulls: &pulls, gives: &gives, weight });
```

A skin is no spring: its fibres are slack, then drawn, and it gives no more; flesh that is gathered fills, and gives no more either. `gives` says by what part of its length each place
can be drawn out or gathered before it pulls twice as hard; past that it pulls much harder (by the cube). The system is solved again with what each stretch was found to be, a few times,
each from where the last one ended. So what one stretch cannot take the next one does, and however suddenly a skin is held, it does not heap up there in one roll.
`f32::INFINITY` is a spring.

It is a first order in where things are: how far it comes down is told as if it had not moved yet, so that nothing touches or folds over itself.

## A place within a place

No part of anything goes through the same as the next. `Place` tells a thing as places that hold places, each saying only what it does not have from the one around it; `Drawn` is
the same with the chance of one individual, each place drawing how far it is from what is usual, within what the place around it drew. A law asks what is true of a point, and is
the same law everywhere. A place smaller than what is looked at is not gone into.

## What has room

`strew` answers which of many places are taken when each needs room: the most that can be, the best first. It is the same `Question` as that of the folds, one window after another, each
knowing what its neighbours took. The ropes of a head are parted by it.

## What was measured

On two shared processor cores, in release.

| | |
|---|---|
| a plate pressed one way | folds 3 % nearer than the law for a layer 1.2 mm thick, 11 % further for 0.6 mm |
| the face of a man of 66 | about 6,000 windows and 12,000 folds in 3 thicknesses, 3.7 s; each question answered, and proved the best among the lines it was given |
| the same at 38 | about 1.2 s |
| reading the height of one point | half a millionth of a second |
| a sheet hung by its top | within 4 % of `w (L y - y² / 2) / T`; held everywhere, within 0.02 mm of its weight over its hold |
| 2,600 places on a ball, 160 of them taken | 0.4 s; they cover 0.61 of it, where taking them by chance one after the other covers 0.55 |
| a skin that is held from one point to the next | as a spring, gathered by more than half in one place; giving a tenth, by less than a quarter anywhere |
| the flesh of a head, 14,000 points, hung twice | two tenths of a second |

![At 33, 48 and 80](surface-ages.jpg)

Three people, at 33, 48 and 80.

## What it does not do

- `fold` draws on a surface that is there, and does not move it; `hang` moves it, once, and folds nothing over.
- The best of a window is the best among some forty lines drawn by chance, not among all lines; and window after window is not the best of the whole.
- Stiffness, and how much of a fold stays, are told by whoever asks. Those of a skin are orders of size, set by eye beside photographs.
- A picture in several pieces is folded piece by piece: a line does not go over a seam.
