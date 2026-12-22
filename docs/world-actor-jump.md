# Supported capsule jump in a headless World

An authored actor can opt into a jump by setting `simulation.actors[].jumpSpeed` to an upward launch speed from 1 to 8 m/s. A jump-enabled actor requires strictly downward world gravity. Existing actors do not gain jumping by default.

```js
const command = world.actor('walker').intent([0.6, 0], world.tick, { jump: true });
const receipt = world.step([command]);
```

This is one current-tick request combined with the same bounded horizontal intent. It is not a continuous vertical control, force, buffer, or air jump. Check the actor event: `jump: 'launched'` when starting an upward attempt from current support, `'unsupported'` when already rising or no nearby upward support is detected, or `'disabled'` when the actor did not opt in. A valid but unsuccessful request is still recorded; omitting the request keeps the preexisting command/event shape. A fresh request each tick can trigger another jump once landing makes the actor eligible. There is no physical guarantee of positive movement if the capsule is already blocked overhead.

Support is checked with the actual capsule against current geometry: ground of at most 60°, no more than 9 mm above the height at which the actor stands ([actor locomotion](actor-locomotion.md)). Eligibility uses the starting pose of the tick, before horizontal motion or the same tick's kinematic path update reaches its destination; this is not a previous-frame flag or a coyote-time rule. Normal movement and gravity resume every tick. On the launch tick `vy = jumpSpeed`; in free flight subsequent ticks subtract `g Δt` before movement at `Δt = 1/60 s`. On an upward ceiling contact, the controller reports `ceilingHit: true` and clears upward velocity for the next tick. A jump goes through the same resolution as a walk: see [actor locomotion](actor-locomotion.md). A foot that meets a ledge on the way down, within the height of a step, goes over it.

The existing vertical-velocity checkpoint state is used without changing the snapshot format. Same-build replay can pass `receipt.commands` back to `world.step`; that includes the optional jump field even when a request was unsupported. A malformed or stale intent still invalidates the batch before world mutation. The optional delayed-controller planner is unchanged and does not synthesize jumps. There is no new input binding in the viewer or native Rust actor parity.

`cd web && node --test test/world-jump.test.mjs` exercises the installed package API: independent discrete ballistic height, lateral movement through takeoff and landing, midair rejection, low ceiling and next-tick descent, taking off from an authored ledge and walking off it, atomic rejection, and exact replay through an airborne checkpoint. Complex moving supports, stacked actors, slopes and contact-event ordering across backends are not qualified by these fixtures.
