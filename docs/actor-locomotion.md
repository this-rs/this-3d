# Actor locomotion: how an actor stands, walks, climbs, is carried and is pushed

An actor is an upright capsule, of the `radius` (0.35 m) and the `halfHeight`
(0.2 m) that its document gives it. This page says where that capsule is after
a tick, how closely, why it used to drift and to lose ticks (issues #327 and
#340), and what reads its pose. The code is `web/src/actor-motion.js`, and the
same in Rust for the native runner, `crates/native-world/src/actors.rs`.

## Contract

- **Height.** A standing actor floats **20 mm** above the height at which its
  capsule would touch its support, measured straight down: `position[1]` is
  `support + 0.02 + halfHeight + radius` on level ground. Tolerance: **0.1 mm**. On
  level ground the height does not change by one bit after the first tick,
  idle or walking, across seams between bodies or tiles. An error under 0.1 mm
  is left alone, a larger one is corrected in the same tick.
- **Walk.** On level ground, with nothing in its way, an actor advances by
  `speed × dt` every tick, to the last bit of single precision, and is never
  `blocked`.
- **Independence.** The walk of an actor is the same to the bit whatever
  actors and bodies it does not meet do elsewhere, and whatever the order in
  which the bodies around it were declared.
- **Distance.** It keeps **10 mm** from everything it does not stand on.
- **Slopes.** It holds without sliding up to 45°, climbs up to 60°, and slides
  down what is steeper than 45° when it does not walk. Uphill it advances by
  cos² of the slope, as before; downhill it keeps its horizontal pace.
- **Ledges.** It steps onto what it can stand on when, raised by 0.275 m, it
  can advance by 0.135 m: a ledge of 0.28 m for a radius of 0.15 m, 0.36 m for
  0.35 m, 0.49 m for 0.6 m, at any speed. The foot goes up the face and round
  the edge at the pace of the walk, so the height does not jump; it rises by up
  to 10 mm more when it goes from leaning on the edge to standing on it.
- **`blocked`** is true when a tick covers less than 70 % of the way the walk
  would have gone without obstacle. What a slope takes is not an obstacle; a
  ledge being climbed is one, for the few ticks it takes.
- **Moving bodies act in two ways only.** A kinematic body carries what stands
  on it, turning included, and pushes what is in its way along the contact.
  It does not drag what it passes. Fixed bodies and other actors stop an actor
  that is carried or pushed; it is never pushed through them.
- **Other actors** stop it at 10 mm. One that stands on another goes up and
  down with it and is not carried along.

## Cause

Both defects had one origin. The engine puts a standing actor 20 mm above its
support, and asked Rapier's character controller to keep 35 mm from
everything. So every tick started 15 mm inside the distance to be kept.

- **Drift (#327).** Each downward move then hits the ground at time zero, and
  Rapier answers with a nudge of 0.1 mm along the normal. The actor rises by
  0.1 mm a tick until the 35 mm are there. An edge or a seam gives the whole
  distance at once. It is the offset, not the snap to the ground nor a
  penetration that is never undone.
- **Lost ticks (#340).** On that contact at time zero Rapier splits what is
  left of the motion along the slope of the ground. On flat ground the
  direction of that slope is rounding noise: when it comes out as downhill, the
  rule that keeps an actor from sliding removes the whole walk. The engine
  repaired this for terrain only, and only when terrain was all it touched.
- **The other actor (#340).** The floor of the world and a box flush with it
  are met at the same instant. Rapier returns the first one its tree holds, and
  the tree is reordered by whatever moves, however far.

Thinning the skin under 20 mm removes the first two. What remained is in the
sweeps themselves. Measured with a distance computed independently: a vertical
sweep onto a face is off by up to 2.6 mm on a floor 24 m wide and 50 mm on one
of 200 m, and 4 % of the sweeps against a sphere that start at the very
distance they must keep end more than 3 mm inside it. Hence the third
property, independence, and the 10 mm could not be promised on top of them.

## What replaces it

Every distance comes from the closest point of one collider at a time. For a
solid, going on as far as the present approach allows never goes too far, so a
few such steps find the contact exactly. A mesh or a height field has several
features near one place, and the closest may hide another: between two looks
the capsule then goes no further than the distance it knows to be free, or
√(0.008 × radius) metres, and where it stops is always looked at. The nearest
thing wins; of two at one distance, an order that depends on their directions
only.

A standing actor walks in the plane of its ground, at its height, and the
ground is found again below. Height comes from that measure and from nothing
else. In the air, or on something too steep, walk and fall are one motion.
Rapier's controller is still used by `movePet`, where the host names the
height, and by hosts that let actors push dynamic bodies.

## Measured

`cd web && node --test test/actor-locomotion.test.mjs test/actor-clearance.test.mjs`.
Before is `main` at `7be05e8`; 12 of the 16 tests fail on it.

| | Before | After |
|---|---|---|
| 10,000 straight ticks on the floor of the world | 256 blocked, 0.50 m lost, height 20.1 to 35.6 mm | none, exact, 20.0 mm |
| The same on a fixed box | 254 blocked, 1.23 m lost, height 20.1 to 36.0 mm | none, exact, 20.0 mm |
| The same on a box flush with the floor | 361 blocked, 1.75 m lost | none, exact |
| Scene of #340, end of the walk for four speeds of the other actor | 3.929, 3.748, 3.932, 3.831 m | 4.000 m, the same bits |
| Crossing a seam between two boxes | jumps by 8.1 mm | no change |
| Idle on a platform moving sideways at 1 m/s for 3 s | slips by 167 mm | stays |
| Idle on a lift going down at 3 m/s | loses it, by up to 496 mm | stays |
| Idle on a plate turning at 1.2 rad/s for 4 s | 1.94 rad behind | stays |
| Idle actor 50 mm from a door that slides past | dragged by 4 m | not moved |
| Two actors head on at 6 m/s | overlap by 54 mm | 10 mm apart |

**Clutter.** 320 random worlds of boxes, cylinders and spheres turned any way,
a third of them on a mesh, 1,500 ticks each with random headings and jumps, and
40 more on height-field tiles among convex hulls, up to 800 m from the origin,
radii from 0.05 to 1.2 m, up to 12 m/s. The least distance to anything, worked
out from the definitions of the shapes without the engine, is 9.9 mm in the
first and 9.6 mm in the second. The tests keep nine and three of these worlds.
Over 240 worlds the way walked is 2 % longer than before and 15 % fewer ticks
are blocked. Walking or jumping, no ledge that could be reached is out of reach.

**Cost**, in µs per actor and tick, median of 2,400 ticks, Node 22 on one core
of a shared machine, both versions in one run (before → after). From one run to
the next these figures move by up to a third.

| Actors | Floor, idle | Floor, walking | Mesh, idle | Mesh, walking |
|---|---|---|---|---|
| 1 | 39 → 31 | 34 → 27 | 41 → 8 | 41 → 23 |
| 10 | 20 → 9 | 41 → 23 | 56 → 10 | 90 → 37 |
| 50 | 22 → 8 | 59 → 35 | 75 → 10 | 93 → 52 |
| 128 | 36 → 17 | 78 → 45 | 65 → 19 | 109 → 70 |

Since the [load budgets](load-budget.md#what-the-first-runs-found) an actor asks the backend
about a place once in a tick, where three questions out of five were repeated, and where the
others are is read once for all: 64 and 128 walkers on a floor went from 4.1 and 9.0 ms a
tick to 2.3 and 4.5, Node 22 on a shared Xeon, without a bit of the walk changed.

### What reads the pose of an actor

Over the same walk of 150 ticks on 0.7 m tiles, idle for the first 40:

| Reader | Before | After |
|---|---|---|
| A camera that follows it (`resolveCinematicCamera`) | height wanders by 15.5 mm, 4.2 mm in one tick | constant |
| A foot planted from the hip (`solveTwoBoneIk`) | the knee bends by 4.5° for nothing | constant |
| A pressure plate 25 mm thick (`overlapBox`, `targets: ['actors']`) | released on 99 ticks of 150 | always pressed |

A host that had measured the drifted height, 35 mm, and compensated for it has
to remove that. Fixed sensors do not see actors, so nothing changed for them;
a sensor with `contactEvents` does, and gains the steady height.

## Controlled defects

`node scripts/check-controlled-defects.mjs --issue 340` and `--issue 327`. The
two that #340 asked for are there: the former controller without its retry along
the ground, and with the retry kept for terrain only, as it was. The retry
itself no longer exists. The others each break one line of the contract above.

## Limits

- **A crushed actor is overlapped by the body that crushes it.** Between a
  moving body and a fixed one it stays on its side of the fixed one, and the
  moving one goes through it. The same holds for an actor pushed against
  another: it stops there and does not push it on.
- **A body faster than 30 m/s can go through an actor**, and so can a fast
  dynamic one: an actor is not swept against what comes at it.
- **An actor inside a solid is left there.** A body that appears around an idle
  actor does not move it, unless its top is less than 0.275 m above the sole:
  then the actor is put on it at once. It can walk out. Ground raised by less
  than its radius lifts it; raised by more, the actor is under it.
- **An actor on another follows it one tick late** if it is resolved first, in
  the order of the IDs. A jump does not add the speed of the platform it leaves.
- **A host that moves kinematic bodies itself** must give them their next pose
  before it moves the actors, as the paths of a world do.
- **Far from the origin** the tolerance grows with single precision: 0.3 mm at
  1 km.
- **`movePet` keeps Rapier's controller.** It gained the thinner skin, hence
  the exact walk on level ground. Its friction, its handling of steps and its
  dependence on what moves elsewhere are unchanged.
- **Worlds only.** The native runner walks its actors by the same rules, to the
  bit ([parity](native-world-conformance.md#actors-families-and-surfaces)); the
  other hosts of `PhysicsWorld` in Rust have none.
