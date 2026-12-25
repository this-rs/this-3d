# Native rigid-world conformance

A Rust program runs the same world documents as the Web world: rigid bodies,
joints, actors, terrain, and every query. This page says what it reads and how
near the two are. In short, on the scenes below they are the same to the bit,
[actors, families and surfaces](#actors-families-and-surfaces) are too, and so
is [ground streamed from files](#ground-streamed-from-files).

The reference is the public JavaScript `@this-rs/3d/world` world path using
`@dimforge/rapier3d-compat` 0.21.0. The independent Rust adapter uses
`rapier3d` 0.36.1 (f32, enhanced determinism). The versions are not equivalent;
numerical tolerances below are part of each fixture's contract, not a guarantee
for arbitrary worlds. The existing `this-3d` Rust motion crate keeps its
dependency-free `no_std` build. The adapter is a separate, unpublished,
experimental workspace package.

Both consume the same synthetic `web/examples/native-conformance/fixture.json`.
The harness envelope `this-3d.native-conformance/1` contains a plain
`this.world/1` document and a tick count. Its output is JSON with the same
envelope version and a frame after each 1/60 s step. Each frame has a tick,
body poses in scene-node order (`null` for absent bodies), and sorted
`despawned` receipts. Positions are in metres, quaternions are [x,y,z,w].
The scenario covers sphere free fall and floor settling, a non-interacting
fixed box, a kinematic box following two linearly interpolated path segments
and clamping at the final key, and a falling outlier despawn with exact event
tick/id/reason. This does not test a kinematic box carrying or pushing a body.

The comparison checks all 120 frames, with first failing tick/body in the
diagnostic: 0.01 m Euclidean position tolerance for the sphere settling onto
the floor across the two solvers; 0.00002 m for remaining positions including
the point of removal; and 0.0002 sign-invariant quaternion chord distance
for orientations. Separate checks against physically meaningful expected
positions and the despawn boundary prevent matching-but-wrong traces from
passing. Same-build Rust reruns of this fixture must also serialize identically.

A second shared fixture, `web/examples/native-conformance/spherical-joint.json`,
exercises a fixed pivot and a pendulum bob with two offset local anchors.
Both runtimes are checked at each of 120 ticks for matching poses
(0.00002 m and 0.0002 sign-invariant quaternion chord distance), independent
closure of the transformed world-space anchors within 0.00002 m, and actual
back-and-forth motion. This fixture has no contact between the linked bodies;
it does not establish parity for joint chains, contact-rich systems, or motors.

A third fixture, `web/examples/native-conformance/thin-wall.json`, compares
the same two 96 m/s spheres over eight fixed ticks. Only one lane has a 4 cm
slab and the spheres are above the floor with gravity, friction and restitution
all set to zero. The open lane follows the independent ballistic positions
and passes the slab's X range on tick 2; the other sphere stays on the entry
side within 2 cm of the nominal contact centre (finite solver slop, not
zero penetration). Native and web positions must agree to 20 µm on this
fixture. This checks one axial high-speed sphere/box case, not arbitrary
collider pairs, grazing impacts, or general collision parity. In a local web
control, turning off the rigid body’s explicit CCD flag did not make this
case tunnel; the fixture does not isolate a particular solver mechanism.

`web/examples/native-conformance/fast-shot.json` shoots two 5 cm spheres, at
400 and 25 m/s, at a 2 cm dynamic plate of 180 kg, with a clear-lane control.
Both must stop at the near face within 1 mm and the two readers must agree to
20 µm. Every dynamic body has Rapier's CCD flag in both readers, and two
flagged bodies are never swept against each other: what holds the shots is
the predictive contact both readers give to fast bodies
([speed limit](physics-velocity-limit.md), `crates/native-world/src/fast.rs`).
Without it both shots pass through the plate.

A fourth fixture, `web/examples/native-conformance/kinematic-pusher.json`,
exercises contact between a moving kinematic box and a resting dynamic sphere.
The 3 m/s path clamps after tick 60 while the sphere coasts. An identical sphere
outside its path stays at rest. The tests check contact onset geometry, independent
pusher and free-travel positions, and all 80 native/web frames within 20 µm
(position). On the same web build only, a checkpoint during contact at tick 45
also reproduces the remaining receipts and poses exactly. The fixture isolates
an axial push above the floor with no gravity,
friction or restitution; it does not qualify support on a moving platform,
arbitrary contact geometry, or frictional transfer.

A fifth fixture, `web/examples/native-conformance/rotated-box.json`, supplies
initial root orientations. A +90° world-Z quaternion turns a box's long
horizontal axis vertical: a sphere with unchanged horizontal motion now hits
at the independently predicted nominal centre x = −0.22 m, where the separate
unrotated-wall lane remains ballistic and preserves the sphere’s +90° world-Y
orientation. A free kinematic box begins with mixed in-range Euler angles and
keeps that orientation throughout a translating path.
Its local +X vector is checked against an independent XYZ rotation-matrix
calculation; the full pose traces are compared at all 40 ticks with the same
tolerances as above, including both accepted near-unit scales (0.99991 and
1.00009). Fresh world creation normalizes authored root quaternions before
constructing the Web and native bodies, so their magnitude does not stretch
colliders or change contact geometry. The original source is still bound into
a Web checkpoint; this does not migrate old physics snapshots or accept a
different source document, even when it represents the same rotation. The Web
physics adapter also normalizes accepted authored local collider rotations.
This does not qualify complex rotated contacts or any authored rotational path.

A sixth fixture, `web/examples/native-conformance/revolute-joint.json`,
demonstrates a one-axis hinge, rather than a spherical pin or a free body.
The fixed pivot uses its local +Y and the dynamic link its local +Z, both
pointing along world +Z. Gravity on the off-plane assembly produces an
allowed axial moment and a rejected transverse moment. Tests verify closure
of both anchors within 0.1 mm, fixed axis within a unit-vector distance of 2×10⁻⁶, and rotation angle within 0.005 rad of an independent, fine-step
planar rigid-sphere pendulum calculation. An otherwise equivalent spherical
joint swings out of plane; an unjointed body falls without rotation. Native
and Web pose traces agree across the 40 ticks with the usual tolerances;
same-build Web checkpoint continuation is compared exactly.

The capsule fixtures add a straight segment along **body-local Y** dilated
by a sphere of the authored radius. In `oriented-capsule.json`, a 0.6 m
half-segment rotated onto world X catches a sphere at its analytically
predicted lateral surface (centre at about z = −0.25 m). At the same lateral
offset, the unrotated capsule and same-radius sphere leave the other two
lanes ballistic. The 32 positions and orientations are checked in both
runtimes. In `capsule-drop.json`, dynamic upright and horizontal capsules and
a same-radius ball fall onto the built-in floor. The expected support height
is `r + h |axisY|`: about 0.63 m upright and 0.18 m horizontal or spherical.
The last 21 sampled ticks must be within 2 mm of the analytical heights, with
cross-backend pose comparison over all 100 ticks. These do not qualify
off-axis cap impacts, character capsules, capsule-to-capsule contact or
kinematic push parity for a moving capsule.

`compound-flank.json` tests separate primitive parts on each fixed or
dynamic host body. A fixed body's root yaw and a box part's local yaw
jointly determine the contacted flank: removing only the local turn
moves the expected stop from +0.15 m to −0.52 m. A second probe hits an
offset capsule part while a third passes through the actual open gap.
A moving compound with two unequal spheres stops its authored origin
near −0.44 m when its forward local sphere hits a wall. Both runtimes
are checked over all 40 ticks, also with accepted near-unit local
quaternion scales 0.99991 and 1.00009. The fixture does not qualify
dynamic compound off-axis momentum or inertia, articulated compound
chains, or compound-to-compound contact.

`kinematic-compound.json` moves one rotated compound along a translating
path while maintaining its root orientation. Both the rotated offset box
and a second offset sphere contact their own dynamic probe after the
root reaches x = −0.55 m at tick 30. The open gap at the root and a
separate outer lane remain untouched. After the path clamps at tick 60,
the probes retain the expected 3 m/s until the end of the 80-tick trace.
All poses use the existing Web/native comparison tolerances, and Web
checkpoint continuation during a push reproduces the receipts and coast
exactly. Capsule parts were refused there for a one-frame difference of 0.65 mm;
they no longer are ([at random](#actors-families-and-surfaces), below).

## Precision profile

Both adapters accept `simulation.solver` (`standard` by default, or
`precision`) and dynamic bodies with initial `spin`, `linearDamping`
and `angularDamping`. See [rigid mechanics](rigid-mechanics.md#precision-and-damping)
for units, bounds and cost. The precision test in
`web/test/native-rigid-battery.test.mjs` compared 3,884 poses over eight
scenes, covering damping, flight, stacking, sliding, rolling, a thin wall,
a two-body collision and a bounce. The largest position difference and
quaternion chord were both zero in this run. Other builds and inputs
remain subject to the fixture tolerances.

## What a fixture may hold

`{format: 'this-3d.native-conformance/1', ticks, world, intents?, wrenches?}`
and the lists of [queries](#queries-in-a-fixture). `world` is a plain
`this.world/1` document. A field that the runner does not read is refused, not
ignored.

- **Nodes**: scene-v2 roots with a box or a sphere for primitive, and an
  initial orientation: intrinsic XYZ Euler degrees (each in [-360, 360]) or an
  [x,y,z,w] quaternion (components in [-1, 1], unit norm within 0.0001,
  normalized in double precision as the Web host does). Both together, or
  null, are refused.
- **Bodies**: fixed, dynamic and position-based kinematic; boxes, spheres,
  capsules, cylinders (`halfHeight` is half the straight part, along the local
  Y axis), compounds of 1 to 16 of them, and on a fixed body a convex hull or
  one of the declared [surfaces](world-surfaces.md). A box wider than 6 m that
  is not dynamic is the triangle mesh that the Web world makes of it; a
  compound part of that size is refused. At most 1,024 colliders.
- **The ground**: the built-in slab, or `simulation.terrain`.
- **Actors** with their `radius`, `halfHeight`, `speed`, `jumpSpeed`,
  `spawnJitter` (drawn from the world's `seed`) and `limbs`. `sight` is refused:
  the runner tells no actor what it sees.
- **Joints**: spherical, revolute, and bounded prismatic, between two distinct
  bodies, at most 64, anchors within ±100 m. A joint without `kind` is
  spherical. A revolute joint is `{kind:'revolute', a, b, anchorA, anchorB,
  axisA, axisB}`: at least one dynamic body, unit axes to 0.0001, anchors that
  agree within 1 mm and directions within 0.0001 at assembly. Motors and stops
  need the [native envelope](#native-only-mechanisms).
- **Paths** of kinematic bodies, which translate. **`wrenches`**: `{body,
  atTick, force?, torque?}`. **`intents`**: `{actor, tick, ticks?, move,
  jump?}`, the command an actor is given from that tick on for `ticks` steps.
- **What a host asks for**: `spawns`, `despawns` and `origins`, as the World
  takes them ([births](world-host-spawn.md), [the frame](world-origin.md)), each
  with its `atTick`: reserved and streamed bodies, copies with `like`, tiles that
  bring their own `surface`, and what moves with a `velocity`, a `spin` and a
  `solid` of its own. A frame then has `copies`, the poses of the bodies
  that the document does not name, and `origin` once it is not where it began.
  Reserved bodies held by a joint are refused.
- **`streams`**: [ground read from files](#ground-streamed-from-files).

What it does not have: snapshots, journals, resizable bodies, motorized joints
under the shared envelope, assets, hierarchies, rendering. Byte, entity and tick caps bound the trace.
This is not a registry release, a browser or a GPU test.

From the repo root, with the locked dependencies:

```sh
cargo build --locked -p this-3d-native-world
target/debug/this-3d-native-world < web/examples/native-conformance/fixture.json > /tmp/this3d-native-trace.json
npm --prefix web ci --ignore-scripts
THIS_3D_NATIVE_RUNNER="$PWD/target/debug/this-3d-native-world" \
  node --test web/test/native-conformance.test.mjs
```

Without `THIS_3D_NATIVE_RUNNER`, the Node test independently checks only the
public web path and explicitly skips the native comparison; the dedicated
native conformance CI supplies the binary.

## Native-only mechanisms

Pass the same fixture layout to the Rust runner with
`"format": "this-3d.native-mechanisms/1"` at the envelope level (not in
`world.format`). The output uses the same envelope tag. This opts into
native joint options, **not** a new shared Web capability. The original
envelope and its rejection tests are unchanged.

For example, the following entry in `world.simulation.joints` drives a
hinge at 0.5 rad/s against stops at ±0.4 rad:

```json
{
  "kind": "revolute", "a": "frame", "b": "rotor",
  "anchorA": [0, 0, 0], "anchorB": [0, 0, 0],
  "axisA": [0, 0, 1], "axisB": [0, 0, 1],
  "options": {
    "limits": [-0.4, 0.4],
    "motor": {"velocity": 0.5, "damping": 5, "maxForce": 2},
    "contacts": false
  }
}
```

Here the two named bodies must already exist and their anchor positions
must coincide at assembly. A slider uses `"kind": "prismatic"` and one
`"axis"` in the local frames instead of `axisA` and `axisB`. Its limits,
velocity and force cap are in m, m/s and N, instead of rad, rad/s and N·m.
`contacts: false` disables collisions **between these endpoints only**.
The slider requires the full initial orientations to agree (quaternion sign
does not matter); merely sharing an axis is not enough. For both mechanisms
the authored assembly defines zero. Hinge stops and position targets accept
[−π, π] rad; neither is a multi-turn encoder. A position motor takes `position`, `stiffness` and
`damping` instead of `velocity` and `damping`. Motors use Rapier’s force-based
model. An optional `maxForce` caps the applied force (slider) or torque
(hinge). Contacts default to enabled. Dynamic endpoints of motorized joints
are created with sleeping disabled; other bodies keep their ordinary sleep
policy. The fixture reader has no API to add a motor to an already running body.

Stops are solver constraints, not geometric clamps. Do not interpret
small solver residuals as deformation or use the static load checks as
automatic break thresholds.

**Input bounds (inclusive):** travel stops and linear position targets ±10,000 m,
velocity targets ±10,000 rad/s or m/s, force/torque caps 0–10⁹ N or N·m.
Stiffness and damping accept zero or [10⁻⁹, 10⁶]; smaller positive gains
are rejected rather than relying on a near-zero solver reciprocal. For a
linear motor, the gains have units N/m and N·s/m; for a hinge, N·m/rad and
N·m·s/rad. A zero cap or zero active gains produces no drive.

Run the fixture-level analytical checks without Node:
`cargo test --locked --offline -p this-3d-native-world --test mechanisms -- --nocapture`.
They compare the rigid-sphere pendulum period with its small-angle value
(including the sphere’s inertia), slider acceleration with gravity resolved
along the incline, and capped motor acceleration with F/m or torque/inertia.

## Passive bounded prismatic joint

A slider uses `{kind:'prismatic',a,b,anchorA,anchorB,axis,limits:[min,max]}`.
The shared `axis` is expressed in each body's local frame, with finite
components in [−1, 1] and unit norm within 0.0001 (normalized). For the
compatible Web/Rust slice, A must be fixed, B dynamic, with distinct IDs.
The two initial body frames must match within a sign-invariant quaternion
chord of 0.0001 and world anchor locations within 1 mm; author them exactly
aligned when portability matters. Stops are finite signed distances in
metres, within [−100, 100], containing zero with at least 1 mm total travel.
Signed displacement is B relative to A along the signed world image of
`axis`. The joint permits only that translation and locks relative rotation.
Web uses Rapier's prismatic descriptor with limits enabled; Rust locks the
same degrees of freedom and limits local LinX. Contacts stay enabled.
Stops are solver constraints with finite precision, not an exact clamp.
No motors, differing local frames, kinematic or double-dynamic rails are
admitted in this slice.

`prismatic-joint.json` rotates local +Y onto world +Z. Positive and negative
initial velocities reach the +0.7 m and −0.4 m stops while resisting
transverse gravity, unlike the unjointed falling control. All 60 tested
poses agree between public Web and native CLI within the existing position
and sign-invariant orientation tolerances. An additional Web test restores
a mid-travel checkpoint, verifies rejected inputs leave it unchanged, and
replays accepted transverse force and torque through both stops. This is
not a qualification of arbitrary loads, connected joint chains, or native
snapshot/wrench replay.

## Collision groups

Optional body field `collisionGroups: [membership, filter]` uses two unsigned
16-bit masks (0–65535). For bodies A and B, both `A.membership & B.filter`
and `B.membership & A.filter` must be nonzero for Rapier collision detection
to admit the pair; other collision rules still apply. Zero is valid and
cannot match. Omission retains Rapier's unmodified default: all authored
groups. The same masks apply to every collider of a compound body.
The built-in floor has default groups and cannot itself be configured.

This is collision-pair filtering, not geometry visibility, a sensor/event
API or a solver-only switch. World ray, overlap, sweep, actor sight and
character locomotion/support queries still use their own query filters
(or no group filter); masks do not hide objects or authorize movement.

The shared `collision-groups.json` fixture tests a 4 m/s sphere in four
lanes above the floor: reciprocal masks (including bit 15), one direction
only, no masks, and explicit all-bit masks. The one-direction sphere
passes the fixed compound wall and reaches +2 m after one second; the
other spheres halt near the nominal −0.3 m contact centre. The fixture
checks every tick on Web and native (20 µm position, 0.0002 sign-invariant
quaternion chord), and Web checkpoint/replay resumes before the impact.
This does not qualify every contact shape or backend combination.

## Queries in a fixture

Up to 64 of each list: `rays`, `overlapSpheres`, `overlapBoxes`,
`overlapCapsules`, `sweepSpheres`, `sweepBoxes`, `sweepCapsules`, `overlaps`,
`sweeps`, `sweepsOfAll`. An entry is what the call of the World takes
([volume queries](world-volume-queries.md), [families](world-query-families.md),
[rays](world-rigid-ray.md)) with a unique `id` and the committed `tick` it asks
about, 0 for the authored poses. All are validated before the simulation. The
trace answers each list under its own name, by tick then by ID: `{id, tick,
hit}`, with `hit: null` for nothing, or `{id, tick, hits, truncated}`. Asking
changes no frame.

The runner follows the World's rules on the same shapes, in double precision
too (`crates/native-world/src/queries.rs`, `convex.rs`), and casts its rays with
the backend. It has no tree: it looks at every solid, one after the other, so
whatever the trees of the Web world lose shows against it.

`rays.json`, `sphere-overlaps.json`, `sphere-sweeps.json`, `volume-queries.json`,
`cylinder-colliders.json`, `sphere-capsule-caps.json` and
`sphere-capsule-contenders.json` hold queries whose answers are written by hand
in `web/test/native-conformance.test.mjs`, from the dimensions of the shapes:
a rotated compound's flank and its open gap, exact ties, tangents a hair apart,
sensors, filters, a body that moves into the way, 1 mm either side of a turned
face. Both readers are within a micrometre of each, and a volume 1 % larger, a
filter or an exclusion left out is a difference in either.

## Actors, families and surfaces

`node --test web/test/native-families.test.mjs`, with the runner built.

- **By hand.** `web/examples/native-conformance/actors.json`: an actor walks
  onto a terrain and up its slope of one in four, one is stopped by a wall, one
  jumps, one rides a platform and one climbs a step; a statue has a head and an
  arm; two surfaces, one of heights and one of triangles. Every position and
  every answer is written from the closed form in the test, and holds for both
  readers: 2 µm on positions (3 µm after a hundred steps of a platform), 1 µm on
  rays, 10⁻⁸ on sweeps.
- **At random.** 16 worlds of 240 ticks: one to four actors with commands
  drawn at random among steps, ramps, walls, roofs, pillars, hulls, lifts and
  loose bodies, on a slab, a terrain, a grid of heights or a sheet. **All
  478,392 numbers are the same to the bit**, and so is what each step says of
  an actor: blocked, grounded, jumped, struck a ceiling.
- **Queries at random.** 3,840 in 16 such worlds: every call, seven kinds of
  volume, turning or not, every family, exclusions, layers, limb poses, hit
  limits. The same targets, parts and flags in the same order; travels at most
  0.1 µm apart.
- **Moving floors, bodies of several parts.** 16 worlds, and 200 run once: a
  floor of nine metres and two bodies of three parts, a capsule among them,
  go through eight loose solids of every kind. The same to the bit.
- **Fast bodies on sheets.** `web/test/sheet-motion.test.mjs`: every shape at 3
  to 100 m/s over terrains, surfaces and wide boxes, and 3,000 blows that drive
  a cylinder at a thin wall. The same to the bit.
- **Refused alike.** 22 documents and 24 queries that the World refuses are
  refused by the runner.

Run once over 300 worlds and 96,000 queries, all 3,200,820 numbers of the poses
were the same to the bit, and no answer differed in who, which part or how
many. The largest gap between two travels was 1.4 µm: a cylinder that turns and
comes in at a graze, where a nanometre of gap is that much way.

The rigid battery (`web/test/native-rigid-battery.test.mjs`), thirteen scenes
of friction, stacks, shots, bounces and collisions held to closed forms, is the
same to the bit as well.

What made it so: the runner takes a step of no duration when the world is
made, as the Web world does, so that the first walk finds what stands around
it; it reads a number to its last digit; it gives a rotation its length in
double precision, before the solver's single one; and it tells poses whole,
where the shortest text of a single is another double. Before, the battery was
up to 2 µm apart.

**Sines that are the same everywhere.** The axes of inertia of a body whose parts
are turned in it are found with an arc cosine and cosines. `enhanced-determinism`
left those to the system, whose last bit depends on its C library: such a body
left the path of its twin by one unit in the last place, sooner or later, and was
13 mm from it at most after 120 ticks. The backend is now built without `std`,
and finds them as the Web build does: of 480 worlds of such bodies thrown about,
31 parted before, and none does now. The feature `system-math` puts the system
back, for the witness that tells one from the other
(`web/test/native-families.test.mjs`).

Cargo unifies features of shared dependencies when building several packages.
The optics crate selects portable `libm` for `glam` so building it alongside
Rapier preserves that choice. CI builds the two together before running the
rigid replay comparisons. Changing the math library may affect the last
decimal places of the renderer's motion vectors.

**This is what was measured**, on Linux x86-64 with Node 22 and in CI with Node
24, for the pinned versions of the two backends: not a promise for every
processor, and not a determinism contract. The tests allow 1 µm on poses and
20 µm on travels.

## What a host asks for while it runs

`node --test web/test/native-families.test.mjs`: 16 countries of 150 ticks,
drawn at random somewhere within 600 m of the origin. Tiles of hills with aprons
of none, one or two cells, some laid anew over the old; hulls and pieces of
several parts; crates, balls and drums dropped on them, some taken back; walkers,
a ferry, a zone that sees who comes and goes; and a frame that moves about eleven
times in each, now and then by ninety kilometres. 565 births, 227 removals, 165
moves of the frame: **the 393,009 numbers are the same to the bit**, and so are
the answers of 1,152 queries asked meanwhile. Twelve commands that the World
refuses are refused by name.

The same countries again, where what moves is
[born thrown, turning, or as another solid](world-host-spawn.md#thrown-turning-or-another-solid)
than its model: 114 speeds, 119 spins, 142 solids, compounds among them, some of
them met by a ray or a sweep, and a zone that sees them come and go. The 409,716
numbers are the same to the bit. Without what they were born with, each of the
sixteen would have gone otherwise. Twenty births that the World refuses are
refused.

## Ground streamed from files

A Rust host has the [cell streams](cell-publication.md) of the Web world: the
residency with its levels and budgets (`crates/native-world/src/residency.rs`),
the ground laid before whoever is followed, in a frame that follows
(`streams.rs`), and the [file of a tile](cell-tiles.md) (`tiles.rs`), read and
decoded in threads of its own. It has no screen: of a view it keeps the cells and
their levels, for whoever would draw them.

```json
"streams": {"cellSize": 64, "like": "tile", "follow": ["rover", "walker"], "recentre": {"beyond": 256}, "latency": 12,
  "ground": {"loadRadius": 2, "keepRadius": 3, "maxResident": 60, "maxLoading": 10},
  "view": {"levels": [1, 3, 5], "maxResident": 169, "maxBytes": {"gpu": 700000}},
  "changes": [{"atTick": 200, "cell": [1, 0]}]}
```

```sh
target/debug/this-3d-native-world --cells country/ < journey.json
```

The files are `<i>_<j>_<level>.t3d`, and `<i>_<j>_<level>_<revision>.t3d` once a
cell is among the `changes`. A file is used exactly `latency` ticks after it was
asked for, and waited for if the disk is later: a run does not depend on the
machine. Each frame says in `streamed` what was published, what left and what
failed, and why.

`node --test web/test/native-streams.test.mjs`, both hosts on the same files:

- a journey of 1,500 ticks behind a ball at 32 m/s, 98 tiles laid, 35 taken up,
  three replaced, one of them under the ball, 507 versions of a view at three
  levels under a budget, eight frames: **every frame the same, to the bit**, and
  every cell comes and goes in the same tick;
- six walks of 700 ticks with levels, budgets, latencies and changes drawn at
  random: the same;
- files that come too late: the ball runs out of ground and falls out of the
  world at the same tick in both; a file that is missing or damaged is told.
