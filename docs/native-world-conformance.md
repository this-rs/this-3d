# Native rigid-world conformance: first slice

The reference is the public JavaScript `@this-rs/3d/world` world path using
`@dimforge/rapier3d-compat` 0.21.0. The independent Rust adapter uses
`rapier3d` 0.36.1 (f32, enhanced determinism). The versions are not equivalent;
numerical tolerances below are part of this fixture's contract, not a guarantee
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
exactly. A capsule-part trial produced a one-frame position difference
of about 0.65 mm, beyond the comparator's 20 µm bound; this case is not
qualified and capsule parts are explicitly rejected for kinematic
compounds. It does not imply a failure of all capsule contacts.

The shared `this-3d.native-conformance/1` slice accepts only root scene-v2 box/sphere primitives with required dimensions,
primitive box/sphere/capsule rigid bodies (fixed, dynamic, position-based
kinematic) with optional root orientation, downward Y gravity, the built-in
finite box floor, authored kinematic paths, and spherical, revolute or bounded prismatic impulse
joints. Joint endpoints must be two distinct existing body IDs. Each local-space anchor component is bounded
to [-100, 100] m, with at most 64 joints. Contacts stay enabled, as on
the public web path. A joint with omitted kind is spherical. A revolute joint
uses `{kind:'revolute', a, b, anchorA, anchorB, axisA, axisB}`: distinct live
authored endpoints with at least one dynamic body, and each local axis finite
in [-1, 1] with unit norm within 0.0001 (normalized). At assembly the world-space
anchors must agree within 1 mm and the signed unit directions within 0.0001
Euclidean distance. Author them exactly aligned rather than on the tolerance
boundary; f32 and f64 rounding can differ close to those bounds. Opposite
signed directions, initial misalignment, motors and angle limits are not
supported. The hinge test is not a qualification of arbitrary off-axis
dynamics, contact-loaded hinges, or articulated chains. An initial orientation accepts either intrinsic XYZ Euler
degrees (each in [-360, 360]) or [x,y,z,w] quaternion (components in [-1, 1],
unit norm within 0.0001, normalized for the backend); both together or null
are rejected. A physical capsule uses `{kind:'capsule', radius, halfHeight}`
in metres, with each field in [0.001, 100]. `halfHeight` is half the straight
segment only, not the half-total body length. A standalone capsule's orientation comes from the body pose; a
capsule part inherits its local pose as well. There is no shape-axis
property or capsule visual primitive in this adapter. Path keys
still only translate. Static/kinematic box half-extents
above 3 m are explicitly unsupported. Fixed and dynamic compound bodies
accept 1–16 attached box/sphere/capsule parts in authored order.
Position-based kinematic compounds accept 1–16 box or sphere parts
with optional translating paths. All parts use
body-local translation (each component within ±100 m) and optional unit
[x,y,z,w] quaternion (same 0.0001 tolerance as for the root). Every part
uses the body's density, friction and restitution. The world admits at
most 1024 authored colliders. Fixed-box half-extents above 3 m are
unsupported for parts as for standalone boxes; legacy Web's large static
mesh substitution is outside this native slice. Nested compounds and
infinite planes are not supported. Other rejected capabilities include
actors/commands, other joint kinds and motors, terrain, scene
hierarchies, authored rotational paths, assets and rendering. There are
no native snapshots, journals,
queries, arbitrary event input, real-time driver or complete reusable world
lifecycle yet. Byte, entity and tick caps bound the trace. This is not a
registry release, a cross-backend determinism claim, a browser/GPU test, or
evidence of full solver or world parity.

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

## Committed ray probes

The native fixture envelope optionally accepts up to 64 `rays` entries
`{id, tick, origin, direction, maxDistance}`; the world document is unchanged.
Use a unique valid ID per probe and a tick from zero to the fixture's final
tick. Tick zero queries the authored pose; later ticks query committed poses
after despawns. Vectors are bounded to ±10,000, direction length must be at
least `1e-9`, and distance is in `[1e-6, 10000]` metres. The direction is
normalized before casting. All probes validate before simulation.

The native trace adds optional `rays` sorted by tick then lexical ID, each
`{id, tick, hit}`, with `hit: null` for no intersection. A hit matches the
public Web `World.raycast` shape `{id, tick, distance, position, normal}`,
where the hit ID is the authored body ID and the normalized surface normal
faces against the ray. Both cast actual collider surfaces, excluding the
built-in floor and sensor bodies and without solver collision-mask filtering.
The query is read-only. Exact ties choose lexical body ID, then original
compound-part order. Starts inside a collider query its exit surface.

