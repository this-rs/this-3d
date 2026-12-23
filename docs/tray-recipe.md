# Tray recipe: a tilted tray, an opening and a porous coupon

The joint target of [#185](https://github.com/this-rs/this-3d/issues/185): a
tilted tray fed along its uphill edge, with a geometric opening in its downhill
edge and a porous coupon lying on it. A [thin film](thin-film.md) and a
[porous coupon](porous-coupon.md) exchange volume through the
[coupling port](coupling-port.md). The opening is geometry (a stretch of edge
left open); the coupon is a material (it holds liquid). They are separate
inventories and separate code: closing one or sealing the other are different
controls with different outcomes.

```js
import {createCouplingPort} from '@this-rs/3d/coupling-port';
import {capillaryUptake, couponFootprint, porousCouponSide, thinFilmSide} from '@this-rs/3d/coupling-sides';
import {POROUS_FORMAT} from '@this-rs/3d/porous-coupon';

const dt = .1, nx = 24, ny = 12;
const film = thinFilmSide({nx, ny, length: .6, width: .3, slope: 10 * Math.PI / 180, viscosity: 1e-4, thickness: 0,
  inflow: 1e-6, outlet: {from: .1, to: .2}}, {period: dt});
const {cells, areas} = couponFootprint({nx, ny, dx: .6 / nx, dy: .3 / ny}, {x: [.25, .35], y: [.1, .2]});
const coupon = porousCouponSide({format: POROUS_FORMAT, areas, thickness: 2e-3, porosity: .5, permeability: 1e-12,
  viscosity: .12, closure: {kind: 'front', suction: 3000}}, {period: dt, cells});
const port = createCouplingPort({dt, quantity: {name: 'liquid volume', unit: 'm³'}, sides: [film, coupon],
  law: capillaryUptake()});
port.advance(port.tick);
```

`web/support/tray-recipe.mjs` builds exactly this (`trayRecipe`) and reports
the balance (`trayBalance`).

## The recipe

Tray 0.6 m × 0.3 m at 10°, liquid of kinematic viscosity 1e-4 m²/s and density
1200 kg/m³, fed 1 mL/s along the uphill edge; opening over the middle third of
the downhill edge; coupon 0.1 m × 0.1 m, 2 mm thick, porosity 0.5,
permeability 1e-12 m², suction 3 kPa: 10 mL of pores, 40 s for a front under a
face kept wet. Grid 24 × 12, port step 0.1 s.

| Time | On the tray | In the coupon | Through the opening | Came in | Unaccounted |
| --- | --- | --- | --- | --- | --- |
| 30 s | 30.000 mL | 0 | 0 | 30 mL | 5e-20 m³ |
| 60 s | 59.905 mL | 0.095 mL | 0 | 60 mL | −6e-19 m³ |
| 90 s | 85.058 mL | 4.942 mL | 0 | 90 mL | −1e-18 m³ |
| 120 s | 110.591 mL | 9.409 mL | 0 | 120 mL | −2e-18 m³ |
| 150 s | 140.000 mL | 10.000 mL | 0 | 150 mL | −3e-18 m³ |
| 180 s | 161.088 mL | 10.000 mL | 8.912 mL | 180 mL | −4e-18 m³ |
| 300 s | 161.732 mL | 10.000 mL | 128.268 mL | 300 mL | −2e-17 m³ |

The film reaches the coupon at 54 s; the coupon is full at 137 s, later than
the 40 s of a wet face because it can only drink what reaches it.

## What is verified

```sh
cd web
node --test test/tray-recipe.test.mjs    # 4 tests, about 2 s
node --test test/tray-study.test.mjs     # 2 tests, about 3 s
node support/tray-bench.mjs              # costs
```

| Reported | Reference | Measured |
| --- | --- | --- |
| Contained, absorbed, gone | three inventories and the inflow | unaccounted volume under 1e-15 m³ at every 30 s; both sides of the port close within 1e-15 m³ |
| Absorbed in the end | pore volume `φ × thickness × area` | within 1e-12 of 10 mL |
| Steady run-off | inflow | within 1e-6 of 1 mL/s |
| Film upstream | Nusselt thickness `(3 ν Q / (g sin θ w))^(1/3)` = 0.8373 mm | within 1e-10 |
| Uptake under a wet face | Washburn: `capacity × √(t / 40 s)` on a flooded, weightless tray | within 1e-12 at 5, 10, 20, 30, 40, 45 s; the film over the coupon is thinner by exactly the pore depth, 1 mm |
| Opening | once steady, mean of `h³` over the open cells = `3 ν Q / (g sin θ w_open)` | relative error −3e-9, −2e-13, −7e-13 on 12×6, 24×12, 48×24 |
| Cut cells | a coupon 3.1 mm and 3.7 mm off the cell boundaries | covered area 0.01 m² within 1e-15 on 24×12 (25 cells), 20×9 (16), 25×15 (30); pore volume reached within 1e-16 m³ on each; per-cell areas agree with a 64×64 point count |

**Convergence in space** (port step 0.1 s):

| Grid | Absorbed at 100 s | Gone at 200 s |
| --- | --- | --- |
| 12 × 6 | 7.850 mL | 22.27 mL |
| 24 × 12 | 7.116 mL | 28.30 mL |
| 48 × 24 | 6.646 mL | 31.33 mL |

Successive differences shrink by 1.6 and 2.0: first order, **not converged** at
these grids. The same tray with the [film](film.md) and the
[porous body](porous-medium.md) of the second order is: within 0.5 % from 48
cells on, in [liquid-sides.md](liquid-sides.md#what-is-verified). **Convergence in time** (24 × 12): absorbed at 100 s is 7.0405,
7.0908, 7.1158, 7.1282 mL at 0.4, 0.2, 0.1, 0.05 s — first order, ratio 2.0;
what has gone through the opening does not depend on the port step (the film
sub-steps on its own bound).

**Three closures on the same tray**: at 100 s the coupon holds 7.12 mL
(`front`), 6.01 mL (`linear`), 3.03 mL (`brooks-corey`); at 300 s, 10.000,
9.992 and 8.478 mL. The choice of closure is the largest term in this budget.

**Negative controls**, each with its own outcome:

| Control | Outcome |
| --- | --- |
| Opening closed | nothing leaves; the tray holds exactly what the opening would have let out; the film pools against the edge |
| Coupon sealed (`k = 0`), or undriven (`pc = 0`) | absorbs exactly 0; the film is bit for bit the film alone; what the coupon would have drunk runs off instead |
| No gravity | what is fed stays in the first column of cells; nothing reaches the coupon, nothing leaves. Suction does not need gravity: flooded and weightless, the coupon still fills on the Washburn law |
| A film thinner than the wetting thickness (1 nm) | wets nothing |
| Convention inverted on both sides | the coupon is asked to give: it refuses, nothing is published |
| Convention inverted on one side | the port sees liquid made from nothing: refused |
| A column served more than the film holds | the film refuses to give what it lacks |

**Replay.** A port checkpoint taken while the coupon drinks, through JSON, into
fresh sides: bit-identical checkpoint and balance at the end, with the `front`
and `brooks-corey` closures. A window refused late — the film has stepped when
the coupon refuses; or, the film stepping every other fine tick, the coupon has
stepped when the film refuses — publishes nothing, and the run that goes on is
bit for bit the run that never met the refusal.

**Budgets.** A step that would need more than 20 000 film substeps is refused
whole. Cost of one port window (`tray-bench.mjs`, two-core container without
GPU, Node 22, median in µs; 99th centile up to a few ms): 21–29 on 24×12,
50–240 on 48×24, 160–240 on 96×48 until the pool forms against the edge, then
4 ms (the film's bound shrinks as `h³`); with `brooks-corey`, 180–820 on 48×24.

## Qualified domain

One tilted rectangle; a slow, thin, wetting film in the lubrication limit; one
inflow edge; one opening on the downhill edge, in whole cells; one rigid coupon
lying on the plane, drinking through its top face, with one of three authored
closures. Within that: volumes are conserved to round-off, the references above
are met, and the remaining errors are first order in the grid and in the step.
**This does not qualify "any surface"**: see the limits, and
[fluid-qualified-domain.md](fluid-qualified-domain.md) for the whole lot.

## Limits

These are the limits of this recipe, kept as it was measured. What
[liquid-sides.md](liquid-sides.md) joins has fewer: holes and islands anywhere,
a contact line, a body that stands in the way, with weight, drying and
hysteresis.

- The film is the [thin film](thin-film.md): no inertia, no waves, no surface
  tension, no contact line. A pool against a closed edge is outside its
  assumption once it is deep. Its depth at the wall, extrapolated from the last
  cell, is 6.9, 5.2, 4.6 mm on the three grids: settling at first order.
- The opening is free run-off over an open stretch of edge: not an orifice
  under head, not a hole in the floor. Sub-cell openings are refused.
- The coupon takes from the cell it lies on, at the cell's mean thickness; a
  partly covered cell is drunk in proportion to the covered area. It does not
  obstruct the film: liquid flows over it as over the tray.
- No evaporation, no temperature, no change of viscosity with anything.
- The uptake law reads each side as it last was: first order in the step.
- The figures are of Web/Node; the same recipe in Rust finds the same bits
  ([native-liquids.md](native-liquids.md)). No renderer is involved in any of them.
