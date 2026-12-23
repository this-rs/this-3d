# Liquids that pass from film to basin to body

`@this-rs/3d/liquid-sides` puts a [film](film.md), a basin of
[shallow water](shallow-water-2d.md) and a [porous body](porous-medium.md) in one
[coupling network](coupling-network.md), and gives the laws that join them. What
one gives the other receives, or nothing is published. It is part of
[#336](https://github.com/this-rs/this-3d/issues/336).

```js
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {LIQUID, alongEdge, filmSide, mediumSide, shore, soaking} from '@this-rs/3d/liquid-sides';
import {basinSide} from '@this-rs/3d/water-sides';

const net = createCouplingNetwork({dt: .1, quantities: [{name: LIQUID, unit: 'm³'}],
  sides: [
    filmSide(tray, {id: 'tray', period: .1, density: 1200}),
    mediumSide(disc, {id: 'disc', period: .1}),
    basinSide(pool, {id: 'pool', period: .1, density: 1200, momentum: false, volume: LIQUID}),
    mediumSide(ground, {id: 'ground', period: .1}),
  ],
  links: [
    {between: ['tray', 'disc'], quantity: LIQUID, law: soaking({top: false, rim: true})},
    {between: ['tray', 'pool'], quantity: LIQUID, law: shore({height: .012, pairs: alongEdge({ny: 12, width: .3}, {nx: 5, nz: 12, dx: .024, dz: .025})})},
    {between: ['pool', 'ground'], quantity: LIQUID, law: soaking({from: 'basin'})},
  ]});
net.advance(net.tick, {given: {tray: {inflow: 1e-6}, disc: {top: {drying: 1e-7}}}});
```

`web/support/spill-recipe.mjs` builds exactly that (`spillRecipe`), and the
[tray](tray-recipe.md) with these solvers (`trayRecipe`).

## The laws

- **`soaking`**: liquid that lies on a grid, and a body cut out of the same grid,
  or of one that has each of its cells in several parts. The liquid stands on the
  top of the body with its weight, or beside its rim as high as it is deep. The
  body takes what it draws in under that, or what there is; where nothing is wet
  it lets out what it cannot hold. A body that lies *in* the way is told to the
  film too, as an island (its rim cut out of the cells) or as a step in the
  ground (whole cells, which the film may go over).
- **`shore`**: the downhill edge of a film and a basin at its foot. Below the
  edge the film runs off freely. Once the basin has come up to the edge it stands
  over the foot of the plane: it holds the film back, and climbs. What passes in a
  tick is what would if the two were left alone for it, so that no depth makes it
  too stiff.
- `basinSide(…, {volume})` takes and gives water by volume, one number a cell,
  beside or instead of momentum; what comes brings no speed with it, what goes
  takes its own along.
- What no law passes is told as it is: `given.tray.inflow`, what the air takes
  from a body or lets drip from it (`given.disc`), the openings and holes of the
  film.

## What is verified

`cd web && node --test test/liquid-sides.test.mjs` (6 tests, about eight
seconds).

| Property | Reference | Measured |
| --- | --- | --- |
| A pond that goes down into its floor | Green and Ampt for a head that falls: closed in `t` | 2.2e-4 of what went in with ticks of 1 s, 4e-5 with 0.25 s; level within 1e-9 |
| A basin that comes up over a dry plane | at rest, one level for both; the whole volume under it | the same level on the plane and in the basin within 1e-9; 1.5e-6 m from the closed one |
| A film that fills a basin | what it is fed | within 5e-4 |
| A coupon on a tray | itself, on other grids and with other steps | see below |
| A full block on a dry slope | — | gives back through its rim; what the air took is told apart |
| The spill: four solvers | — | every drop within 5e-18 m³; goes on to the bit from JSON |
| A film too thin for what lies on it | — | gives all it has, and no more |

**The tray, converged.** The recipe of [tray-recipe.md](tray-recipe.md) with
these solvers and a body that lies flush (`brooks-corey`, 3 kPa, λ = 2), ticks of
0.1 s (`node support/spill-study.mjs grid step`):

| Cells × layers | Drunk at 100 s | Gone at 200 s | A tick, from 100 to 200 s |
| --- | --- | --- | --- |
| 12 × 6 × 4 | 6.404 mL | 20.85 mL | 0.2 ms |
| 24 × 12 × 8 | 6.220 mL | 27.74 mL | 0.7 ms |
| 48 × 24 × 16 | 6.379 mL | 31.27 mL | 5.2 ms |
| 72 × 36 × 24 | 6.368 mL | 31.89 mL | 22 ms |
| 96 × 48 × 32 | 6.348 mL | 32.14 mL | 61 ms |

What the coupon has drunk is within 0.5 % from 48 cells on; what has gone through
the opening closes at first order, by 0.8 % between the last two.

With ticks of 0.4, 0.2, 0.1 and 0.05 s on 24 × 12 × 8 it has drunk 6.189,
6.217, 6.220 and 6.221 mL at 100 s. The first-order solvers differed by 7 % between two grids there.

**The spill** (`node support/spill-study.mjs spill`): a disc of 10 cm that the
film goes round, a basin at the foot, a porous floor. What the disc drinks
through its rim depends on how fine the disc and the film beside it are: the
front has gone in by a centimetre after a minute.

| Cells of the tray for 5 cm, parts of each for the disc | In the disc, in the floor at 120 s | At 200 s | Left over |
| --- | --- | --- | --- |
| 2, 1 | 1.14, 0 mL | 2.58, 42.3 mL | 2e-18 m³ |
| 2, 2 | 1.92, 0 mL | 3.81, 41.4 mL | 2e-18 m³ |
| 2, 4 | 2.38, 0 mL | 4.05, 41.1 mL | 2e-18 m³ |
| 4, 2 | 2.75, 0 mL | 4.56, 38.9 mL | 5e-18 m³ |
| 4, 4 | 3.02, 0 mL | 4.87, 38.6 mL | 5e-18 m³ |

It is not converged: a disc that drinks through a rim of 3 mm asks for cells of a
millimetre there.

## Limits

- Each law reads each side as it last was: first order in the tick.
- A film falls into a basin without a splash, and brings it no momentum.
- A basin that sinks into a body leaves its waves unmoved by the ground below:
  the friction is that of the basin.
- The liquid is one liquid: same density, same viscosity, told to each side.
