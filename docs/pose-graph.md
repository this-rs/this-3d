# An animation graph on ticks, without a renderer

`@this-rs/3d/pose-graph` (`web/presentation/pose-graph.js`) plays clips keyed
by integer ticks through states, conditioned transitions and one- or two-axis
blends. It builds on [pose blending](pose-blend.md) and runs before the
[inverse-kinematics](inverse-kinematics.md) solvers. It has no renderer, no
clock of its own and no hidden memory: everything the graph remembers is one
small JSON value that the host keeps.

```js
import {admitPoseGraph, initialGraphState, advanceGraph, poseOf} from '@this-rs/3d/pose-graph';

const graph = admitPoseGraph(document);          // checked once, frozen
let state = initialGraphState(graph);            // tick 0

// once per world tick, after the step:
state = advanceGraph(graph, state, {speed});     // what the body really did
const {pose, morphs} = poseOf(graph, state, {speed}, {previous});
```

`web/presentation/pose-three.js` (`@this-rs/3d/pose-three`) turns a Three
`AnimationClip` into such a clip and writes a pose to named bones.

## Contract

- **Rig and frames.** `rig.bones` lists the bones parent first, each with an
  optional `rest` rotation and position. Values are local to the parent, in
  the glTF convention: right-handed, metres, unit quaternions `[x, y, z, w]`.
  At most 256 bones. `resolveRigPose(rig, pose)` gives every bone in the frame
  of the rig, unposed bones taking their rest values.
- **Clips.** `{length, loop, keys: [{tick, pose, morphs?}]}`. The first key is
  at tick 0, ticks increase strictly and none passes `length`. Every key poses
  the same bones and channels. Between keys, rotations take the shortest arc
  (a key and its negation are one rotation), positions and morph weights are
  linear. On a key the stored pose is returned bit for bit. After the last key
  the pose is held; a looping clip starts again every `length` ticks. There is
  no time in seconds anywhere.
- **States.** A state is one clip, a one-axis `blend` (samples at strictly
  increasing positions of a parameter), or a two-axis `grid` (`clips[j][i]` at
  `(xs[i], ys[j])`, blended along x in the two neighbouring rows, then along
  y). A value outside the samples takes the nearest edge. Every clip of a
  blend runs on the state's own tick count; their phases are not matched.
- **One graph, one set of bones.** Every clip used by a state poses the same
  bones and channels, and only bones of the graph's rig. A clip made for
  another rig is refused at admission with the path of the foreign bone.
- **Parameters.** Declared with `default`, `min`, `max`. A value outside the
  range is clamped, a missing one takes the default, an undeclared one is
  refused.
- **Transitions.** `{from, to, ticks, ease, when, afterTicks, atEnd}`. On each
  tick the transitions leaving the current state are tried in document order
  and the first whose conditions all hold starts: every `when` bound (strict
  `above` or `below`), `afterTicks` spent in the state, and `atEnd` for a
  single clip that does not loop. A transition needs at least one condition.
  The destination starts its own clock at 0. `ticks: 0` is a cut. A fade shows
  exactly the state it leaves on its first tick and exactly the state it
  reaches `ticks` later; `ease` is `linear` (default) or `smooth`.
- **Interruption.** A transition may start while another is still fading; the
  fades nest, at most 4 deep. At that depth the next transition waits, and a
  fade that ends takes everything under it with it.
- **State is a value.** `{graph, tick, state, since, fade}`: the graph's
  signature, the tick, the current state, the tick it began, and the fade
  still running (with what it fades from, recursively). 145 characters of JSON
  in a single fade. `advanceGraph` returns the next value and changes nothing
  else; `poseOf` is pure. `encodeGraphState` / `decodeGraphState` write and
  read it, refusing a state of another graph, an unknown state name, a state
  that begins in the future and a fade that has already ended.
  `replayGraph(graph, journal, tick)` rebuilds the state from tick 0 and a
  list of parameter changes, with no stored state at all.
- **The signature** is a 64-bit mix of the admitted document. It guards
  against handing a state to the wrong graph. It is not a security digest.
- **Rotation sign.** With `previous`, each output rotation keeps the sign
  nearer to that pose, as in `blendPoses`.
