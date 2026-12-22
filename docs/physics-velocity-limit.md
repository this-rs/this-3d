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
enables Rapier's continuous collision detection (CCD) on every dynamic body;
"CCD off" is `body.enableCcd(false)` on the returned object.

| target | thickness | CCD flag of the shot | 25 | 50 | 100 | 200 | 400 m/s |
|---|---|---|---|---|---|---|---|
| fixed box, fixed triangle mesh | 0.1 m, 0.02 m | on or off | held | held | held | held | held |
| terrain tile (height field) | surface | on or off | held | held | held | held | held |
| kinematic box | 0.1 m, 0.02 m | on or off | held | held | held | held | held |
| dynamic box, its CCD flag on (the default) | 0.1 m, 0.02 m | on or off | held | held | held | held | held |
| dynamic box, its CCD flag off | 0.1 m, 0.02 m | on or off | held | held | held | held | held |

`web/test/fast-body-tunnelling.test.mjs` holds the same table with a 2 mm
target added, the three ways of giving the speed (`velocity` of
`addRigidBody`, `setRigidVelocity`, `setLinvel` on the Rapier body of an awake
body) and four fractions of a step between the shot and the face: 1440 shots,
the near face passed by 1.5 µm at worst.

### What was wrong, and what holds the shot now

Before, the kinematic and dynamic rows read:

| target | thickness | CCD flag of the shot | 25 | 50 | 100 | 200 | 400 m/s |
|---|---|---|---|---|---|---|---|
| kinematic box | 0.1 m | on | held | held | held | held | held |
| kinematic box | 0.02 m | on | held | held | held | held | **through** |
| kinematic box | 0.1 m, 0.02 m | off | **through** | **through** | **through** | **through** | **through** |
| dynamic box, its CCD flag on (the default) | 0.1 m, 0.02 m | on or off | **through** | **through** | **through** | **through** | **through** |
| dynamic box, its CCD flag off | 0.1 m | on | held | held | held | held | held |
| dynamic box, its CCD flag off | 0.02 m | on | held | held | held | held | **through** |
| dynamic box, its CCD flag off | 0.1 m, 0.02 m | off | **through** | **through** | **through** | **through** | **through** |

Enabling CCD on the target lost the contact. This is a rule of the backend,
not a defect of it: since Rapier 0.35 (the Rust version behind
`@dimforge/rapier3d-compat` 0.21.0 is 0.36.0) a fast dynamic body is always
swept against fixed colliders, the CCD flag "upgrades a body to a bullet that
also sweeps kinematic and dynamic bodies", and "bullets never sweep against
other bullets" (`CHANGELOG.md` of Rapier, v0.35.0-beta.0, and `is_bullet` /
`tier_allows` in `src/dynamics/ccd/sweeps.rs`). The same table comes out of
Rapier alone, without `PhysicsWorld`. `addRigidBody` made a bullet of every
dynamic body, so no pair of them was ever swept.

No choice of flags repairs the default: a body is a bullet or a target, never
both. What holds the shot now is the other mechanism of the backend, a
predictive contact ("soft CCD"): the bounds of a fast body are stretched along
its velocity, the contact with whatever lies in them is found before the
step, and the solver stops the body at the surface. It applies to fixed,
kinematic and dynamic bodies alike, whatever their CCD flags, which are left
as they were.

`PhysicsWorld` gives it to a dynamic body **while it is fast**, and takes it
back when it slows down:

- fast means more than a quarter of its thinnest dimension travelled in one
  step: 1.5 m/s for the 5 cm sphere, 15 m/s for a 1 m box, 0.3 m/s for a 2 cm
  plate (the thinnest half-dimension of its colliders, halved, per step);
- the speed is read before each step on every awake dynamic body, and on a
  body just added. It does not matter how the body got its speed: written,
  gained from gravity, from a force or from a hit;
- not on every body, always: with soft CCD the backend drops the ordinary
  2 cm contact margin of a pair that is not approaching, so a body resting
  1 mm above the floor would report its contact one step late and a body
  pushed by a kinematic one would be entered by 5 cm before it moves
  (measured: three existing tests fail with it on everywhere, none with the
  rule above).

The native reader applies the same rule (`crates/native-world/src/fast.rs`);
`web/examples/native-conformance/fast-shot.json` checks both against each
other to 20 µm.

### What changes for a fast body that already collided correctly

A fast body now meets a surface through the predictive contact rather than by
entering it and being pushed out. Measured on a 0.2 m sphere dropped on the
floor with restitution 1:

