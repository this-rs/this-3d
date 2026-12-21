# Spring lattice: ropes and sheets whose links break

`@this-rs/3d/spring-lattice` (`web/src/spring-lattice.js`) is a bounded
mass-spring lattice on a fixed step: point masses, links with stiffness,
damping and an optional breaking strain, pins that the caller may move, and
forces the caller may apply. It has no renderer, no collision and no world: it
is the deformable and fracturing solver of [#177](https://github.com/this-rs/this-3d/issues/177),
kept apart so that it can be checked against closed forms before it is coupled
to anything (see [coupling-port.md](coupling-port.md)).

```js
import {createSpringLattice, sheetLattice} from '@this-rs/3d/spring-lattice';

const cloth = createSpringLattice(sheetLattice({dt: 1/480, gravity: [0, -9.81, 0], columns: 9, rows: 9, spacing: .1,
  along: [0, -1, 0], mass: .02, stiffness: 800, shear: 300, damping: .6, breakStrain: .3, pinned: [0, 8]}));
const {broken} = cloth.step({forces: [{node: 80, force: [0, 0, .5]}], pins: [{node: 8, position: [.9, 0, 0]}]});
cloth.state();        // positions, velocities, intact links, ledgers
cloth.components();   // which piece each node belongs to
cloth.reaction(0);    // what the pin supplies, in newtons
const saved = cloth.checkpoint();   // JSON; createSpringLattice(spec, {checkpoint: saved}) or cloth.restore(saved)
```

## Contract

- **Step.** Velocity Verlet by default (`integrator: 'euler'` is symplectic
  Euler, first order). A tick is refused, before anything changed, when its
  input is not admissible (a force on a pinned node, a pin move on a free one,
  a repeated node, a non-finite number) or when the lattice would leave
  ±`LATTICE_LIMIT` (10⁶ m, 10⁶ m/s): the lattice goes back to where the tick
  found it and throws `RangeError`.
- **Rupture.** A link breaks at the end of the tick in which its stretch first
  exceeds `breakStrain` of its rest length. It carries that tick to its end,
  then is gone for good. Only stretch breaks a link; a squeezed one holds.
- **Pins.** A pinned node moves only when a step names it. During that tick it
  has the steady speed of its move, so the dampers of its links feel it.
- **Ledgers.** `state().ledger` holds the work of the applied forces
  (`external`), the work of moved pins (`pins`), what the dampers took
  (`dissipated`), the elastic energy broken links held when they broke
  (`released`) and the momentum the free nodes took from pins and gravity
  (`impulse`). With `energy()`, every joule is in one of
  kinetic + elastic + potential + dissipated + released − external − pins.
- **Checkpoint.** `this.spring-lattice/1`, bound to the authored lattice and to
  the build (`producer`, numeric `stateCodec`, see
  [checkpoint-producer.md](checkpoint-producer.md)). A checkpoint of another
  lattice, another build or a damaged one is refused and changes nothing.
- **Bounds.** At most 4096 nodes and 16384 links.

`ropeLattice` and `sheetLattice` author the two common shapes; a sheet's
`shear` adds both diagonals of every square.

## What is verified

`cd web && node --test test/spring-lattice.test.mjs` (9 tests, about a second).

| Property | Oracle (independent of the code under test) | Measured |
| --- | --- | --- |
| Convergence | Exact normal mode of the discrete held chain, `w = 2 sqrt(k/m) sin(pi/(2(N+1)))`, error in the energy norm after 1.3 periods | Verlet 6.0e-4, 1.5e-4, 3.7e-5, 9.4e-6 of the amplitude at 1/250 … 1/2000 s (ratio 4.0); Euler 1.9e-2 … 2.3e-3 (ratio 2.0) |
| Spatial resolution | Continuous string of the same length and wave speed: the chain's frequency is low by `1 − sin(x)/x`, `x = pi/(2(N+1))` | 5.1e-3 at N = 8, 1.4e-3 at 16, 3.8e-4 at 32 |
| Statics | Hanging rope: link j carries the nodes below it. Hanging cloth: the pins carry the weight | rope nodes within 1e-7 m, pin within 5e-5 N of 13.734 N; cloth within 5e-4 N of 15.892 N, equal shares |
| Momentum | Direct sums; no pin, no gravity; then gravity, two pins and a force | free sheet: linear and angular momentum within 1e-13 over 3000 ticks; hung sheet: free-node momentum = force × time + `impulse` within 1e-12 |
| Threshold, slow pull | `k × strain × rest` = 16 N between two ticks of a 0.15 mm pin move | breaks at tick 134 = ⌊0.02/0.00015⌋ + 1; 15.96 N held on the last intact tick; pin work = released energy within 1e-12 J |
| Threshold, sudden load | A mass let go on an unstretched link swings to twice its static stretch | peak within 1e-6 of `2 m g / k`; a threshold at 1.99 × static breaks (tick 190), at 2.01 × holds |
| Topology | Breadth-first walk over intact links, every tick; the links that cross the cut | a 6×4 sheet thrown apart at ±3 m/s breaks exactly its 10 crossing links (4 structural, 6 diagonals) into 2 pieces; at ±1 m/s it holds |
| Conservation across rupture | Energy account; total momentum | remainder 6.9e-3 J of 5.4 J at 1 ms, 4.2e-4 J at 0.25 ms; total momentum 0 within 1e-13; the halves leave with equal and opposite momentum |
| Every joule | Forces, a moving pin, damping and six ruptures in one run | remainder 1.6e-2 J of 8.3 J moved at 2 ms, 9.3e-4 J at 0.5 ms |
| Resume | Uninterrupted run | bit-identical state, ruptures and ledgers after a JSON round trip saved between two ruptures, afresh and in place; ten damaged checkpoints and one of another lattice refused, lattice unchanged |
| Stability bound | One mass on one link, `w dt < 2` | at 1.9 the swing stays within 4 cm for 4000 ticks; at 2.1 it grows until the step is refused (state unchanged, refused again) |

Controlled defects: `node scripts/check-controlled-defects.mjs --issue 177`
replays, among others, twenty-one defects in this file (a link that pulls its two
ends unequally, a broken link that still pulls, a threshold in metres, a
squeezed link that breaks, ledgers that forget a term, a resume that forgets
the ruptures…); each must make a named test fail.

## Cost

`node web/support/coupling-bench.mjs`, two-core container without GPU, Node 22;
microseconds per tick, median (99th centile) over ticks 200–1000. The first
200 ticks cost up to twice the median, with peaks of several milliseconds.

| Sheet | Nodes | Links | Tick | Checkpoint |
| --- | --- | --- | --- | --- |
| 8×8 | 64 | 210 | 22 (100–113) | 12 |
| 16×16 | 256 | 930 | 98 (223) | 31 |
| 32×32 | 1024 | 3906 | 450 (580–880) | 108 |
| 64×64 | 4096 | 16002 | 2400–2535 (3140–3302) | 800–836 |

## Limits

- No collision, with a world or with itself; no bending stiffness; no wind.
  A squeezed link does not buckle. A lattice is not a `World` participant.
- The damper ledger is first order in the step: at 1/240 s it closes to about
  4 parts in 10⁴ of what it counts (rope above: 1.3e-4 J of 0.35 J).
- Link dampers hardly slow a motion that stretches nothing: the hanging cloth
  still breathes by a part in 10⁵ of its weight after 30 s.
- Near a rupture threshold the outcome depends on the step: the 6×4 sheet at
  ±2 m/s breaks 6 links at 1 ms and 4 at 0.5 ms. Thresholds above are checked
  away from that band.
- Exact resume is promised on the same build only.
- No native (Rust) counterpart; `src/materials.rs` is a different, axial model.
- Costs are from one unnamed machine; no named-hardware measurement.

Deferred work is listed in [#332](https://github.com/this-rs/this-3d/issues/332).
