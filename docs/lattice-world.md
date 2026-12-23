# Ropes, sheets and cloth in a World

`@this-rs/3d/lattice-world` (`web/src/lattice-world.js`) puts
[spring lattices](spring-lattice.md) in a [World](world-architecture.md): they lie on
what is there, wrap it, hang from it, tie bodies together, tear, and what tears
off goes on as a rigid body. What a lattice gives, the World gets, momentum and
angular momentum alike, and the other way round. The lattices step several times
while the World steps once; a [coupling network](coupling-network.md) keeps the
accounts.

```js
import {createWorld} from '@this-rs/3d/world';
import {createLatticeWorld} from '@this-rs/3d/lattice-world';
import {ropeLattice, sheetLattice} from '@this-rs/3d/spring-lattice';

const world = await createWorld(document), steps = 8, dt = 1 / 60 / steps;
const lattices = createLatticeWorld(world, {steps, lattices: [
  {id: 'cloth', spec: sheetLattice({dt, gravity: [0, -9.81, 0], columns: 17, rows: 17, origin: [-.5, 2, -.5], spacing: .06, mass: .002,
    stiffness: 60, shear: 30, damping: .03, bend: 2e-5}), radius: .025, friction: .5},
  {id: 'rope', spec: ropeLattice({dt, gravity: [0, -9.81, 0], segments: 12, from: [0, 3, 0], spacing: .1, mass: .01, stiffness: 900,
    damping: .3, pinned: [0]}), radius: .015, friction: .4, attach: [{node: 12, body: 'crate', point: [0, .2, 0]}]},
]});

// In place of world.step(commands, options): the same commands, the same options, and what each lattice is given.
const {receipt, lattices: told} = lattices.step(commands, {}, {cloth: {wind: [3, 0, 0]}});
told.cloth.broken;                    // links that broke, in link order
told.rope.given;                      // kg·m/s that the rope gave the World in this step
lattices.peek('cloth').positions;     // three numbers a node, in the World's place: what a drawing needs
```

## Contract

- **`steps`** (1 to 64, 8 unless you say) is how many ticks the lattices take in
  one of the World's; each `spec.dt` is that share of a sixtieth of a second.
  One that is too stiff for it is refused, with the number it needs. One to
  fifteen lattices, basins included.
- **Beads.** With a `radius`, every node is a ball of that size for whatever is
  in the World: bodies fixed, moving and moved, of any [shape](world-volume-queries.md),
  actors, heights, meshes, the terrain, the flat ground. `targets` and
  `excludeBodyIds` say what it may touch. A bead that would meet something
  within the tick is kept from it, without a bounce, and rubs as Coulomb says
  (`friction`). Two lattices do not see each other.
- **`attach`** holds a node to a point of a dynamic body, told from that body.
  Those of the configuration hold always; those of `given[id].attach` hold for
  that step instead. An empty list lets go.
- **`given[id]`** is for that step: `pins` (where a pinned node is at its end),
  `wind`, `forces`, `retire`, `attach`.
- **One step for all.** Whoever refuses, the World, a lattice, an account,
  nobody has moved, and the same step can be made again. The World goes last,
  since it cannot be undone. Nothing else may step it meanwhile: that is seen,
  and said.
- **The zero.** `options.origin` moves the zero of the World as
  [it always does](world-origin.md), and the lattices with it. Pins and forces
  of that step are told from the new one.
- **Kept.** `lattices.checkpoint()` and `world.checkpoint()` of one tick are all
  there is: put back together, the run goes on to the bit.

## Torn off

```js
if (lattices.lattice('cloth').components().includes(1)) {
  const {nodes, spawn, links, places} = lattices.piece('cloth', 1);
  lattices.step([], {spawns: [{body: 'rag', like: 'scrap', ...spawn}]}, {cloth: {retire: nodes}});
}
```

