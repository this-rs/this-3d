# How far from the origin a world may reach

Every authored position in this engine is bounded to ±1000 m per axis. This
page says where that bound comes from, what it protects, what was measured
beyond it, and which part of it moved.

## Where the bound is

It is one number repeated in every validator of authored data, on both sides:

| Surface | Where |
|---|---|
| Rigid bodies of `PhysicsWorld` | `web/src/physics.js`, `addRigidBody` |
| World actors, props and terrain vertices | `web/src/world.js` |
| Scene nodes, instances, meshes, cameras, lights | `web/src/scene-schema.js` |
| Native world | `crates/native-world/src/lib.rs` |
| Scene effects and environment | `crates/optics/src/effects.rs`, `environment.rs` |
| Cinematic tracks | `crates/cinematic/src/track_validation.rs`, [cinematics](cinematics.md) |

It arrived with the replayable world and the version 2 scene as a generic
bound on authored numbers, next to the bounds on velocities, sizes and counts:
a finite range that rejects nonsense early and keeps a document comparable
between the JavaScript and the Rust validators. No commit, comment or page
derives it from a precision budget. What it protects in practice is that
nobody had to ask the question below: within 1 km, an `f32` coordinate has a
step of at most 0.061 mm.

## What was measured

Rapier keeps positions in `f32`. The distance between two representable
coordinates doubles at each power of two: 0.061 mm up to 1 km, 0.244 mm up to
4 km, 0.977 mm up to 16 km, 1.95 mm up to 32 km. `web/test/position-range.test.mjs`
places two height-field tiles so that they end at a distance D on both
horizontal axes and measures, just inside D (Rapier 0.21, 60 Hz):

- **ray**: worst error of 400 vertical rays against the analytic height of a
  sloped tile;
- **rest**: peak-to-peak vertical motion of a ball at rest over two seconds;
- **glide**: distance covered in 10 s by a free body with no gravity, as a
  ratio of velocity × time, at three speeds;
- **walk**: distance covered in 5 s by a kinematic actor asked for 2 mm a
  tick (0.12 m/s), as a ratio of what it asked for.

| D | `f32` step | ray | rest | glide 0.01 m/s | glide 0.03 m/s | glide 0.1 m/s | walk 0.12 m/s |
|---|---|---|---|---|---|---|---|
| 1 km | 0.061 mm | 0.008 mm | 0 | ×1.465 | ×0.977 | ×1.025 | ×0.993 |
| 4 km | 0.244 mm | 0.018 mm | 0 | **×0** | ×1.953 | ×1.172 | ×0.957 |
| 8 km | 0.488 mm | 0.037 mm | 0 | ×0 | **×0** | ×1.172 | ×0.967 |
| 16 km | 0.977 mm | 0.072 mm | 0 | ×0 | ×0 | **×0** | ×0.967 |
| 32.768 km | 1.953 mm | 0.137 mm | 0 | ×0 | ×0 | ×0 | ×0.951 |
| 64 km | 3.906 mm | 0.280 mm | 0 | ×0 | ×0 | ×0 | **×1.868** |

The top of a stack of three boxes settles 1.86 mm below its nominal height at
every distance: that error is the solver's, not the distance's. The actor is
never reported airborne.

Two things follow.

**Contact and queries hold.** A ray, a body at rest and a stack are as exact
at 64 km as at 1 km: Rapier computes contacts in the local frame of the
shapes, and a height field stores its samples relative to its own centre.

**Slow integration does not.** A dynamic body adds `velocity × dt` to its
position each tick. Once that increment is smaller than half the `f32` step
it rounds to nothing, and near it, it rounds to the step: at 60 Hz a body
sliding at 0.01 m/s moves 0.167 mm a tick, which is 46 % too fast at 1 km
already (the bound in force) and no motion at all from 4 km on. A body at
0.1 m/s is 17 % too fast at 4 and 8 km and frozen at 16 km. Things that
settle, creep, roll to a stop or are pushed gently behave differently
depending on where they are. The kinematic actor keeps its pace within 5 %
to 32 km because its controller adds a 2 mm displacement, above the step,
and it breaks at 64 km when the step reaches that displacement.

## What changed, and what did not

The precision does not hold for dynamic bodies, so the bound was **not**
raised for them. It was raised only where the measurement supports it:

| | Bound | Constant |
|---|---|---|
| Dynamic rigid bodies (`addRigidBody`) | ±1000 m, unchanged | `DYNAMIC_POSITION_LIMIT` |
| Fixed and kinematic rigid bodies (`addRigidBody` with `fixed` or `kinematic`) | ±32 768 m | `STATIC_POSITION_LIMIT` |
| Terrain tiles (`addTerrainTile`, the whole tile) | ±32 768 m | `STATIC_POSITION_LIMIT` |

32 768 m is the last power of two at which the measured kinematic walk is
within 5 % and the ray error (0.14 mm) is far under a millimetre; its `f32`
step, 1.95 mm, is the 2 mm displacement of a slow walk. Beyond it the walk
itself is wrong.

Not changed, on purpose:

- every validator of the table at the top except `addRigidBody`: scenes,
  the replayable `World` (JavaScript and native), effects, environment and
  cinematics still bound positions to ±1000 m. They are one contract held on
  two sides with conformance vectors, and they place dynamic things;
- the character controller admits whatever position its caller gives it, as
  before. It was measured sound to 32 km at 2 mm a tick; slower requested
  displacements lose precision earlier, in proportion;
- joint tolerances (1 mm, absolute) and the other millimetre-scale epsilons
  of the engine were not reviewed for use beyond 1 km. At 16 km the `f32`
  step is that millimetre.

A host can therefore lay static ground and move kinematic things out to
32 km, and must keep everything it simulates dynamically within 1 km of the
origin of the physics world.

## The primitive that is missing

To simulate dynamics far from the origin, the world has to be moved under
its content rather than the bound raised: a **floating origin**. It does not
exist; this is what it would be.

- `PhysicsWorld.rebase(offset)`, with `offset` a whole number of metres per
  axis (better, a multiple of a power of two, so that `f32` subtraction is
  exact): translate every body, every bodiless collider (the floor, terrain
  tiles, sensors) and every kinematic target by `-offset` between two ticks,
  keep velocities, sleeping states and joint anchors (which are local) as
  they are, and mark queries stale.
- An accumulated origin, in `f64` or as integers, owned by the world and
  written in the checkpoint, with `toWorld`/`toLocal` conversions, so that
  hosts, replays and the renderer agree on where the local frame is. Without
  it a checkpoint taken after a rebase restores somewhere else.
- A determinism rule: a rebase is an input of the tick it precedes, recorded
  like a command, since rounding differs on each side of it. The native
  world and the conformance vectors need the same operation.
- A policy left to the host: when to rebase (for instance when the point of
  interest leaves ±512 m), which is a host decision about what matters, not
  an engine one.
- Terrain tiles make this cheap on the static side: a tile is already
  addressed by its origin, so a rebase re-adds the tiles in reach at their
  new local origin with `replaceTerrainTile`.

Until then the limit is the one measured above.
