# Speed limit of `PhysicsWorld` bodies

`PhysicsWorld` accepts a linear velocity whose **speed (norm) is at most
`LINEAR_VELOCITY_LIMIT` = 400 m/s** and refuses anything faster with a
`RangeError` that names the bound. Nothing is clamped.

```js
import {LINEAR_VELOCITY_LIMIT, PhysicsWorld} from '@this-rs/3d';

const physics = await PhysicsWorld.create();
physics.addRigidBody('shot', {position: [0, 2, 0], velocity: [300, 0, 0], shape: {kind: 'sphere', radius: 0.05}});
physics.setRigidVelocity('shot', [0, 0, -LINEAR_VELOCITY_LIMIT]);   // accepted, moves at 400 m/s
physics.setRigidVelocity('shot', [300, 300, 0]);                    // RangeError: speed 424 m/s
```

The same rule holds for the initial `velocity` of a body in a `World`
document (it goes through `addRigidBody`) and in the native reader
(`this_3d_native_world::LINEAR_VELOCITY_LIMIT`, tested in
`crates/native-world/tests/contract.rs`).

## Why 400, and why a refusal

Before this change `addRigidBody` accepted each component within ±100 m/s
and threw `TypeError: Invalid body parameters` beyond, without saying which
parameter or which bound. A host that wanted not to fail clamped the value
itself, and the body left slower than asked.

Measured on Rapier 0.21 (`node scripts/physics-contact-measure.mjs` in
`web/`), writing a speed straight to the Rapier body:

| asked (m/s) | 100 | 300 | 400 | 401 | 800 | 1600 |
|---|---|---|---|---|---|---|
| moved in one step (m/s) | 100 | 300 | 400 | 400 | 400 | 400 |

The backend caps the **norm** at 400 m/s when it integrates a step, silently
(`[390, 390, 390]` moves at 400 m/s too). So 400 is the largest bound under
which "accepted" means "moves as asked": a larger one would accept values
that are then silently reduced. A refusal, not a clamp, because every other
validator of `PhysicsWorld` refuses (positions, shapes, densities) and a
clamp is exactly the silent bound to remove. The old range is a subset of
the new one, except that the bound is now on the norm: `[100, 100, 100]`
(173 m/s) is still accepted.

Not validated: a velocity written directly with `body.setLinvel(...)` on the
object returned by `addRigidBody`, and impulses or forces. Beyond 400 m/s
they are capped by the backend at the next step. Angular velocity is capped
the same way at about 47.12 rad/s (measured: 500 rad/s asked, 47.124 after
one step) and is not validated either.

## Is 400 m/s safe? Tunnelling

A sphere of radius 0.05 m is shot at a thin target at 60 Hz (a step at
400 m/s is 6.7 m). 800 m/s cannot be measured: it runs at 400. `addRigidBody`
enables continuous collision detection (CCD) on every dynamic body; "CCD
off" is `body.enableCcd(false)` on the returned object.

| target | thickness | shot CCD | 25 | 50 | 100 | 200 | 400 m/s |
|---|---|---|---|---|---|---|---|
| fixed box | 0.1 m, 0.02 m | on or off | held | held | held | held | held |
| fixed triangle mesh | 0.1 m, 0.02 m | on or off | held | held | held | held | held |
| terrain tile (height field) | surface | on or off | held | held | held | held | held |
| kinematic box | 0.1 m | on | held | held | held | held | held |
| kinematic box | 0.02 m | on | held | held | held | held | **through** |
| kinematic box | 0.1 m, 0.02 m | off | **through** | **through** | **through** | **through** | **through** |
| dynamic box, its CCD off | 0.1 m | on | held | held | held | held | held |
| dynamic box, its CCD off | 0.02 m | on | held | held | held | held | **through** |
| dynamic box, its CCD off | 0.1 m, 0.02 m | off | **through** | **through** | **through** | **through** | **through** |
| dynamic box, its CCD on (the default) | 0.1 m, 0.02 m | on or off | **through** | **through** | **through** | **through** | **through** |

What this says:

- Against anything fixed (boxes, meshes, terrain tiles, the floor) nothing
  passes up to the limit, with or without CCD. Raising the bound from 100 to
  400 is safe there, which is why it was raised for every body and not only
  for some.
- Against a thin **kinematic** body, CCD is what holds the shot, up to
  200 m/s for 2 cm and 400 m/s for 10 cm.
- Between **two dynamic bodies that both have CCD enabled** — the
  `addRigidBody` default — the backend does no continuous detection: a 5 cm
  sphere passes a 10 cm dynamic plate from 25 m/s (it is held at 15 m/s by
  the discrete step alone). This was already so under the old ±100 bound and
  is not changed by this document; a host that needs a thin dynamic target
  to stop fast bodies must call `enableCcd(false)` on the target. It is
  recorded here as a known limit, not fixed.

## Cost of CCD

1000 spheres, median step, same script (Node, one development machine;
compare the columns, not the absolute values):

| scene | CCD on | CCD off |
|---|---|---|
| floating apart | 0.155 ms | 0.156 ms |
| at rest on the floor | 0.161 ms | 0.160 ms |
| hitting the floor at 100 m/s, median of 40 steps | 0.80 ms | 0.49 ms |
| the same, worst step | 1.98 ms | 1.93 ms |

CCD costs nothing measurable until bodies move fast towards something, and
about 0.3 µs per body and step when a thousand of them do.
