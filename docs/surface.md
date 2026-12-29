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
let layers = [Layer::folds(dermis, 15.0, 0.36), Layer::folds(epidermis, 24.0, 0.24)];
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

## What was measured

On two shared processor cores, in release.

| | |
|---|---|
| a plate pressed one way | folds 3 % nearer than the law for a layer 1.2 mm thick, 11 % further for 0.6 mm |
| the face of a man of 66 | about 7,400 windows and 12,000 folds in 3 thicknesses, 3.6 s; each question answered, and proved the best among the lines it was given |
| the same at 38 | about 1.2 s |
| reading the height of one point | half a millionth of a second |

![At 33, 48 and 80](surface-ages.jpg)

Three people, at 33, 48 and 80.

## What it does not do

- It draws on a surface that is there, and does not move it.
- The best of a window is the best among some forty lines drawn by chance, not among all lines; and window after window is not the best of the whole.
- Stiffness, and how much of a fold stays, are told by whoever asks. Those of a skin are orders of size, set by eye beside photographs.
- A picture in several pieces is folded piece by piece: a line does not go over a seam.
