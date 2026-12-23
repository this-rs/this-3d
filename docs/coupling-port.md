# Coupling port: two solvers, one conserved quantity, one publication

`@this-rs/3d/coupling-port` (`web/src/coupling-port.js`) joins two solvers
that exchange one conserved quantity. Each side keeps its own state and its own
step; the port holds the clock, asks a law how much passes at every fine tick,
lets each side step on its own period, checks both sides of the account and
publishes the two new states together or not at all. It knows nothing of
water, cloth or bodies: those are in adapters
(`@this-rs/3d/coupling-sides`). This is the versioned port of
[#177](https://github.com/this-rs/this-3d/issues/177).

More than two sides, more than one quantity, an exchange that is found again
and again until both sides agree, a cloth on bodies: that is the
[coupling network](coupling-network.md). It takes the sides and the laws of this
page as they are, and finds the same bits.

```js
import {createCouplingPort} from '@this-rs/3d/coupling-port';
import {nodeCellDrag, shallowWaterSide, springLatticeSide} from '@this-rs/3d/coupling-sides';
import {ropeLattice} from '@this-rs/3d/spring-lattice';

const dt = 1/240;
const rope = springLatticeSide(ropeLattice({dt, segments: 8, from: [4.25, 0, 0], spacing: .5, mass: 2, stiffness: 2000,
  damping: 20, breakStrain: .05, pinned: [0]}), {id: 'rope'});
const water = shallowWaterSide({cellWidth: .5, depth: Array(64).fill(2), discharge: Array(64).fill(.6)}, {period: 4 * dt});
const port = createCouplingPort({dt, quantity: {name: 'streamwise momentum', unit: 'kg·m/s'}, sides: [rope, water],
  law: nodeCellDrag({coefficient: 20, scheme: 'relaxed'})});

const receipt = port.advance(port.tick, {limits: {rope: {maxStrain: .2}}});   // one window, or a refusal and nothing
port.report();        // resolution, measures and account of each side
port.checkpoint();    // JSON; createCouplingPort(config, {checkpoint})
```

## Contract

- **Manifest.** `port.manifest` (`this.coupling-port/1`, frozen) names the
  fine tick, the window, the quantity and its unit, the law, and for each side
  its unit, the observable it shows, its period, stride, number of channels,
  its **resolution** and its identity. `port.signature` digests it; a
  checkpoint carries it and is refused by any other port. The manifest names
  the two solvers, not where they started: the same rope in a stream that
  began faster is the same port.
- **Units.** The exchanged unit is one of `kg·m/s`, `kg`, `m³`, `J`, `mol`.
  Both sides must declare exactly the port's unit and show exactly the
  observable the law reads — one for both sides, or one for each
  (`reads: ['m', 'm³']`). Tags are compared, never converted.
- **Sub-steps.** Each side's `period` is a whole number of fine ticks (its
  stride, at most 64). A window is the least common multiple of the two
  strides (at most 256 fine ticks). At every fine tick the law is evaluated on
  each side's latest staged state; a side steps when its period is up, with
  what it received since its last step. Between its own steps a side is read
  as it last was.
- **Conservative exchange.** The law fills what each side receives. If the two
  sums do not cancel (to 10⁻⁹ of what moved), the window is refused.
- **Accounts.** A side that gives `amount(state)` and `supplied(state)` is
  checked every window: what it holds must change by what it received and by
  what it says it took from outside the port (pins, gravity, walls, a sloping
  bed). A side that cannot give an account is reported `verified: false`, not
  assumed.
- **Atomic publication.** A side refuses by throwing from `advance`. Whatever
  refuses — a side, the law, the conservation check, an account — nothing is
  published: both states, the clock and the ledger are as they were, and the
  same call can be made again. `limits[sideId]` is handed to that side
  (`maxStrain` for a lattice, `maxImpulse` for a reach).
- **Sides are pure.** A state is the side's own value and is never written
  to; `advance` returns a new one. An adapter may keep a working solver as a
  cache, and must put it back when handed any other state: that is the
  rollback of a participant.
- **Bounds.** Two sides, one scalar quantity, at most 65 536 channels a side.

### The adapters

- `springLatticeSide(spec, {id, axis})`: a [spring lattice](spring-lattice.md)
  exchanging momentum along one axis. Its account counts what pins and gravity
  gave. Pinned nodes exchange nothing.
