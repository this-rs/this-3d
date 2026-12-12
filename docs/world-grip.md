# Carrying objects with a World actor

Use `@this-rs/3d/grip` on the host. A player, scripted policy or agent can request
a body ID and a hand offset. The host chooses the actor, eligible objects, reach
and force limits. Keep the helper and its wrench output on the host.

```js
import {createGrip} from '@this-rs/3d/grip';

const grip = createGrip(world, {actor: 'player', bodies: ['ball'], reach: 2.5});
const player = world.actor('player');

// Call once per simulation tick. Here the local input is synchronous.
// A remote request must retain the actual observation tick.
function advance(move, pressed) {
  const {tick} = player.observe();
  const proposal = grip.sample(pressed
    ? {body: 'ball', observedAt: tick, offset: [1, 0.5, 0]}
    : {body: null, observedAt: tick});
  const receipt = world.step([player.intent(move, tick)], {wrenches: proposal.wrenches});
  return {status: proposal.status, receipt};
}
```

A sample only reads committed poses. `holding` proposes a single force and
moment for this tick. Repeat while the button is down. `released` and
`unavailable` produce an empty array. Omitting the grip also releases the object.
A late, malformed or out-of-range command throws before any force is applied.
A failed step leaves no grip state to unwind.

## Access and physics

- `bodies` is copied at construction. Supply up to 256 distinct dynamic IDs.
  The original list still works when a restored world contains a removal
  receipt for a former body. Unknown, unauthorized, removed, hidden and
  unreachable objects all yield `unavailable` for a well-formed request.
- Offsets use world axes in metres from the actor's current capsule centre.
  Both the body's authored origin and the target must lie between 0.01 m
  and `reach` from that centre. Reach defaults to 2.5 m and allows 0.01–100 m.
  The actor must see the body. A [ray](world-rigid-ray.md) toward the origin
  must hit it first, so seeing a remote part of a hollow compound may be
  insufficient. [Sweeps](world-sweep-sphere.md) of radius 0.01 m from the
  actor to each endpoint check other authored solid bodies. These probes
  exclude sensors, terrain and actors. The actor's own observation still
  accounts for sight range and occlusion. These tests do not predict the
  whole object's path or guarantee clearance during a tick.
- A [point spring](world-point-spring.md) pulls the authored origin toward
  the target. A second damping sample at the origin matches the radial
  point velocity so it opposes only transverse slip, reducing orbit after
  the player stops. At coincidence the first sample already damps all slip.
  If the projected velocity exceeds the spring's allowed component range
  (±1,000 m/s), the grip yields `unavailable`. Combined force and torque
  share a scale factor to preserve the lever about the centre of mass.
- Defaults are `stiffness` 300 N/m, `damping` 30 N·s/m, `maxForce` 150 N and
  `maxTorque` 40 N·m. The point spring bounds apply, with positive stiffness
  and force cap required. A heavy load may stay on the ground. This soft
  handle exchanges energy with a prescribed target. It applies no reciprocal
  force to the character and places no hard constraint on orientation.
- The host arbitrates competing grips before calling `step`, which accepts
  at most one wrench per body. For replay, use the accepted
  `receipt.commands` and `receipt.wrenches`. Recreate the grip on restore
  for new input. The world does not store a held-button flag.

Run `cd web && node --test test/grip.test.mjs` for the moving carry under
gravity, release, checkpoint replay, closing gate, sight and reach, removed
objects, stale input and off-centre load checks.