| dropped from | before: lowest centre, contact at tick, rebound | now |
|---|---|---|
| 1 m | 0.1975 m, tick 28, 0.441 m | the same |
| 5 m | 0.1950 m, tick 62, 1.452 m | 0.2000 m, tick 61, 1.416 m |
| 20 m | 0.2000 m, tick 122, 5.166 m | the same |
| 80 m | 0.1924 m, tick 244, 20.264 m | 0.2000 m, tick 243, 20.107 m |

It no longer sinks into the surface, touches at most one step earlier, and
its rebound differs by up to 2.5 %. A shot that passes 1 mm beside the edge
of a plate keeps its course at 25, 100 and 400 m/s (no ghost contact
measured). No existing test or digest changed.

### Over the inner edges of a sheet

A terrain, a surface of triangles and a box wider than six metres are sheets
of triangles. The backend sweeps every fast body once more after the solver
and leaves it, for the rest of the step, where it meets something; the edges
between two triangles counted as something. Share of its way that a body lost
(`node scripts/measure-sheet-motion.mjs`, six bodies, 150 steps):

| flat sheet, cells of 2 m, no friction; before | 6 m/s | 12 m/s | 25 m/s | 50 m/s |
|---|---|---|---|---|
| box, 60 × 30 × 60 cm | 4.8 % | 9.9 % | 18.9 % | 31.7 % |
| cylinder on a face | none | 12.0 % | 40.6 % | 46.4 % |
| cylinder on its side | 7.8 % | 17.1 % | 31.1 % | 49.4 % |
| a box and a cylinder in one body | 11.3 % | 39.2 % | 53.0 % | 66.0 % |

Now none of them loses any, nor on a terrain or a wide box. Over hills of
60 cm every 12 m, where a body does fly into the next slope:

| hills, cells of 1 m, friction 0.3; before → now | 6 m/s | 12 m/s | 25 m/s | 50 m/s |
|---|---|---|---|---|
| box | 3.0 % → none | 14.7 % → none | 15.2 % → 0.3 % | 10.1 % → 1.6 % |
| plate, 80 × 6 × 80 cm | 6.9 % → 1.9 % | 15.3 % → 3.3 % | 19.9 % → 7.6 % | 12.7 % → 6.4 % |
| sphere, 30 cm | 2.5 % → none | 8.2 % → none | 5.0 % → < 0.1 % | 1.7 % → 0.1 % |
| capsule on its side | 0.4 % → none | 5.2 % → none | 3.1 % → < 0.1 % | 1.3 % → < 0.1 % |
| cylinder on a face | none | 6.9 % → none | 17.4 % → 0.3 % | 12.4 % → 1.0 % |
| cylinder on its side | 10.2 % → none | 19.7 % → none | 14.7 % → none | 10.8 % → 0.4 % |
| a box and a cylinder in one body | 3.3 % → none | 24.0 % → none | 20.0 % → 0.2 % | 21.2 % → 1.7 % |

Three things do it.

- **Sheets are told to the backend as oriented.** It then stops a body at a
  triangle only when the body goes against its front by a share of its own
  thickness. The backend has that rule for every shape but the cylinder.
- **Cylinders are held here** (`web/src/cylinder-hold.js`, and
  `crates/native-world/src/hold.rs`). A sheet near a cylinder is taken out of
  the backend's sweep. After the step, how far the cylinder reaches past the
  plane that its centre was heading for has a closed form, before the step and
  after. One that came at the sheet is put back where it touched it; one that
  already touched it may have sunk by a quarter of its thinnest half-dimension;
  and in any case its centre has not crossed it. A sheet that moves is asked
  where it is, with the way of the cylinder as the sheet sees it.
- **A face of a wide box is cut in ten triangles**, a rectangle inside a rim
  of ten centimetres. When a cylinder touches a face to within ten
  micrometres, the direction that the backend finds between them is noise, and
  only a triangle surrounded by flat neighbours corrects it. With two
  triangles a face, a drum set down on the floor and thrown at 12 m/s had its
  velocity changed by 2.7 m/s in the worst of 60 headings, and one that slid
  was thrown again about once in fifteen hundred steps, up to half a metre
  high. Now: never, in 53,000 steps.

Fields of heights have the same guard: a drum at 46 m/s or more could pass one
within a step.