- `shallowWaterSide(reach, {id, period, density})`: a one-metre-wide
  [shallow-water](shallow-water-1d.md) reach. Its account counts what walls and
  bed gave, as the solver tells it (`momentumGiven()`).
- For a film with holes and a contact line, a basin that takes and gives volume,
  a tank resolved in every direction and a porous body with weight, see
  [liquid-sides.md](liquid-sides.md).
- `thinFilmSide(film, {id, period})`: a [thin film](thin-film.md) exchanging
  volume cell by cell; what crosses its own edges is what it took from outside
  the port. `porousCouponSide(spec, {id, period, cells})`: a
  [porous coupon](porous-coupon.md), one column a film cell.
  `capillaryUptake()`: each column takes its demand, or what the film holds if
  that is less. `couponFootprint(grid, rectangle)`: the cells a rectangle
  covers and the area of each that it covers. Verified in
  [tray-recipe.md](tray-recipe.md).
- `nodeCellDrag({coefficient, scheme, origin})`: linear drag between each free
  node and the cell it sits in. `explicit` passes `c (u − v) dt` and is stable
  for `c dt < 2 × reduced mass`. `relaxed` passes what the node and its cell
  would exchange if left alone for `dt`; it never overshoots.

## What is verified

`cd web && node --test test/coupling-port.test.mjs` (10 tests, about two
seconds), with `web/support/coupling-fixture.mjs`.

