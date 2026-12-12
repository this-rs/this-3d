# Steering a school of animals

`@this-rs/3d/school` samples a force per dynamic body at a common World tick.
A member can follow the gradient of an environmental signal, maintain distance
from its neighbours and match their motion. Use zero gravity for a freely
swimming school. Gravity and buoyancy remain under host control.

```js
import {createSchool} from '@this-rs/3d/school';

const steer = createSchool({
  bounds: {min: [-5, 1, -5], max: [5, 6, 5]},
  radius: 2, separationRadius: .7, maxSpeed: 2,
});

// Host supplies live body IDs and a field sample at the same tick.
function advance(world, ids, gradientAt) {
  const members = [];
  for (const id of ids) {
    const state = world.rigidBodyKinematics(id);
    if (state) members.push({state, gradient: gradientAt(state.centerOfMass)});
  }
  return world.step([], {wrenches: steer(members)});
}
```

Set `gradient` to `[0, 0, 0]` for social behaviour alone. Supply disjoint
body IDs or combine contributions before stepping, as World accepts one
wrench per body per tick. The sampler ignores angular motion. It never writes
to World and has no hidden state to restore. Omit removed bodies on the next
tick. The sampler rejects mixed ticks and duplicates. World rejects an entire
stale batch even if all its samples share a tick.

## One step

For each centre of mass, all other centres strictly within `radius` contribute
to mean relative position and velocity. `cohesion` and `alignment` scale those
means. Each neighbour within `separationRadius` adds outward acceleration
of magnitude `separation × (1 − distance / separationRadius)`. At exact
coincidence the lower lexical ID steers toward negative X and its partner
toward positive X. Up to 256 bodies are processed in lexical ID order,
with one distance test per pair and a maximum of 32,640 tests per step.

The steering acceleration also includes `−damping × velocity` and
`attraction × g / (1 + |g|)`. Here `g` is the world-space gradient in
host-selected units. A unit gradient gives half the configured acceleration.
Rescaling field units changes the response.

The optional axis-aligned bounds apply an inward acceleration on each axis
within a margin of half the smaller of the neighbour radius and that axis's
extent. It increases linearly from zero to `maxSpeed² / margin` at each face,
then stays constant outside. Use physical colliders for hard confinement.

At 60 Hz the sampler clamps the predicted velocity to `maxSpeed`, computes
the force that would reach it in one free step and caps its norm at
`maxForce`. A heavy body can require several steps to slow down. Collisions,
gravity and other forces also affect actual speed. This is a behavioural
model with active propulsion. It has no biological calibration, momentum
budget for the surrounding water, obstacle perception or occlusion.

| Setting | Default | Range and unit |
| --- | ---: | --- |
| `radius` | 2 | 0.001–10,000 m |
| `separationRadius` | min(0.5, radius) | 0–radius m |
| `separation` | 5 | 0–10,000 m/s² per neighbour |
| `cohesion` | 0.8 | 0–10,000 s⁻² |
| `alignment` | 1.5 | 0–30 s⁻¹ |
| `attraction` | 3 | 0–10,000 m/s² |
| `damping` | 0.8 | 0–30 s⁻¹ |
| `maxSpeed` | 3 | 0.001–1,000 m/s |
| `maxForce` | 100 | 0–1,000,000 N |
| `bounds` | off | min and max within ±10,000 m, each extent ≥ 0.001 m |

Run `node --test web/test/school.test.mjs` after installing the Web package
dependencies. A zero-gravity reference case applies a constant gradient at
rest and checks that 1 m/s² yields 1 m/s after 60 ticks, including a restart
at tick 30. The remaining tests isolate the rules, ceilings and order
independence.