- **Animation is not movement.** Nothing here has a handle on a world. The
  host reads the world, feeds parameters, and writes the pose to what it
  draws. Root motion stays an output of
  [`rootMotionDelta`](pose-blend.md) that the host submits as a command.
- **Retargeting.** `retargetClip(clip, {from, to, map, scale})` copies
  rotations bone for bone and gives each position its departure from rest,
  multiplied by `scale` (default: the ratio of the summed rest offsets of the
  bones involved). It is refused, naming the bone, when a posed bone or one of
  its ancestors has no counterpart, hangs from another parent, or has another
  rest orientation.
- **Layers.** A second graph may pose other bones (an arm); the host lays it
  over the first with a masked layer of `blendPoses`. A layer with a
  `reference` pose is additive: it adds `reference⁻¹ ⊗ pose`, scaled by its
  weight, in the bone's own frame.
- **Three.** `poseClipFromAnimation(clip, {ticksPerSecond, loop, bones})`
  samples every rotation and position track on every tick, so the result is
  exact on ticks whatever the source interpolation (glTF cubic included).
  Scale and morph tracks are not carried and are listed in `skipped`. A
  looping clip must last a whole number of ticks. `bindPose(root, bones)`
  binds named descendants once and fails before the first frame when one is
  missing or ambiguous; `apply(pose, morphs)` writes local values and named
  morph weights, `read()` returns the current local pose.
- **Refusals** are `RangeError`s that start with the path of the fault, for
  example `graph.clips.walk.keys[2].pose.tail: not a bone of this rig`.

Budgets: 64 clips, 4,096 keys and 216,000 ticks per clip, 64 morphs, 32
parameters, 64 states, 256 transitions, 8 conditions per transition, 32
samples on one axis, 8 × 8 on a grid, fades of 3,600 ticks, 4 nested fades,
65,536 journal entries.

## Measured

`cd web && node --test test/pose-graph.test.mjs` (13 tests, about 2 s). The
rig is a planar figure, so every expected position is written by hand as a
piecewise-linear function of the tick, without the code under test.

- **Clips.** Keys come back bit for bit; five ticks between keys put foot and
  hand on the hand-written position to 1e-12; tick 47 of a 40-tick loop is
  tick 7, bit for bit.
- **Transitions.** The first tick of a fade equals the state it leaves and
  the tick after its last equals the state it reaches, bit for bit; the nine
  ticks between match the hand-written blend to 1e-12. With two transitions
  holding at once the first listed is taken; the next starts one tick later
  and nests, and the nested pose matches the blend of blends. A cut shows the
  first key at once; `atEnd` fires on the last tick of a 20-tick clip, not
  before; strict bounds do not fire on equality.
- **Interruption.** With a parameter flipping every tick and 100-tick fades,
  the depth goes 1, 2, 3, 4 and stays there; the fifth transition waits until
  tick 101, when the oldest fade ends.
- **Blends.** Six grid samples and three axis samples are returned exactly;
  five interior points match the hand-written bilinear blend; outside the
  grid the nearest edge answers.
- **Same arithmetic as `blendPoses`.** The graph blends admitted poses without
  checking them a second time. On 400 random pairs, including one rotation
  written with both signs and two rotations 1e-9 apart, it gives the bits of
  `blendPoses`.
- **Superposition.** A second graph waving the arm, laid over a walk at 0.8
  through a mask: the hand lands on the hand-written angle, and hips, thigh
  and shin are unchanged bit for bit. Masking the arm out returns the walk
  exactly and moves the hand by the chord of the angle the layer added
  (0.94 m here). An additive layer adds its departure from its reference.
- **Rotation sign.** A clip whose keys alternate in sign gives the same foot
  as the plain clip on every one of 90 ticks, through a fade; with `previous`
  the largest step between ticks is the loop seam, never a flip.
- **Planted foot.** Through a transition and 45 ticks, `solveTwoBoneIk`
  holds the foot on its mark to 1e-9 with both bone lengths unchanged. A mark
  out of reach is reported unreached, with a residual equal to the distance
  minus the leg, and the leg no longer than its bones.
