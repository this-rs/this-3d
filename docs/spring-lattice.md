# Spring lattice: ropes, sheets and cloth that bend, fold, catch the wind and tear

`@this-rs/3d/spring-lattice` (`web/src/spring-lattice.js`) is a bounded
mass-spring lattice on a fixed step. Point masses are joined by links that
stretch, damp and break; bends keep them in line; faces catch the wind; beads
keep off each other. It has no renderer and knows no world, so that it can be
checked against what is known in closed form:

| To | See |
| --- | --- |
| lay it on what a World holds, hang it from a body, tie a body to it | [lattice-world.md](lattice-world.md) |
| put it in water | [lattice-world.md](lattice-world.md#in-water) |
| join it to another solver | [coupling-network.md](coupling-network.md), [coupling-port.md](coupling-port.md) |
| draw it, in Three, in Leptos or as numbers | [lattice-drawing.md](lattice-drawing.md) |

```js
import {clothLattice, createSpringLattice} from '@this-rs/3d/spring-lattice';

// A sheet of a material: pascals, metres, kilograms a cubic metre.
const spec = clothLattice({dt: 1/960, gravity: [0, -9.81, 0], columns: 17, rows: 11, spacing: .075, young: 5e5, thickness: .0016,
  density: 420, along: [0, -1, 0], damping: .03, breakStrain: .3, pinned: [0, 17, 34], air: {density: 1.2}, contact: {radius: .03}});
const flag = createSpringLattice(spec);
const {broken} = flag.step({wind: [8, 0, 2], pins: [{node: 0, position: [0, .01, 0]}]});
flag.state();        // positions, velocities, whole links, ledgers
flag.components();   // which piece each node belongs to
flag.reaction(0);    // what the pin supplies, in newtons
flag.account();      // joules: what is there, plus what went, less what came. It does not change
const saved = flag.checkpoint();   // JSON; createSpringLattice(spec, {checkpoint: saved}) or flag.restore(saved)
```

`ropeLattice`, `sheetLattice` and `clothLattice` author the common shapes.
Anything else is a document: `nodes`, `links`, `bends`, `faces`, `air`,
`contact`.

## What it is made of

- **Links** pull along themselves as they are stretched, and push when they are
  squeezed. `damping` slows how fast they do either.
- **Bends** join three nodes. The energy of one is `½ k (q − rest)²`, where `q`
  is `2 sin(θ/2)` for an angle θ between its two sides: all its forces follow
  from sums, products and square roots. A squeezed line stays straight up to
  Euler's load, and buckles beyond.
- **Folds.** A bend with a `yield` keeps what it is forced beyond it.
- **Air** pushes a face along its normal as the square of the speed at which it
  meets it, and drags it along as the square of the speed at which it slides
  over it. The wind is one velocity, or one for each face.
- **Contact.** Nodes that no link joins are beads of a `radius`. Two that would
  meet within a tick are kept from it, without a bounce, and rub (`friction`).
  Each pass limits the accumulated tangential impulse to the friction
  coefficient times the current normal impulse. When another contact takes
  the load, the first one gives up its grip. This also applies to a bead
  in contact with a World body.
  A sheet whose beads have a radius of nearly half a link (0.45 of one in the
  tests) never goes through itself.
- **Breaking.** A link breaks at the end of the tick in which its stretch first
  exceeds `breakStrain` of its rest length. With a `toughness`, in joules, it
  weakens from there instead: its tension falls in a straight line until it has
  taken that much, elastic part included, and then it parts. Let go halfway, it
  keeps the stiffness it has left. Nothing heals. What goes along a broken link
  goes with it: its bends, its faces.

## A step

Velocity Verlet by default (`integrator: 'euler'` is symplectic Euler, of first
order). `forces` hold for the tick, `impulses` are given in the middle of it,
`pins` say where pinned nodes are at its end, `wind` how the air goes, and
`retire` who leaves, by whole pieces.

- **Refused before anything changed**: a force on a pinned node, a pin that is
  not one, a repeated node, a number that is not finite, a piece that still
  hangs from the rest, or a step after which something would be beyond
  ±`LATTICE_LIMIT` (10⁶ m, 10⁶ m/s).
- **`stableStep(spec)`** is the longest step that holds, told beforehand.
- **`ahead(input)`** says at what speeds the nodes are about to set out, before
  any impulse: whoever keeps them from something needs to know that, and
  nothing changes. The `step` that follows with the same input takes up where
  it left. If any mid-step impulse is nonzero and the lattice has bead
  contact, the solver checks the new velocities for contacts again before
  moving the nodes. This costs a second search on those ticks.
- **`rebase(by)`** tells every place from another zero.

## Every joule and every newton-second

`state().ledger` counts, term by term, what came and what went: the work of
`external` forces, of `pins` and of the `wind`; what dampers `dissipated`, what
tearing `released`, what was `folded` and `collided`, what was `handed` over
with a piece, `reframed` with the zero of heights; and, apart from all that,
what the `scheme` itself made or lost, which is an error, and goes as the square
of the step. The sum closes to the last digits. The momentum that the free nodes
had from outside is in `impulse`, `forced` and `taken`.

A checkpoint (`this.spring-lattice/1`) is bound to the authored lattice and to
the build ([checkpoint-producer.md](checkpoint-producer.md)). One of another
lattice, of another build, or damaged, is refused and changes nothing.

At most 4,096 nodes, 16,384 links, 16,384 bends and 8,192 faces.

## The native twin

`crates/lattice` (`this-3d-lattice`) reads the same documents, refuses the same
ones in the same words and finds the same bits: `node
scripts/check-lattice-parity.mjs` puts 879 cases through both, among them 260
lattices of any shape that fold, tear, collide, leave by pieces and are told
from another zero, 159 authored shapes, 160 spoiled documents, 140 networks and
160 skins. What comes of each is compared as text, after every tick. The same
flag stepped by Rust in WebAssembly and by JavaScript in one page is the same
too, 800 ticks and a tear later.

## What is verified

`cd web && node --test test/spring-lattice.test.mjs test/lattice-cloth.test.mjs`

| Property | Oracle, which knows nothing of the code | Measured |
| --- | --- | --- |
| Waves | The exact normal mode of a held chain, error in energy after 1.3 periods | Verlet 6.0e-4, 1.5e-4, 3.7e-5, 9.4e-6 of the amplitude at 1/250 … 1/2000 s; Euler 1.9e-2 … 2.3e-3 |
| Statics | A hanging rope: each link carries what is under it. A hanging cloth: the pins carry it all | nodes within 1e-7 m, a pin within 5e-5 N of 13.734; cloth within 5e-4 N of 15.892 |
| Buckling | Euler's load of a held line of beads: below, it swings; above, it parts at a known rate | swing −0.99 for −0.99 at 0.9 of the load; growth 3.7624 for 3.7624 at 1.1 of it |
| A rod held at one end | The heavy elastica, by shooting | the tip within 5.5e-4, 1.3e-4, 3.1e-5 of its length with 8, 16, 32 links when it is stiff, 1.0e-2 … 5.2e-4 when it hangs almost straight down |
| A plate | One stiffness whichever way it is bent; Navier's series for one that rests on its four sides | 0.979 to 0.990 of it, over six directions; sag 5.1 % off, then 1.3 % at half the spacing |
| A material | Pulled, it is longer by stress over modulus and narrower by a third of that; skewed, 3/8 of the modulus | 1.0000e-3 for 1e-3, 3.332e-4 for 3.333e-4, 0.375 |
| Air | A sheet that falls flat reaches the speed at which it is borne; one held along its top leans until the push of the wind balances its weight | 7.9e-4, 1.9e-4, 4.8e-5 off 2.62 m/s at 1/60, 1/120, 1/240 s; leans of 14.22°, 47.70°, 65.11° for 14.20°, 47.68°, 65.48° |
| Breaking | `k × strain × rest` = 16 N, pulled slowly; twice the static stretch, let go at once | breaks at the tick foreseen; 1.99 times the static stretch breaks, 2.01 holds |
| Tearing | The work done on a link that parts slowly is its toughness; a mass thrown at the end of one tears it if it has that much energy | 0.03001 J for 0.03; six in line, one parts and takes 1.026 of its own; thrown at 0.97 of the toughness it holds, at 1.03 it parts, at two stiffnesses |
| A fold | Work of a constant moment beyond what the bend bears | what it keeps, to 1e-12; what that took, to 5e-5 J |
| Contact | Two beads off centre: no bounce, the slip loses `friction` times as much, momentum kept; two hundred pairs at up to 30 m/s, each as if alone; a strip that heaps up on itself, looked at edge by triangle | to 1e-12; 84 met, to 1e-9 m; never nearer than 0.986 of two radii, and never through itself |
| Mid-step collision | Two 1 kg beads, 5 cm radii, 20 cm apart. The first gets 30 N·s before a 10 ms drift. | 10 cm apart with speeds of 20 and 10 m/s. 450 J supplied and 200 J dissipated. |
| Momentum | Direct sums | within 1e-13 over 3,000 ticks, free; force × time + `impulse` within 1e-12, hung |
| Every joule | All of the above in one run of 1.5 s | 3.7e-12 J unaccounted for of 9.46 J moved; the error of the scheme, told apart, a quarter at half the step; what a damper took, against the closed form: 2.2e-4, 5.5e-5, 1.4e-5, 3.4e-6 J |
| A piece that leaves | A twin that keeps it | the rest does not notice, to the bit; what it took along is what it had |
| The longest step | A long line shaken by a hair | holds at 0.999 of it, bursts at 1.002 |
| Resume | The run that was not stopped | the same bits, between two breaks, afresh and in place |

Controlled defects: `node scripts/check-controlled-defects.mjs --issue 177` and
`--issue 332`.

## What it costs

`node web/scripts/lattice-cost.mjs` and `cargo run --release -p this-3d-lattice
--example lattice_cost`: milliseconds, median, on two named machines. **Xeon**:
two virtual cores of an Intel Xeon at 2.10 GHz, Node 22. **M1**: an Apple M1 lent
by GitHub (virtual, macOS 26), Node 24, run
[51239373562](https://github.com/this-rs/this-3d/actions/runs/51239373562).
Nothing here uses more than one core.

The solvers reuse three arrays for step rollback (72 bytes per node in
total) and skip the rupture scan when no link can break. The JavaScript
solver also reuses the contact grid. Only its bucket heads need clearing
before the next search, since each grid entry is written before insertion.

| One tick of a sheet | JavaScript, Xeon | JavaScript, M1 | Rust, Xeon | Rust, M1 |
| --- | --- | --- | --- | --- |
| 8 × 8 nodes, links alone | 0.017 | 0.017 | 0.015 | 0.010 |
| 16 × 16 | 0.12 | 0.12 | 0.066 | 0.046 |
| 32 × 32 | 0.49 | 0.53 | 0.27 | 0.21 |
| 64 × 64 | 2.0 | 1.9 | | |
| 32 × 32 that bends | 0.95 | 0.82 | 0.57 | 0.39 |
| 32 × 32 in the wind | 1.04 | 0.88 | 0.58 | 0.45 |
| 32 × 32 with beads | 0.76 | 0.71 | 0.56 | 0.44 |
| 32 × 32, all of it | 1.79 | 1.66 | 1.17 | 0.91 |

| One frame of the sheet of 32 × 32 | Xeon | M1 |
| --- | --- | --- |
| Whole: 4,092 triangles | 0.20 | 0.15 |
| One link in ten broken: 27,364 triangles | 0.75 | 0.71 |
| The same, others broken in each frame | 4.05 | 4.03 |

| One step of a World, 60 to the second | Xeon | M1 |
| --- | --- | --- |
| The World alone, with its ball | 0.014 | 0.016 |
| With a sheet of 17 × 17 on the ball, 8 ticks | 5.4 | 4.6 |
| 33 × 33, 8 ticks | 20 | 22 |
| 33 × 33, 4 ticks | 8.9 | 8.8 |
| A cloth, a curtain that a ball tears, a weight on a rope: 1,079 nodes, 8 ticks | 36 | 42 |
| A net of 16 × 16 in water of 32 × 32 cells, one tick | 1.4 | 1.4 |
| A rope of 33 nodes that holds a weight harder than its step allows, one tick: 7.1 tries | 0.36 | 0.37 |

The same story in three browsers on that M1, 900 steps of it: 40, 34 and 39 ms a
step in Chrome 159, Firefox 162 and Safari 27.2, under a millisecond to send what
is drawn, and 2.1 ms of its graphics processor (told by Chrome alone).

A cloth of 289 nodes on what a World holds is a third of a frame here, one of
1,089 a frame and more: this is for a few cloths near the eye, not for a town of
them. CI holds seven of these figures to a budget.

## Limits

- **A lattice of springs is one material**: it narrows by a third of what it is
  stretched, whatever one would like.
- **The step is explicit.** A cloth twice as fine, of the same material, needs
  half the step: real cotton is out of reach, and a cloth in a game is one that
  stretches more than cotton does. `stableStep` says what is asked for.
- **Beads touch, not the cloth between them.** Two beads that a link joins never
  touch each other, and a cloth whose beads are much narrower than its links can
  be gone through between them.
- Between two breaking strengths the outcome depends on the step: the 6 × 4
  sheet of the tests, thrown apart at 2 m/s, breaks six links at 1 ms and four
  at half of that.
- Air is a pressure on each face by itself: no lift by what goes round, no
  shelter of one behind another.
- Exact resume is promised on the same build only.