| Property | Oracle | Measured |
| --- | --- | --- |
| Convergence | A net at rest, one node per cell of a wrapping reach in a uniform stream: one node against one cell, relative speed `exp(−c (1/m + 1/M) t)` | explicit: 2.2e-2, 1.1e-2, 5.5e-3, 2.8e-3 of the stream speed at 1/60 … 1/480 s after 0.2 s (ratio 2.0); relaxed: under 1e-13 at every step, and under 1e-11 after a full lap of the reach |
| Volume | Sum of depths | unchanged to the last bit on the uniform reach; within 3e-14 m³ of 64 m³ with waves (anchored rope, 6 s) |
| Momentum | Net + water, direct sums; with an anchor, the pin's impulse from the lattice ledger | free net: constant within 1e-12 of 2000 kg·m/s; anchored rope: the couple lost 262.3 kg·m/s in 6 s and the pin took 262.3, equal within 2e-11; accounts of both sides close within 3e-11 |
| Reciprocal work | Closed-form dissipation `½ μ u² (1 − exp(−2 c t / μ))` per node | the stream gives up 233.28 J, the net gains 96.68 J, the drag takes 136.60 J: equal to the closed form within 1e-10 (relaxed); explicit off by 1.1e-3, 5.4e-4, 2.7e-4 at 1/240, 1/480, 1/960 s |
| Coupling cut | The reach alone | with no drag the reach is bit-identical to `createShallowWater1D` alone and the net never moves |
| Sign reversed | Oracle and energy | a drag reversed on both sides still conserves momentum — the account cannot see it — but drives the net upstream and makes energy; the oracle and the sign of the dissipation reject it. Reversed, cut or weakened on one side only: the port refuses (`not conservative`) |
| Late failure | A twin that never met the refusal | the net staged then the water refuses; three water steps staged then the net refuses; the law fails on its 7th call of a window: nothing published, and the continued run is bit-identical to the twin |
| A side that loses what it was given | The side's own account | refused (`the account of … does not close`), nothing published |
| Sub-steps | Same oracle, water stepped every 1, 2, 4 fine ticks at 1/480 s | error under 1e-13, then 3.9e-4, then 1.2e-3 (first order in the water's period); strides 2 and 3 meet every 6 fine ticks, 2 and 4 every 4 |
| Threshold | An anchored rope of 8 nodes: the anchor link holds `k × rest × strain` = 50 N, the drag at rest is `n c U`, so it breaks above `U* = 0.3125 m/s` | holds 6 s at 0.90 U* and 0.97 U* (anchor strain 0.0450 and 0.0472 of the 0.05 it can take); breaks at 1.03 U* (window 173), 1.10 U* (63), 1.30 U* (27) |
| Topology | Which link, how many pieces | the anchor link alone; two pieces: the pin, and the eight nodes |
| Conservation across the break | Pin impulse, couple momentum | up to the break the couple's loss is the pin's impulse (within 2e-11); after it the pin's impulse does not change by a bit and the couple keeps its momentum within 1e-11; the freed rope reaches the stream speed within 1 % |
| Resume | Uninterrupted run | a checkpoint saved 23 windows before the break, through JSON, into fresh sides: same break, bit-identical checkpoint and report; twelve foreign or damaged checkpoints refused whole, the same sides still start a fresh port |
| Stability bound | Ratio `1 − c dt / μ` of the explicit law | ratio −0.9 at a product of 1.9 (decays), −1.1 at 2.1 (grows 45-fold in 40 ticks); the relaxed law only shrinks the gap, at 1.9, 2.1 and 50 |

### Models compared at equal error

`node web/support/coupling-study.mjs`. Each comparison fixes a target error and
a ladder of resolutions; a model's resolution is the coarsest rung at which it
meets the target, and the rung before it misses it. The test
`models at equal error` recomputes this table and fails if a row here differs.

| Model, case | Target | Resolution | Error there | Steps |
| --- | --- | --- | --- | --- |
| explicit drag, free net | 2.0e-3 | 1/960 s | 1.4e-3 | 192 |
| relaxed drag, free net | 2.0e-3 | 1/30 s | < 1e-12 | 6 |
| verlet integrator, held chain | 1.0e-3 | 1/250 s | 6.0e-4 | 208 |
| euler integrator, held chain | 1.0e-3 | 1/8000 s | 5.8e-4 | 6652 |
| explicit drag, water stepped less often | 1.0e-3 | no rung of the ladder | — | — |
| relaxed drag, water stepped less often | 1.0e-3 | 1 water step per 2 fine ticks | 3.9e-4 | 48 |
| explicit drag, anchored rope | 5.0e-4 m | 1/120 s | 3.3e-4 m | 30 |
| relaxed drag, anchored rope | 5.0e-4 m | 1/480 s | 2.5e-4 m | 120 |

Ladders: 1/30 … 1/1920 s (free net, relative speed after 0.2 s, as a share of
the stream speed); 1/125 … 1/32000 s (held chain, energy norm after 1.3
periods; steps are lattice ticks); water strides 8, 4, 2, 1 at 1/480 s (steps
are water steps); 1/60 … 1/1920 s (anchored rope at 0.9 U*, position of its
tip after 0.25 s, during which it moves 19 mm).

What the table says, and does not:

- On the **free net** the relaxed law is the closed form itself, so it is
  exact there and takes 32 times fewer steps than the explicit law at this
  target. That is a property of this case, not of the law.
- On the **anchored rope** the order is reversed: the node is held by its
  links, the gap `u − v` does not decay, and it is the explicit law that is
  right for a held node. The relaxed law needs 4 times as many steps. Both
  are first order there (error ratio 2.1 a rung).
- The rope has **no closed form**: each law is measured against itself at
  1/7680 s. The two references differ by 2.2e-5 m, which is the floor of that
  comparison.
- Verlet against Euler is a comparison of lattice integrators at equal error
  (32 times fewer steps), not of coupled models.

## Cost

`node web/support/coupling-bench.mjs`, two-core container without GPU, Node 22;
microseconds per window (one lattice step, one water step, relaxed drag),
median (99th centile) over windows 200–1000. The first 200 windows cost up to
twice the median; isolated peaks of 4–8 ms occur.

| Nodes | Cells | Window |
| --- | --- | --- |
| 8 | 64 | 26–28 (75–229) |
| 64 | 256 | 62 (268–323) |
| 256 | 1024 | 207 (1100–1155) |
| 256 | 4096 | 331–349 (1346–1465) |

## Limits

- Of a port, not of what stands behind it: explicit, staggered, first order, a
  slower side read as it last was, two sides and one number. The
  [network](coupling-network.md) has none of these limits.
- The reach is 1D, one metre wide, and does not lift what is in it. Water in two
  directions that bears, pushes and drags a lattice is
  [another side](lattice-world.md#in-water).
- A reversed coupling that stays conservative passes the port's checks: only
  an oracle or an energy balance tells it apart. The port is not a proof of
  the law.
- Exact resume is promised on the same build only.
- In Rust there is the network, with its lattices (`crates/lattice`), not the
  port. The figures above are those of one unnamed machine; the
  [lattices](spring-lattice.md#what-it-costs) have some on a named one.

Controlled defects for this lot, replayed by
`node scripts/check-controlled-defects.mjs --issue 177`: fifty-seven, across
`spring-lattice.js`, `coupling-port.js`, `coupling-sides.js`,
`shallow-water.js` (a flux that makes water) and the existing
`hydrostatic-plate.js` (water load cut or reversed, bed motion cut or
reversed, a plate published before the water accepts).