- **After a restore.** A walker pushes toward a wall for 130 ticks and the
  graph's only input is the speed the body really had: it walks from tick 1
  and goes idle on the first tick the body covers less than 0.5 m/s (tick 50,
  one tick after the contact). Cut five ticks into that fade, keeping the
  world checkpoint and the graph's JSON: every later pose, graph state and
  receipt equals the uninterrupted run, bit for bit, and the final world
  checkpoints are equal. `replayGraph` from tick 0 gives the same states, from
  the full journal and from a journal of two entries.
- **Animation alone.** The same 200 ticks with no graph, with this graph and
  with another one (other clips, thresholds and fades, other poses) give the
  same receipts and the same final checkpoint.
- **Retargeting.** A walk carried to a taller rig keeps its angles: sole and
  palm land on the positions computed with the taller bones, and the root
  travels 1.405 times as far. A rig with another parent, another rest
  orientation, a missing counterpart or a doubled one is refused by name.
- **Three.** A clip with a three-key position track and two rotation tracks,
  looping: at twelve ticks over several loops the bones written from the
  resampled clip equal those written by `createAssetAnimator`, to 1e-12. A
  glTF cubic track read through `GLTFLoader` matches the Hermite polynomial
  to 1e-12 on five ticks.
- **Refusals.** 41 malformed documents, each refused with the expected path;
  three budgets; a state of another graph; inputs out of contract.

### Cost per rig

`web/support/pose-graph-bench.mjs`: a chain of bones, three looping clips that
pose every bone, a walk/run blend reached by a fade. Median of 400 samples,
Node 22, on an unnamed two-core virtual machine. An observation, not a claim
about any device.

| Bones | One pose, steady blend of two clips | One pose, same blend fading in from a third clip | One advance |
|---|---|---|---|
| 4 | 4 µs | 6 µs | under 5 µs |
| 24 | 18 µs | 28 µs | under 5 µs |
| 64 | 60 µs | 95 µs | under 5 µs |
| 256 | 390 µs | 610 µs | under 5 µs |

These are warm medians. The same bench with 120 samples inside the test
process, cold, gives up to twice as much: 14 and 19 µs for 4 bones, 55 and
57 µs for 24, 100 and 200 µs for 64, 620 and 920 µs for 256.

The cost of a pose does not grow in proportion between 64 and 256 bones
(6.5 times for 4 times the bones). The cause was not looked for.

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 171`: 22 defects, each
caught by a named test. Sixteen in the graph and the bridge (fade weight
reversed, transition order ignored, destination clock not reset, loop not
wrapped, finished fade kept, depth unbounded, fade dropped on save, foreign
state accepted, grid axes swapped, shortest arc lost, morphs not blended,
rest frame, hierarchy and scale of a retarget, a Three clip sampled one tick
late, an open loop accepted), four in `pose-blend` (mask ignored, additive
layer replacing, sign not kept, root loop not accumulated) and two in the IK
solver (unreachable target reported reached, weight ignored).

## Limits

- **JavaScript only.** There is no Rust twin of the graph or of pose blending,
  so no parity check and nothing in the native runner.
- **No phase matching.** The clips of a blend run on the same tick count. A
  walk and a run of different lengths drift out of step and the feet slide;
  matching them needs a phase carried in the state.
- **No transition from any state, no transition back into the same state**, no
  condition on an event, no blend of parameters over time: a parameter acts on
  the tick it is given.
- **Nesting stops at four fades.** A fifth transition waits; it is not queued
  with its start tick, so it starts when room appears if its condition still
  holds.
- **A fade blends two running states at the parameters of the present tick.**
  The source of a fade is not frozen.
- **Retargeting is by angle between compatible rigs only**: same hierarchy and
  same rest orientations on the bones involved. No correction of proportions
  beyond one scale, no retargeting of IK marks.
- **The Three bridge carries rotation and position.** Scale tracks and morph
  tracks are skipped and listed; morph weights are written by name only.
  `createAssetAnimator` keeps its own crossfade and does not use the graph.
- **Two-axis blends are grids**, not free sets of samples.
- **No 3D oracle.** The hand-written expectations are planar (rotations about
  one axis). Rotations about several axes are covered by the agreement with
  `blendPoses`, whose own tests are planar too, and by the comparison with
  Three on one clip.
- **Cost** is measured on one unnamed virtual machine, in Node, for chains.