`piece(id, number)` makes one solid of the beads of a piece that hangs by
nothing: a box as long, as wide and as thick as they are, along their own axes
(a ball for one alone). It weighs what they weigh and leaves with their momentum
and their angular momentum; what they did among themselves is over, and
`energy` tells the motion before and after. `scrap` is any body that the
document [reserves for the host](world-host-spawn.md): the solid, the speed and
the spin are those of the birth. `links` and `places` are for whoever
[draws it](lattice-drawing.md#a-piece-that-a-body-carries).

## In water

A basin of [shallow water](shallow-water-2d.md) can be in the same network:

```js
createLatticeWorld(world, {steps: 8,
  basins: [{id: 'pool', basin: {nx: 12, nz: 12, dx: .4, dz: .4, boundary: 'reflecting', depth}, origin: [0, 1.4, 0], every: 4}],
  lattices: [{id: 'net', spec, radius: .015, water: {pool: {volume: 2.7e-4, drag: .2, resistance: .5}}}]});
```

- `volume` (m³) is the water that a node displaces: it is borne up by the weight
  of that water, and pushed down the slope of the surface as that water would
  be. A node that is half out counts for as much as a ball would.
- `drag` (kg/s) and `resistance` (kg/m) slow it against the water, as its speed
  and as the square of it: found at the end of the tick, so that no drag is too
  stiff.
- What the net takes along, the water loses, cell by cell; what it is lifted by,
  the ground bears. The account of the water closes with walls, slopes, dry
  ground and outlets: the solver says what those gave it
  (`momentumGiven()` of [the two solvers](shallow-water-2d.md)).
- `basinSide` and `waterOnLattice` (`@this-rs/3d/water-sides`) do the same
  without a World. `lattices.basin('pool')` is the water, cell by cell.

## How the two agree

Contacts and ties of a tick are found together, one after the other and twelve
times over, each with the mass and the inertia that the body behind it has at
that place. Between two steps of the World a body is read where it has got to:
pushed as it has been so far, and drawn by whatever else has drawn it for two
steps, its weight, a ground, another rope. What it gets in the end is one force
and one torque for the whole step, about where it will stand while they last.

## What is verified

`cd web && node --test test/lattice-world.test.mjs test/water-lattice.test.mjs
test/world-born-solids.test.mjs test/world-around.test.mjs`

| Property | Oracle, which knows nothing of the code | Measured |
| --- | --- | --- |
| A weight on a rope | Its weight; the length of a rope each link of which carries what is under it; the slowest mode of a loaded line of beads | 9.8097 N for 9.81; hangs within 2.3e-6 m; swings with 1.00023 of the period |
| Nothing is made | Two balls thrown apart and turning, tied by a slack rope: direct sums | momentum within 2e-6 kg·m/s, angular momentum within 1.6e-5 kg·m²/s, over 240 steps |
| It lies on anything | A sheet dropped on a ball, a capsule, a cylinder, a box, a hull, a compound, a mesh, heights, a terrain, the flat ground; asked of [another query](world-volume-queries.md) | no bead in by 2 % of its radius; what bears it is its weight within 2 % |
| Friction | A rope on a slope: `g (sin α − μ cos α)`; round a drum: `e^{μφ}` | to four digits, and what holds does not creep; 1.166, 1.603, 2.195 times as hard for 1.170, 1.602, 2.193 |
| Something fast | A ball of half a metre, thrown at a curtain at 10, 30 and 60 m/s | stopped; a bead is in it by 1.5, 11, 31 mm of 220 |
| A net | A ball that falls on one | thrown back; gets no more out of it than it brought |
| A piece | Momentum and angular momentum before and after | within 1e-8; a solid born so goes as one that the document had always had, within 0.44 mm after 150 steps |
| The zero moves | The same run, whose zero stays | the same to 1e-14 in the step that moves it; under 0.1 mm apart after forty steps and three moves |
| Kept, refused | The run that was not stopped; a twin that met no refusal | the same bits |
| Floats | Archimedes, for a ball sunk by `z`: `π z² (3r − z)/3` | within 2e-6 m, five weights |
| What weighs as water | The closed form of a long wave in a basin | goes with it within 4 %, and comes back to where it was |
| A float in a stream | `tan` = resistance over what lifts it | within 1 % |
| The water's account | Walls, hills, islands, outlets, over 900 cells pushed at once | closes to 1e-14 of what is there |

Controlled defects: `node scripts/check-controlled-defects.mjs --issue 332`.

## Limits

- **A lattice lets through what is thinner than its links are long.** Beads
  touch, not the cloth between them: for a ball to be caught, its radius must be
  well over that of the gaps. Two lattices go through each other, and a lattice
  touches itself only by its own [contacts](spring-lattice.md#what-it-is-made-of).
- **A fast body overlaps what it meets** for a few ticks, by the figures above:
  the World is told once a step.
- **A tie holds a point**, not a direction: a rope tied by one node turns about it.
- **Shallow water is one speed from the ground to the surface.** A net does not
  shelter what is under it. It displaces no water: the surface does not rise
  where it is, and `volume` only lifts.
- **The World tells places in single numbers**: a fraction of a micrometre a few
  metres off, more when it is far from its zero.
- A lattice in a World is JavaScript. The lattice, the network and the drawing
  have a [native twin](spring-lattice.md#the-native-twin); the native runner has
  no lattice in it.
- At most 256 bodies can be pushed in one step.
