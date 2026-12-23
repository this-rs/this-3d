# Coupling network: many solvers, several quantities, one publication

`@this-rs/3d/coupling-network` (`web/src/coupling-network.js`) joins up to
sixteen solvers that exchange what is conserved: momentum, angular momentum,
volume, energy, matter. Each keeps its own state and its own step. The network
holds the clock, asks each law how much passes, lets each side step on its own
period, checks every account, and publishes all the new states together or none.
It is the [coupling port](coupling-port.md) for more than two sides and more
than one quantity; the sides and the laws of a port are admitted as they are,
and the result is the same to the last bit.

```js
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {latticeSide} from '@this-rs/3d/lattice-world';
import {basinSide, waterOnLattice} from '@this-rs/3d/water-sides';

const network = createCouplingNetwork({
  dt: 1/480,
  quantities: [{name: 'momentum', unit: 'kg·m/s', components: 3}],
  sides: [latticeSide(net, {turns: false}), basinSide(pond, {period: 1/120, turns: false})],
  links: [{between: ['lattice', 'water'], quantities: ['momentum'], law: waterOnLattice({volume: 1e-4, drag: .5})}],
  scheme: 'foreseen',
});
const {passed, residual} = network.advance(network.tick, {given: {lattice: {wind: [3, 0, 0]}}});
network.report();       // what passed on each link, what each account missed, how far from closed at worst
network.checkpoint();   // JSON; createCouplingNetwork(config, {checkpoint})
```

## Contract

- **A quantity** has a name, a unit (`kg·m/s`, `kg·m²/s`, `kg`, `m³`, `J`,
  `mol`) and one to six components. Units are compared, never converted.
- **A side** says which quantities it exchanges and at how many places. Its
  state is a value that nobody writes to; `advance` returns another. That is
  what lets a window be given up half-way, or tried again.
- **A law** stands between two sides, reads what each shows, and fills what each
  receives. The two sums must cancel to a billionth of what moved, component by
  component, or the window is refused. A law that adds many shares up in one
  place returns how much that was, signs aside: where they all but cancel, what
  is left is no more exact than they were.
- **Accounts.** A side that gives `amount` and `supplied` is checked at every
  window: what it holds changed by what it received and what it says it had from
  elsewhere. `scale` says what its amounts are made of, for a side whose sums
  can cancel: a sheet that spreads has no momentum.
- **`last`.** One side may be unable to go back: a World, once stepped, has
  stepped. It is asked once, when all the others have agreed.
- **`after`.** A link may be read once one of its sides has stepped, and before
  the other does: the bed goes where the plate has gone.
- **`given[id]`** is handed to that side as it is, for one window.
- **Nothing half-done.** A side, a law, an account or an iteration that refuses
  leaves the states, the clock and the ledger as they were; the same call can be
  made again. Sixteen sides, sixty-four links, eight quantities.

## Three schemes

| | A side that steps less often is read | Order | For |
| --- | --- | --- | --- |
| `explicit` | where it was at its last step | first | what a port does |
| `foreseen` | where it has got to since, by its own `foresee`, given all that the links before have already given it | first, some twenty times nearer in the tests | cloth on bodies, nets in water |
| `iterated` | all step together, and the exchange is what the laws say before the step and after it, half and half | second; energy kept | two solvers that hold each other harder than their step allows |

The iteration mixes each try from the last six (Anderson's way), so that it is
found however hard the sides push back. It ends when what the laws say and what
was given agree to `tolerance` (10⁻¹² unless you say), or to the last digits of
what the sides hold: two that have come to agree pass each other next to
nothing, and there is nothing else to agree on. Where they hold each other so
hard that rounding alone makes more than that, a nudge of a thousand last digits
tells rounding from a law that has no answer; the second is refused.
`weight: 1` takes what the laws say after the step alone: first order, and
nothing swings.

## What stands behind it

| Couple | Sides | Passed |
| --- | --- | --- |
| [Cloth and rope in a World](lattice-world.md), in basins | lattices, water, the World | momentum, angular momentum |
| [A plate in a bed](hydrostatic-plate-1d.md), [in a basin](hydrostatic-plate-2d.md), [two](hydrostatic-plate-pair-2d.md) | the plates, the water | momentum, volume |
| [A body and the parcel that drags it](reciprocal-drag-1d.md) | the parcel, the World | momentum |
| [A field and bodies that give off and turn towards it](coupled-world.md) | the field, the World | what is given off, momentum |
| [A film, a basin, a tank and porous bodies](liquid-sides.md) | films, water, free surfaces, porous bodies | volume |

Each kept its interface and its results: over 23,337 ticks the plates are within
2.7 × 10⁻¹² of what they were when each had a step of its own, and refuse what
they refused; the drag and the field are the same to the bit. `exchange()` on
each tells what passed.

## What is verified

`cd web && node --test test/coupling-network.test.mjs test/coupling-couples.test.mjs`

| Property | Oracle | Measured |
| --- | --- | --- |
| Two sides, one number | The port, over four couples with periods of their own | equal to the last bit |
| Order | Two masses that drag each other: `exp(−c t / μ)` | explicit 2.1e-2, 1.0e-2, 5.1e-3, 2.5e-3; half and half 3.4e-4, 8.5e-5, 2.1e-5, 5.3e-6 |
| Stiffness | A drag that fifty steps would need to agree: the closed form of each scheme | to 1e-9, in four tries; step by step it bursts |
| Energy | A spring of ωΔt = 6 between two masses, ten thousand steps | within 3.2e-10; its beat is that of the scheme, and tends to that of the spring as the square of the step |
| Modes | Five masses in a row, two springs a side: every mode at its own rate | as the closed form |
| Several quantities | Momentum in three directions, and the heat that a drag makes | what motion loses the two gain, to 1e-13 |
| Foreseen | The same couple in small steps | off by 4.6e-5, 1.4e-5, 3.7e-6 where the last step alone gives 9.9e-4, 4.2e-4, 1.8e-4; exact for one that nothing else pushes |
| At rest | Two tanks joined by a pipe, seven strengths over ten decades, 3,000 steps | level to the last digits, in under seven tries a step |
| Refused | A twin that never met the refusal | the next window is the one that would have been, to the bit |

Rust: `crates/lattice` holds the same network (`Network`, `Side`, `Law`). 140
networks of points and lattices in the three schemes, among them twenty that
come to rest, are the same text as in JavaScript after every window (`node
scripts/check-lattice-parity.mjs`).

Controlled defects: `node scripts/check-controlled-defects.mjs --issue 332`.

## Limits

- **An iterated network steps all its sides together**, and none of them can be
  one that cannot go back: a World is coupled step by step, or foreseen.
- An exchange that jumps from one value to another where the sides agree (dry
  friction, a stop) is not something the iteration is made for: it may refuse
  the step.
- A coupling that is reversed on both sides conserves what it passes: only an
  oracle, or a balance of energy, tells it from the right one.
- Exact resume is promised on the same build only.
