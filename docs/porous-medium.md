# A porous body: it drinks, lets sink and spread, holds back, gives back, dries

`@this-rs/3d/porous-medium` (`web/src/porous-medium.js`) moves a liquid through
a porous slab of any outline, in every direction, full or not: Richards's
equation, with the air at rest at the pressure of the room. The
[porous coupon](porous-coupon.md) takes liquid through one face, as columns that
know nothing of each other; this body has lateral flow, weight, heads, drainage,
drying and hysteresis. It is part of
[#336](https://github.com/this-rs/this-3d/issues/336).

```js
import {createPorousMedium, MEDIUM_FORMAT} from '@this-rs/3d/porous-medium';

const body = createPorousMedium({
  format: MEDIUM_FORMAT, nx: 24, ny: 12, dx: .025, dy: .025,       // the grid it is cut out of, on the plane
  footprint: {x: .3, y: .15, radius: .05}, thickness: 3e-3, layers: 8,
  porosity: .5, permeability: 4e-11,                              // m², or [along x, along y, along z]
  closure: {kind: 'brooks-corey', entry: 1500, lambda: 2},        // Pa: how it fills
  drying: {kind: 'brooks-corey', entry: 2400, lambda: 2},         // how it empties, if it holds on more tightly
  viscosity: .12, density: 1200, gravity: [1.7, 0, -9.66],
});
const wet = {rim: {pressure: 20}, top: {drying: 1e-7}};           // Pa of liquid all around; m/s that the air takes
const proposal = body.propose(.1, wet);   // m³ that would come in through each face: nothing has changed
const receipt = proposal.commit();        // and now it has; `advance(.1, wet)` does both
body.saturation(); body.pressure();       // for each cell, column after column, from the ground up
```

## Model

    φ ∂S/∂t = ∇·( (K k(S)/μ) (∇p − ρ g) )        p = −x(S) where the pores are not full

`S` is the share of the pores that is full. `x(S)`, the suction, and `k(S)`, the
share of the permeability that is left, are what makes one material different
from another. Four families, each a stated form with authored parameters:

| `closure.kind` | Suction | Left of the permeability |
| --- | --- | --- |
| `brooks-corey` | `entry · S^(−1/λ)`: full below a threshold | `S^(3+2/λ)`, or `S^power` |
| `van-genuchten` | `suction · (S^(−1/m) − 1)^(1/n)`, `m = 1 − 1/n` | `S^connectivity (1 − (1 − S^(1/m))^m)²` |
| `gardner` | `−suction · ln S` | `S`: the equation is then linear |
| `haverkamp` | `suction · ((1 − S)/S)^(1/β)` | `1/(1 + (x/conduction)^γ)` |

- **What a face is under.** `pressure`, in pascals over that of the room, over a
  `share` of it; or `given`, in m³. What is not wet is sealed, or `open`: it lets
  out what stands above the pressure of the room, and nothing in. `drying` is
  what the air takes, in m/s, as long as the material brings it there.
- **Hysteresis.** With a `drying` closure, a cell that has filled empties only
  once the pressure has gone down from one curve to the other; in between its
  saturation does not change (a play-type model: no curves in between).
- **Fluxes** go by the difference of `∫ k dp`, so a sharp front neither lags nor
  needs a fine grid behind it. The weight of the liquid is carried by the mean
  of `k` between two cells over the pressure: what is at rest under its weight is
  at rest to the last digits. Where a cell is higher than the material can hold a
  column of liquid, what is above sinks by its own `k`.
- **Unknown.** Neither `S` nor the pressure serves everywhere; their combination
  `s = S + ∫k dp/E` does (Brenner and Cancès). Two implicit stages, Newton's
  method, corners told apart by the way each cell has to go; an incomplete
  elimination, exact for a column on its own.
- The outline is cut out of the grid: each cell has the share that it covers,
  and passes liquid from its middle to that of the next.
- The liquid is slightly compressible (that of water by default): a body that is
  full everywhere still has one pressure and not any.

## What is verified

`cd web && node --test test/porous-medium.test.mjs` (11 tests, about eight
seconds).

| Property | Reference, independent of the code | Measured |
| --- | --- | --- |
| Imbibition | the similarity solution, a full part then a front, shot in `S` (RK4) | drunk within 1.1e-3, 2.7e-4, 6e-5, 1.5e-5, 3e-6 on 16 … 256 layers: second order. The coupon's own scheme: 2.5 % on 32 |
| Sharp front, head and weight | Green and Ampt | within 1e-3 on 60 layers |
| Infiltration that spreads | Ogata and Banks, for the `gardner` closure | L1 gap 1.2e-2, 3.5e-3, 9e-4 on 25, 50, 100 layers |
| Over a water table | each curve, read at the height above it | 3e-9 for what drank, 8e-7 for what drained; the two hold 0.32 and 0.56 of their pores |
| Threshold | the same, drained through an open foot | full up to it, within 1e-4 above |
| Two halves side by side | one pull at the end; the fuller half on its drying curve, the drier on its wetting curve | 1e-6; without hysteresis, the same everywhere |
| A disc that drinks through its rim | the Bessel series | 2.6 %, 1.2 %, 0.6 % short on 12², 24², 48²: first order at the cut cells |
| Through a full block, head against open face | Charny: `Q L = K ∫(difference of ∫k dp)` | 1e-6; what goes in comes out within 1e-9 |
| Through a dam with a seepage face | Charny's `K (h₁² − h₂²)/2L` | 1.6 % over it: what the fringe above the water table carries |
| Drying | constant pace, then the series of a dry face | dry when it says; each half-period within 1e-4 |
| Anisotropy, weight along the slab, starvation | — | spreads twice as wide for four times the permeability; what is given is what is held |
| Conservation | — | 1e-14 of what the pores can hold, in every test |

## A material

The parameters of a closure mean something for one material. **The sand of
Vauclin, Khanji and Vachaud** (*Water Resources Research* 15, 1979): how it holds
water was measured with tensiometers and gamma rays, how it lets it through from
several infiltration runs, and both were fitted by the authors with the form
that is `haverkamp` here — `θ = 0.30 · 40000/(40000 + |h|^2.9)`,
`K = 35 cm/h · 2.99e6/(2.99e6 + |h|^5)`, `h` in cm.

Then, apart from that, they fed 14.8 cm/h over half a metre of the top of a tank
3 m × 2 m × 5 cm, with the water table held at 65 cm at its far end, and watched
it rise. With their curves and nothing fitted, this body puts the water table
**1.8 cm** from the fifteen measured points on average, 3.3 cm at worst, while it
rises by 56 cm (30 × 20 cells; the same on 60 × 80). After eight hours 13.4 L
have come out for the 15 L of the published curve: the body stores a tenth more.

The points are those of figure 10 of the paper, as read by L. Shu
([SHUD-System/Vauclin1979](https://github.com/SHUD-System/Vauclin1979), open for
any purpose; the times there are to be read 2, 3, 4 and 8 h, as in the figure).

## Limits

- The air is at rest: none is trapped, none is pushed. No vapour, no heat, no
  swelling, no change of the liquid or of the material.
- Hysteresis has two curves and nothing between them; `k` depends on `S` alone.
- One closure and one permeability for a body; several bodies side by side do
  not touch.
- First order at cut cells for what goes through the rim (see the disc).
- A front in the driest part of a body creeps as slowly as `k` is small there:
  the last percent of an equilibrium may take years, in the body as in the
  material.
- At most 65 536 cells and 20 000 steps for one `advance`, which is atomic.
- Costs: about 1 µs a cell for a step of its own; 0.3 s for the front of the
  first line on 128 layers, 0.9 s for the tank of sand (two-core Xeon at 2.1 GHz,
  Node 22).