The guard is worth more than the sweep it replaces. Over 3,000 blows, a drum
driven within one step at a wall 4 to 20 cm thick, fixed or moving, by a ram
of up to twenty times its weight, its centre never passed the face of the
wall; the backend's own sweep let it through in 6 of them. The drum may still
reach into the wall for a step, by more than 10 cm in 38 steps and 24 cm at
worst (94 and 32 cm before): what its own turning does is not swept.

`web/test/sheet-motion.test.mjs` holds all this. The native reader goes the
same way to the last bit, in every one of the blows.

### Not guaranteed

Measured to fail, and kept as such in the test:

- **A velocity written straight to the Rapier body** (`setLinvel`,
  `applyImpulse` on the object returned by `addRigidBody`) of a body that is
  **asleep**, or that is **already fast** and is turned towards a target less
  than one step away: the bounds follow the new velocity one step late
  (through a 2 cm plate in 12 to 15 of 16 start positions for the sleeping
  body, in 7 of 8 for the turned one). `setRigidVelocity` has neither limit:
  it recomputes the bounds at once.
- **A fast kinematic body** against a dynamic body at rest: only dynamic
  bodies are swept. A 2 cm kinematic plate moved at 25 m/s leaves a resting
  5 cm sphere behind it.
- **Rotation.** The sweep follows the linear velocity. The end of a 4 m bar
  spinning at the angular cap (85 m/s at 1.8 m) passes a 5 cm sphere without
  touching it.
- **A force that makes a body fast within one step**: its predictive contacts
  start at the following step. Until then it has the backend's sweep, or the
  guard above, which stop it and not what it meets.
- **Rolling fast.** The solver keeps the contacts of a step where they were
  at its start. A cylinder that turns by more than about a third of a radian
  in a step (4 m/s for a radius of 20 cm) hops, by 4 to 12 cm, and by 35 cm
  for a wheel of 35 cm at 12 m/s. A sphere does not; it sinks by up to 8 mm.
- **A row of boxes is not a sheet.** (A row of height fields is:
  [one ground out of many tiles](height-fields.md).) Its seams throw up what slides over them:
  6 cm for a box at 3 m/s, 41 cm at 12 m/s. A floor that fast bodies cross is
  one [surface](world-surfaces.md), or one wide box.
- An off-centre hit on a light plate turns it; what is asserted for a light
  target is a centred hit (the shot never passes the face, and the momentum
  of the pair is kept to 0.1 %).

## Cost

1000 spheres, median step, same script (Node, one development machine;
compare the columns, not the absolute values; median of three runs):

| scene | before | now |
|---|---|---|
| 1000 bodies floating apart, asleep | 0.156 ms | 0.153 ms |
| 100 lasting contacts | 0.018 ms | 0.018 ms |
| 1000 lasting contacts | 0.156 ms | 0.152 ms |
| 1000 bodies hitting the floor at 100 m/s, median of 40 steps | 0.78 ms | 0.82 ms |
| the same, worst step | 1.86 ms | 2.54 ms |
| 1000 bodies awake at 1 m/s, no contact (read, not swept) | 0.31 ms | 0.41 ms |
| 1000 bodies awake at 100 m/s, no contact (swept) | 0.50 ms | 0.60 ms |

A sleeping body costs nothing. An awake dynamic body costs 0.1 µs per step,
the price of reading its speed, whether it is swept or not: a third more on
a scene of a thousand awake bodies that touch nothing, 5 % when they hit the
floor. The worst step of that scene, in which they land, costs 0.7 ms more.

240 bodies kept awake on one wide floor, median step before and after what
holds them [over the inner edges](#over-the-inner-edges-of-a-sheet) (Intel Xeon
at 2.10 GHz, Node 22, three runs):

| scene | before | now |
|---|---|---|
| cylinders at rest | 1.0 ms | 1.5 ms |
| cylinders rolling at 3 m/s | 1.5 ms | 1.9 ms |
| cylinders sliding at 25 m/s | 12.7 ms | 2.8 ms |
| boxes sliding at 25 m/s | 1.8 ms | 1.5 ms |

An awake cylinder costs 2 µs a step for being watched. The backend's own sweep
of a fast one, which it replaces, cost fifty.

Rapier's own CCD flag, with the sweep on (same scenes, flag on and off):

| scene | CCD flag on | CCD flag off |
|---|---|---|
| floating apart | 0.153 ms | 0.154 ms |
| at rest on the floor | 0.154 ms | 0.153 ms |
| hitting the floor at 100 m/s, median of 40 steps | 0.82 ms | 0.61 ms |
| the same, worst step | 2.54 ms | 2.25 ms |