The shared `web/examples/native-conformance/rays.json` independently tests a
rotated compound flank and through-gap miss, transformed sphere, exact tie,
sensor filtering, range, the floor exclusion, and a kinematic body moving into
the ray between ticks 0 and 4. In this fixture, Web and native positions and
distances agree within 5 µm, and normals within 2e−6 Euclidean difference.
A Web checkpoint reproduces the final committed hit. Unqueried native frames
are unchanged. Near-tangent contacts and near-tied surfaces can disagree
across backend builds; this is not native terrain, sweep, overlap or replay.

### Scheduled sphere overlaps

An optional `overlapSpheres` list schedules up to 64 read-only sphere
queries in the native fixture, separate from rays and sensor events.
Each entry takes a unique `id`, a committed `tick` (0 through the final
tick), and the Web `World.overlapSphere` arguments: `center`, `radius`,
optional `mode`, optional `excludeBodyIds`, and optional `maxHits`.
The position components are bounded to ±10,000 m, radius to
0.001–10,000 m, and the hit limit to 1–256 bodies (default 32).
Exclusions are at most 256 distinct authored body IDs.

Each optional output sample is `{id,tick,hits,truncated}` in tick then
lexical query order. Each hit is `{id,mode,parts}` in lexical body order;
parts are zero-based authored collider indices. Truncation indicates
an additional intersecting **body**, not an omitted part of a returned
body. Native checks the actual current collider shapes and poses;
it ignores the implicit floor, sensors, and physics collision masks.
Native fixed/kinematic boxes within the shared size bound are solid
cuboids. This does not expand native admission to Web large boxes
beyond 3 m half extents.

`web/examples/native-conformance/sphere-overlaps.json` contains an
independent geometric witness for a rotated compound's occupied parts,
gap and outside controls, filtering/truncation, solid box containment,
and committed kinematic motion. The exactly representable axial
sphere–sphere tangency at separation 0.375 m is a hit on both backends;
0.374/0.376 m are opposite controls. Near arbitrary transformed
tangencies, floating-point results can differ across backends; there
is no additional geometric tolerance. Native queried/unqueried frames
match exactly and Web checkpoints remain unmodified. This is a sampled
sphere-overlap contract, not arbitrary shape-query, sweep, or native
checkpoint parity.

### Scheduled sphere sweeps

The optional `sweepSpheres` list schedules up to 64 current-pose
queries, with unique `id`, committed `tick`, `center`, `radius`,
`direction`, `maxDistance`, optional `mode` and at most 256 distinct
`excludeBodyIds`. The finite centre/direction components are bounded
to ±10,000, radius to 0.001–10,000 m, maximum travel to
0.000001–10,000 m, and direction length must be at least 10⁻⁹. A result
is `{id,tick,hit}` with `hit:null` or
`{id,mode,part,tick,distance,center,initialOverlap,normal}`.

The native runner checks the actual narrow-phase shapes of authored
colliders, not bounding volumes. It ignores sensors, the implicit
floor and collision masks. Committed target poses stay frozen for
this query. True starting intersection wins over numerical zero
cast time and has no unique normal. Otherwise the earliest hit wins;
exact ties follow lexical body IDs then authored part order. The
reported travel cannot exceed the caller's original bound even when
the f32 backend bound rounds upward. It does not change physics,
predict moving targets, or add checkpoint support to this runner.

The shared fixture `web/examples/native-conformance/sphere-sweeps.json`
uses independent plane and expanded-sphere travel, a thin slab, a
compound's real hole, filtered controls, the post-commit kinematic pose,
and an analytic sphere tangency and nearby miss. A positive 0.5 µm
gap that casts at numerical zero also checks starting-overlap priority.
Queried vs unqueried native frames match, as do active/restored Web
results and pre-/post-query checkpoints. On the rotated compound
face the travel was about 2.500330 m vs geometric 2.500000 m on
**both** backends; their returned normals differed by about 0.00113
in unit-vector norm. This fixture uses separate documented gates
(0.5 mm travel versus geometry and 0.0015 unit-vector error for this
face); it is parity evidence, not universal TOI accuracy or
cross-backend agreement at other tangencies.
