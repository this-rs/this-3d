# Coupled worlds

A single [JSON scenario](../web/examples/vivarium/scenario.json) drives a moving
source, a volumetric field, a school of rigid bodies and a playable actor.
The outer format is `this.coupled/1`. Its `world` is an ordinary `this.world/1`
with its scene and simulation intact. Existing World documents and validators
keep their original contracts.

## Running the scenario

Follow the [vivarium instructions](../web/examples/vivarium/README.md) to play.
For headless use, run `bash wasm/build.sh --field` at the repository root,
install the dependencies in `web/`, then use this ES module from `web/`.

```js
import {readFile} from 'node:fs/promises';
import {createCoupledWorld} from '@this-rs/3d/coupled-world';

const source = JSON.parse(await readFile('examples/vivarium/scenario.json', 'utf8'));
const wasm = await readFile('build/field.wasm');
const w = await createCoupledWorld(source, {wasm, journalLimit: 120});
try {
  for (let i = 0; i < 60; ++i) w.step();
  console.log(w.tick, w.totals(), w.sample(w.pose('beacon').position));
} finally {
  w.dispose();
}
```

The optional WASM module comes from the same Rust sources as the native
solver. The npm package ships the JS adapter. A downstream host builds and
supplies its own trusted binary from the matching revision. In a secure browser
context pass `new Uint8Array(await response.arrayBuffer())`. No scene-provided
code, implicit download or numerical fallback. The motion-only binary is
independent.

## Clock and ownership

1. Read the committed poses, velocities and field at tick *t*. The optional
   [school](school.md) samples the gradient of A at each live member's centre
   of mass. Host wrenches override steering on the corresponding body for one
   tick. This lets a [grip](world-grip.md) or a controller take over a member.
2. Stage deposits at the current pose origins, then run diffusion and exchange
   for 1/60 s. Future poses never influence the current step.
3. World validates commands and wrenches, advances Rapier and records the
   actual applied wrenches. Only then publish the staged field. An invalid
   batch advances neither state. A removed entity stops emitting from the
   next tick. A source outside the domain emits nothing.
   The field and the World are two sides of a
   [coupling network](coupling-network.md). `exchange()` returns what has passed
   between them, the substance that bodies gave off and the momentum the school
   pushed the medium with, and what the account of the field missed.
4. Read the returned World receipt or sample the new state. A host may attach
   [Obrain memory](embodiment.md) to an actor. A pending decision can coexist
   with host forces through `scheduler.step(manual, {wrenches})`. Global field
   state stays private to the host. A model receives only the data the host
   explicitly grants it.

`checkpoint()` returns a trusted structured-cloneable
`this.coupled.snapshot/1`. Supply it as `snapshot` on restore. The same
world and catalog, [checkpoint producer](checkpoint-producer.md), field and
school documents, simulation tick and SHA-256 of the WASM bytes are required.
Preserve typed arrays in the inner World checkpoint. A host keeps its input
state, pending decisions and persisted observations separately. For replay
on this build, feed the accepted commands and wrenches from tick *t + 1* into
step *t* or reproduce the same host decisions. The journal is bounded. An
updated producer rejects old opaque snapshots, including plain World saves.

## Field contract

| Input | Meaning |
| --- | --- |
| `size`, `origin`, `spacing` | Positive integer XYZ counts, lower corner in metres, cubic cell width 10⁻⁶–10⁴ m. The Web limit is 32,768 cells. |
| `diffusion`, `rates` | Two diffusivities in m²/s and forward/reverse A ⇌ B rates in s⁻¹. Use zero to disable a process. |
| `seeds` | Up to 4,096 initial deposits with world `position` and `amount: [A,B]`. |
| `sources` | Up to 256 distinct simulated actor or body IDs with `perSecond: [A,B]`. |
| `school` (outer document) | Optional distinct dynamic `bodies` and a [steering config](school.md). Omit to use a field alone. |

Web coefficients, initial amounts and emission rates are finite, nonnegative
and at most 10¹². Grid origins lie within ±10⁶ m per axis. The domain includes
the lower face and excludes the upper face on each axis. Deposit amounts
are distributed trilinearly between cell centres, clamped to the last centre
near a wall, then divided by cell volume. `values()` returns detached Float64
concentrations, first A then B, with offset `x + nx * (y + ny * z)`.
`sample(position)` returns both concentrations and the interpolated central
difference gradient of A using reflecting ghost cells. Outside, it returns
`undefined` and the school uses zero gradient. `totals()` integrates both
concentrations over cell volumes.

## Native solver and numerical scope

`this_3d::field::Grid::step` uses caller-owned input and output slices of
`len_values()?` doubles each. The finite-volume diffusion pass has closed
walls and six face neighbours. With `d = Σ min(size[i] - 1, 2)`, require
`d * (D * dt / h²) <= 1` for each diffusivity. An unstable step returns an
error before publication. The local reaction pass solves the implicit Euler
system for one-for-one exchange. The split method is first order in time.
A+B is conserved up to roundoff after accounting for external sources.

Native Rust also exposes [step_with_flow](../src/field/transport.rs).
It first transports each species with the existing MAC donor-cell scheme
using another caller-owned scratch slice. It requires a matching closed box,
locally balanced face speeds and an admissible outgoing Courant number.
The flow stays fixed during this operation. There is no velocity feedback.
The Web field runs without advection. A moving source leaves a trail through
successive deposits. Obstacles in the rigid world do not obstruct diffusion.

## Evidence and limits

- [Rust diffusion and exchange](../tests/field.rs) checks a continuous
  three-dimensional cosine mode. Halving the cell width and quartering the
  time step reduced peak error from 0.02671 to 0.00726 to 0.00185 on grids
  of 4³, 8³ and 16³. A separate 500-step run bounds relative A+B drift at
  10⁻¹³ for unequal diffusivities.
- [Native transport](../tests/field_flow.rs) checks a unit-Courant permutation,
  velocities from a projected fluid step, refinement against continuous
  rotation and rejection without publishing a partial field.
- [Integrated trials](../web/test/coupled-world.test.mjs) compare two runs
  with identical beacon motion. After 480 steps the 18 bodies averaged
  1.964 m from the beacon with the attraction gain at 6 and 3.161 m with
  the gain at zero. The initial 8 units plus 28 units/s for 8 s give 232
  units across A and B. A separate test resumes a checkpoint mid-carry
  and compares the subsequent receipts, poses and full field exactly.

These checks cover this discretization and one illustrative behaviour.
The two anonymous tracers have no heat, phase or species-specific kinetics.
The school has no biological calibration. Validating a physical system
requires its own units, boundary conditions, convergence and measured data.
