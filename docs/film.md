# A film to second order: drops, fronts, holes and islands

`@this-rs/3d/film` (`web/src/film.js`) moves a viscous film on a tilted plane,
in the lubrication limit, to second order in space and in time. It does what
the [thin film](thin-film.md) does and goes on from there: a surface tension,
an angle at which it ends where the ground is dry, steps in the ground, holes
that it runs into and islands that it goes round, anywhere on the grid. It is
part of [#336](https://github.com/this-rs/this-3d/issues/336).

```js
import {createFilm, FILM_FORMAT} from '@this-rs/3d/film';

const film = createFilm({
  format: FILM_FORMAT, nx: 48, ny: 24, length: .6, width: .3,      // metres, x downhill
  slope: 10 * Math.PI / 180, viscosity: 1e-4,                     // radians, m²/s
  inflow: 1e-6, outlet: {from: .1, to: .2},                       // m³/s uphill; an open stretch downhill
  tension: 6e-5, contact: {angle: .2, precursor: 1e-5},           // σ/ρ in m³/s²; radians, metres
  islands: [{x: .3, y: .15, radius: .05}],                        // it goes round this
  holes: [{points: [[.45, .1], [.5, .12], [.47, .2]]}],           // and falls through that
});
const receipt = film.advance(1, {exchange: [{cell: 100, volume: -1e-9}]});
film.thickness();  // m, for each cell: the mean over what is left of it (`room()`, in m²)
film.wet();        // 1 for each cell that the film has reached
```

## Model

With `M(h) = (h³/3 + λ h²)/ν`, a ground `b` above the plane and a flux `q` per
unit of width,

    P = g cos θ (h + b) − σ ∇²(h + b) − Π(h)        q = M(h) (g sin θ x̂ − ∇P)        ∂h/∂t + ∇·q = 0

`Π(h) = σ θₐ²/p · ((p/h)³ − (p/h)²)` is what the ground holds a very thin film
with. A film of the thickness `p` (`precursor`) is at ease everywhere; one that
is thicker ends at the angle `θₐ`. Without `contact` nothing lies on dry ground,
and a front is as steep as the grid lets it be.

- Finite volumes. A face is as mobile as the film that the cell upstream has
  there, on a limited straight line; what is level is at rest to the last
  digits, over steps and beside dry ground.
- **Holes and islands** are discs and polygons cut out of the cells: what share
  of each cell and of each side is left is computed exactly. No liquid crosses
  the rim of an island. Over that of a hole it thins to nothing, as the fourth
  root of the distance, and falls.
- Two implicit stages (SDIRK, L-stable), each by Newton's method, so a deep
  pool does not shorten the step; the last word is that of the fluxes, so no
  liquid is made. A step adapts to `tolerance`; at most 20 000 for one
  `advance`, which is atomic.
- Only sums, products, quotients and square roots; its own sines.

## What is verified

`cd web && node --test test/film.test.mjs` (11 tests, about fifteen seconds).

| Property | Reference, independent of the code | Measured |
| --- | --- | --- |
| Fed film | Nusselt's thickness | 1e-12, outflow = inflow within 1e-12 |
| Draining wall | Jeffreys's profile, its mean over each cell | L1 gap 1.7e-3, 5.7e-4, 2.0e-4 on 50, 100, 200 cells (first-order film: 3.2 %, 1.8 %, 1.0 %) |
| Rest | a level wedge, over a slab in the ground and round an island | 1e-13 of a metre in 20 s |
| Round hole, anywhere on the grid | level ground, all of it on its way to a disc: `h⁴ = 6νQ/(πg) ln(r/a)` | thickness 4.3e-3, 1.4e-3, 6e-4 and flow 2.7 %, 0.9 %, 0.4 % short, on 21², 41², 81² |
| Round island, anywhere on the grid | no liquid through the rim: `h⁴ = A + B x (1 + a²/r²)` | 5.0e-3, 1.3e-3, 3.3e-4 of what the island changes: second order |
| Drop at rest | the first integral of its own equation, summed by hand | volume for its height within 4e-3, second order; steepest slope within 0.5 % |
| Contact angle | with no precursor: a hyperbolic cosine over the capillary length that ends at the angle | height within 4.5 % with a precursor of 10 µm for a drop of 0.5 mm; the gap goes with the precursor |
| Large drop | a puddle `θ √(σ/ρg)` thick | within 3 % |
| Front on a wall | its profile, shot from upstream (RK4) | speed 1.000; swell 1.2896 and 1.3079 for 1.3143 at 0.2 and 0.1 of the capillary length a cell |
| Wetting drop | Tanner's law, as `t^(1/7)` between two sides | exponent within 0.008; round within 1 % |
| A wall that drinks from the film as it comes | characteristics, with the front as thick as they say | 4.3 %, 1.2 %, 0.3 % at 40 s, 0.08 % at 60 s, on 48, 96, 192 cells |
| A slab across | — | the film gathers to the top of it, then all of it goes over |
| Conservation | — | residual under 1e-17 m³ with a hole, an island and an opening |

A front is spread over a few cells. What reads the film — a porous body, a
basin — must not take the first digits of that spread for a film: `wet()` tells
which cells the front has reached, those that hold half of what the cells
behind hold. Read so, what a body drinks converges at second order; read by a
thickness alone, at first.

## Limits

- A film in the lubrication limit: slow, thin, on gentle steps. No inertia, no
  waves; a pool against a wall is outside it once it is deep. For water that
  has momentum, see [shallow water](shallow-water-2d.md).
- The contact angle is that of a film at rest or slow, up to one radian, the
  same whether it advances or recedes. The precursor must be resolved: cells no
  larger than a few times `p/θₐ` for the slope at the line itself; the height
  and the width of a drop ask for less.
- The flow into a hole converges between first and second order: the closure
  at its rim is for a film that thins to nothing there.
- At most 65 536 cells; holes and islands may not overlap, nor lie over a
  stretch of edge that is fed or open.
- Costs, for a second of a film that is fed 1 mL/s: 3.5 ms on 48×24 cells, 38 ms
  on 96×48, 58 ms with an island in it (two-core Xeon at 2.1 GHz, Node 22).
