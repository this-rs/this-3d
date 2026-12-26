# An animation graph on ticks, without a renderer

`@this-rs/3d/pose-graph` (`web/presentation/pose-graph.js`) plays clips keyed
by integer ticks through states, conditioned transitions and blends along one
or two axes. It builds on [pose blending](pose-blend.md) and runs before the
[inverse-kinematics](inverse-kinematics.md) solvers. It has no renderer, no
clock of its own or hidden playback state. The host keeps all playback state
in one small JSON value.

```js
import {admitPoseGraph, initialGraphState, advanceGraph, poseOf} from '@this-rs/3d/pose-graph';

const graph = admitPoseGraph(document);          // checked once, frozen
let state = initialGraphState(graph);            // tick 0

// once per world tick, after the step:
state = advanceGraph(graph, state, {speed}, hit ? ['hit'] : []);   // what the body really did
const {pose, morphs} = poseOf(graph, state, {speed}, {previous});
```

Two neighbours:

- `web/presentation/pose-three.js` (`@this-rs/3d/pose-three`) turns Three
  animations into such clips and plays a loaded asset through a graph;
- `this-3d-pose` (`crates/pose`) is the native twin. It reads the same
  documents, gives them the same signature, and writes and reads the same
  states: a graph begun on one side goes on on the other.

```rust
let graph = PoseGraph::read(document)?;
let state = graph.advance(&graph.decode(saved)?, &[("speed", 1.4)], &["hit"])?;
let posed = graph.pose(&state, &[("speed", 1.4)], None)?;
```

## Contract

- **Rig and frames.** `rig.bones` lists the bones parent first, each with an
  optional `rest` rotation, position and scale. Values are local to the
  parent, in the glTF convention: right-handed, metres, unit quaternions
  `[x, y, z, w]`. At most 256 bones. `resolveRigPose(rig, pose)` gives every
  bone in the frame of the rig, unposed bones taking their rest values.
- **Clips.** `{length, loop, keys: [{tick, pose, morphs?}]}`. The first key is
  at tick 0, ticks increase strictly and none passes `length`. Every key poses
  the same bones and channels. Between keys, rotations take the shortest arc
  (a key and its negation are one rotation); positions, scales and morph
  weights are linear. On a key the stored pose is returned bit for bit. After
  the last key the pose is held; a looping clip starts again every `length`
  ticks. There is no time in seconds anywhere.
- **States.** A state is one clip or a blend of clips:
  - `blend`: samples at increasing positions of one parameter;
  - `grid`: `clips[j][i]` at `(xs[i], ys[j])`, blended along x in the two
    neighbouring rows, then along y;
  - `space`: samples anywhere on two axes. The document's points are cut into
    Delaunay triangles once, and the three around a place are blended by their
    share of it.

  Outside its samples a blend takes the nearest place of their range or
  outline.
- **Gaits in phase.** Clips of a blend run on the state's own tick count, and
  a walk and a run of unlike length drift apart. With `sync: true` they go
  round together: the state carries a `phase`, 0 to 1, that each tick moves by
  one part in the length of the mixture, the mean of the clips' lengths by
  their shares. Every clip must loop, and be drawn from the same point of the
  stride.
- **One graph, one set of bones.** Every clip used by a state poses the same
  bones and channels, and only bones of the graph's rig. A clip made for
  another rig is refused at admission with the path of the foreign bone.
- **Parameters.** Declared with `default`, `min`, `max`. A value outside the
  range is clamped, a missing one takes the default, an undeclared one is
  refused. With `smooth: n` the graph covers one part in `n` of what is left
  to the given value on each tick, and lands on it once a thousand-millionth
  of the range away. The smoothed value is in the state; conditions and poses
  use it.
- **Events.** Names declared in `events`, given with a tick, that hold on that
  tick alone.
- **Transitions.** `{from, to, ticks, ease, when, afterTicks, atEnd, restart,
  freeze}`. On each tick the transitions leaving the current state are tried
  in document order and the first whose conditions all hold starts: every
  `when` (a parameter strictly `above` or `below` a bound, or an `event`),
  `afterTicks` spent in the state, and `atEnd` for a single clip that does not
  loop. A transition needs at least one condition. `from: '*'` leaves any
  state but the one it leads to; `restart: true` lets it start that one again.
  The destination starts its own clock at 0. `ticks: 0` is a cut. A fade shows
  exactly the state it leaves on its first tick and exactly the state it
  reaches `ticks` later; `ease` is `linear` (default) or `smooth`.
- **What a fade starts from.** A state that goes on under it, or, with
  `freeze: true`, the pose of its first tick held still. A transition may start
  while another is still fading: the fades nest, 4 deep. The one that finds
  four starts from the pose of its tick held still. No transition waits.
- **State is a value.** `{graph, tick, state, since, phase?, fade,
  smoothed?}`: the graph's signature, the tick, the current state, the tick it
  began, and the fade still running with what it fades `from`, or the `frozen`
  pose. 145 characters of JSON in a single fade; a frozen pose adds the pose.
  `advanceGraph` returns the next value and changes nothing else; `poseOf` is
  pure. `encodeGraphState` / `decodeGraphState` write and read it, refusing a
  state of another graph, an unknown state name, a state that begins in the
  future and a fade that has already ended. `replayGraph(graph, journal,
  tick)` rebuilds the state from tick 0 and a list of what the host gave, with
  no stored state at all.
- **The signature** is a 64-bit mix of the admitted document. It guards
  against handing a state to the wrong graph. It is not a security digest.
- **Rotation sign.** With `previous`, each output rotation keeps the sign
  nearer to that pose, as in `blendPoses`.
- **Animation is not movement.** Nothing here has a handle on a world. The
  host reads the world, feeds parameters, and writes the pose to what it
  draws. Root motion stays an output of
  [`rootMotionDelta`](pose-blend.md) that the host submits as a command.
- **Layers.** A second graph may pose other bones (an arm); the host lays it
  over the first with a masked layer of `blendPoses`. A layer with a
  `reference` pose is additive.
- **Refusals** are `RangeError`s that start with the path of the fault, for
  example `graph.clips.walk.keys[2].pose.tail: not a bone of this rig`. The
  native twin says the same.

Budgets: 64 clips, 4,096 keys and 216,000 ticks per clip, 64 morphs, 32
parameters, 32 events, 64 states, 256 transitions, 8 conditions per
transition, 32 samples on one axis or in a space, 8 × 8 on a grid, fades and
smoothing of 3,600 ticks, 4 nested fades, 65,536 journal entries.

### Carrying a clip to another rig

- **`retargetClip(clip, {from, to, map, scale})`** is for rigs that only differ
  in size. It copies rotations bone for bone and gives each position its
  departure from rest, multiplied by `scale` (default: the ratio of the summed
  rest offsets of the bones involved). It is refused, naming the bone, when a
  posed bone or one of its ancestors has no counterpart, hangs from another
  parent, or has another rest orientation.
- **`retargetMotion(clip, {from, to, map, scale, align, marks})`** is for the
  others: other axes in the bones, other bones between the mapped ones, other
  proportions, another rest pose. Each mapped bone turns, in the frame of its
  rig, as its counterpart turns away from rest. With `align` (default) the
  limbs of the target first take the directions of the source's, so that arms
  at rest along the body still point where arms at rest in a T point. The
  topmost mapped bones move by the departure from rest, scaled.
- **Marks.** A source bone in `marks` keeps its place, rest place plus scaled
  departure, when its counterpart ends a two-bone limb: the limb is bent for
  it by the two-bone solver, on every tick, and a planted foot stays planted.
  Marks out of reach are listed in `missed` with the distance left.

### Three

- `poseClipFromAnimation(animation, {ticksPerSecond, loop, ticks, bones, root,
  perMesh})` samples every rotation, position and scale track on every tick,
  so the result is exact on ticks whatever the source interpolation (glTF
  cubic included). With `root` it also carries the weights of morph targets,
  under the names the meshes give them; `perMesh` names them `mesh.target`,
  for assets whose meshes weigh one name differently. What is not carried is
  listed in `skipped`. A looping clip must last a whole number of ticks, or be
  given one: `ticks: 62` plays 62.5 ticks in 62.
- `rigFromObject(root, bones)` reads a rig from the objects as they stand, with
  every node between the bones and `root`.
- `bindPose(root, bones)` binds named descendants once and fails before the
  first frame when one is missing or ambiguous; `apply(pose, morphs)` writes,
  `read()` returns the current local pose.
- An animator, of whichever kind, plays on another copy of its asset, or on
  another level of it: `const other = animator.prepare(root, animations)` finds
  the same bones and the same clips there, and refuses by name one that does not
  move the same way; `const back = animator.moveTo(other)` has it stand as the one
  that is left does, and goes on there. `back` goes back.
- `createGraphAnimator(root, animations, {clips, states, …})` plays the
  animations of an asset through a graph. What a clip leaves alone rests,
  during that clip, as the asset stood. `createAssetAnimator(root, clips,
  {approvedNames, graph})` is the same behind the checks of the
  [asset animator](cinematics.md): the graph's fades instead of its
  `crossfade`, which stays as it was for hosts that use it.

```js
const animator = createAssetAnimator(root, gltf.animations, {approvedNames: ['idle', 'walk', 'run', 'hit'], graph: {
  clips: {idle: {loop: true}, walk: {loop: true}, run: {loop: true}},
  parameters: {speed: {default: 0, min: 0, max: 6, smooth: 8}}, events: ['hit'],
  states: {idle: {clip: 'idle'}, hit: {clip: 'hit'},
    go: {blend: {parameter: 'speed', samples: [{at: 1.4, clip: 'walk'}, {at: 4, clip: 'run'}], sync: true}}},
  initial: 'idle',
  transitions: [{from: '*', to: 'hit', ticks: 4, when: [{event: 'hit'}], restart: true}, {from: 'hit', to: 'idle', ticks: 12, atEnd: true},
    {from: 'idle', to: 'go', ticks: 10, when: [{parameter: 'speed', above: .5}]}, {from: 'go', to: 'idle', ticks: 12, when: [{parameter: 'speed', below: .5}]}]}});
let state = initialGraphState(animator.graph);
// each tick:
state = advanceGraph(animator.graph, state, {speed}, events);
animator.sample(state, {speed});
```

## Measured

Three oracles, none of which shares a line with the code under test. A planar
figure whose expected positions are written by hand as piecewise-linear
functions of the tick; the same rotations as 3 × 3 matrices, by Rodrigues'
formula, blended by logarithm and exponential
(`web/test/fixtures/turns.mjs`); and one runner drawn from his feet.

`cd web && node --test test/pose-graph.test.mjs test/pose-graph-motion.test.mjs
test/pose-retarget.test.mjs test/pose-three.test.mjs`

- **Clips.** Keys come back bit for bit; five ticks between keys put foot and
  hand on the hand-written position to 1e-12; tick 47 of a 40-tick loop is
  tick 7, bit for bit.
- **Three dimensions.** On 40 random rigs of seven bones that rest and turn
  about every axis, half of them with sizes: clips, fades and an added layer
  put every bone where the matrices do, facing the same way, to 1e-11, at 240
  places. A turn of 3-4-5 about (1, 2, 2) puts a point on (−31, 208, −80)/225,
  and half of it on (29, 28, −20)/45, as on paper.
- **Transitions.** The first tick of a fade equals the state it leaves and
  the tick after its last equals the state it reaches, bit for bit; the nine
  ticks between match the hand-written blend to 1e-12. With two transitions
  holding at once the first listed is taken; the next starts one tick later
  and nests, and the nested pose matches the blend of blends. A cut shows the
  first key at once; `atEnd` fires on the last tick of a 20-tick clip, not
  before; strict bounds do not fire on equality.
- **Events, any state, restart.** A blow given on tick 7 starts on tick 7, not
  on 8; given again on 20 it starts anew and fades from itself; without
  `restart` it is left alone; from any state, in document order.
- **Interruption.** With a parameter flipping every tick and 100-tick fades,
  the state changes on every tick, the depth goes 1, 2, 3, 4, 1, …, and the
  fade that finds four shows on its first tick the pose there was, bit for bit.
- **Gaits.** A walk (40 ticks, 1.2 m) and a run (24 ticks, 2 m), at five paces
  over 400 ticks: in phase, the foot on the ground is still to 6·10⁻¹⁴ m from
  one tick to the next, and both feet are where one runner of the stride and
  the cycle in between has them. On one count of ticks the same foot slides by
  up to 28 cm in a tick. With a pace that changes under way the phase is the
  sum of what each tick added.
- **Blends on two axes.** Six grid samples are returned exactly, five interior
  points match the hand-written bilinear blend. In a space, 30 random sets of 3
  to 14 samples: whatever the triangles, a plane laid on the samples is that
  plane between them to 1e-12, a sample is itself bit for bit, a place outside
  gives what the nearest place of the outline gives (found by brute force), and
  200 pairs of places a millionth apart show no step.
- **Smoothing** follows `1 − (1 − 1/n)^t` to 1e-12 and lands on the predicted
  tick.
- **Superposition.** A second graph waving the arm, laid over a walk at 0.8
  through a mask: the hand lands on the hand-written angle, and hips, thigh
  and shin are unchanged bit for bit.
- **Planted foot.** Through a transition and 45 ticks, `solveTwoBoneIk`
  holds the foot on its mark to 1e-9 with both bone lengths unchanged.
- **After a restore.** A walker pushes toward a wall for 130 ticks and the
  graph's only input is the speed the body really had. Cut five ticks into a
  fade, keeping the world checkpoint and the graph's JSON: every later pose,
  graph state and receipt equals the uninterrupted run, bit for bit. A phase, a
  smoothed value and a frozen pose come back from the text the same way.
  `replayGraph` from tick 0 gives the same states.
- **Animation alone.** The same 200 ticks with no graph, with this graph and
  with another one give the same receipts and the same final checkpoint.
- **Between unlike rigs.** The oracle is a figure: where its joints rest and
  how each part has turned, written down twice with bones of any axes. On 20
  random pairs, with other names, a root over the hips and a bone in the middle
  of each arm, every joint and every part of the target is where the figure
  has it, to 1e-9. With other proportions every limb still points where the
  source's does and the hips travel in proportion. From a T to arms 50° lower,
  `align` makes the arms point the same; without it they are off by just that.
  A foot planted for 20 ticks, carried to a leg of other proportions, slides
  by 4.3 cm without a mark and 10⁻¹⁵ m with one.
- **Three.** A crossfade of 40 ticks between two animations that pose
  different things (positions, rotations, a size, two faces), on 201 ticks:
  graph and `createAssetAnimator` write the same values to 5·10⁻¹⁶. A second
  fade started before the first has ended is refused by the asset animator;
  the graph plays it, and goes on from its text on another copy of the asset.
  A rig read from an asset puts every joint where Three's matrices do. A
  skinned GLB with a morph plays the same through both.
- **The native twin.** `node scripts/check-pose-parity.mjs`: 1,458 cases, 399
  of them random graphs played for 140 ticks. 155 documents, states and poses
  are refused by both for the same reason. Of 56,123 graph states, 46,167 are
  the same text on both sides; the others hold a pose, which went through a
  sine. Of 1.9 million numbers 80 % are the same bits, and the largest
  difference is 9·10⁻¹⁵.
- **Refusals.** 44 malformed documents, each refused with the expected path;
  a state of another graph; inputs out of contract.

### Cost

Characters that share an admitted JavaScript graph can reuse the same
interpolated clip at the same whole tick. The graph allocates sample rows on
demand, up to 128 rows and 1 MiB of sample data across its played clips.
Fractional phases are computed directly. Each blend and returned pose has
its own values. Cache contents have no effect on replay or saved state.

Run `node --expose-gc examples/load-budget/run.mjs --axis=rigs --ticks=1200 --rounds=5`
from `web/` to measure a crowd. On a shared AMD EPYC 9V45 with Node
24.22.3, the median steady tick for 32 characters of 64 bones went from
0.607 ms on `8574598` to 0.270 ms with sample reuse and reusable scratch
space. This measures the headless animation workload, excluding skinning
and drawing. The comparison used the same five rounds on each revision
with other jobs running on the machine.

`node scripts/pose-cost.mjs blink --budget` (from `web/`), in CI on every push:
a chain of bones, three looping clips that pose every one of them, and a blend
of two reached by a fade. Medians, on a GitHub-hosted runner with an AMD EPYC
9V74:

| Bones | Node 24: steady blend | fading in from a third clip | Chrome 159: steady | fading | One advance |
|---|---|---|---|---|---|
| 4 | 3 µs | 5 µs | 4 µs | 5 µs | 1.5 µs |
| 24 | 9 µs | 16 µs | 12 µs | 20 µs | 1.5 µs |
| 64 | 21 µs | 39 µs | 31 µs | 52 µs | 1.5 µs |
| 256 | 88 µs | 148 µs | 130 µs | 206 µs | 1.5 µs |

The budget is four times what a two-core virtual machine had taken before the
script ran in CI, and at most 6 times the cost for 4 times the bones.

**Why 256 bones cost 6.5 times as much as 64, and no longer do.** A pose is an
object with one name per bone. One that gets its names one by one costs 26 ns a
name at 64 names and 85 ns at 256: V8 holds it as a hash table that it rebuilds
as it grows. Each clip, blend and fade wrote one. Now a pose that was admitted
is a row of numbers, 1 ns each, and names are written once, at the end, into a
copy of an object that already has them: 22 and 27 ns. On one machine (Node 22,
Intel Xeon at 2.1 GHz), a fade over 256 bones went from 967 to 153 µs, over 64
from 154 to 38. WebKitGTK 2.52 still pays for large objects: 25 µs for 64 bones
there, 141 for 256.

The native twin, on that same machine: 14 µs for 64 bones, 57 for 256
(`cargo test --release -p this-3d-pose --test budget -- --nocapture`).

### Controlled defects

`node scripts/check-controlled-defects.mjs --issue 171` (22) and `--issue 323`
(33): each is caught by a named test. Among them: gaits run on their own count
of ticks, an event that outlives its tick, a held pose that goes on, samples
cut along the long diagonal, a turn carried in the wrong frame, a mark that
turns the foot, a morph that falls to 0, a native graph that signs otherwise
or nests one fade more.

## Limits

- **Phase is one number per state.** The clips of a blend must be drawn from
  the same point of the stride; nothing looks for the steps in them, and a
  transition does not match the phase of the state it leaves.
- **A fade blends two running states at the parameters of the present tick**,
  unless it is asked to hold its source.
- **Scales multiply axis by axis** down the rig: exact while no bone turns
  under an uneven one, as a skeleton with uniform scales is. A shear is not
  represented.
- **Retargeting** keeps directions, hips and marks, not contacts between parts:
  a hand on a hip leaves it when the arm is longer. It does not carry scales,
  and a mark needs a limb of exactly two mapped bones. It is JavaScript only: a
  step of preparation, whose result plays on both sides.
- **The asset animator has two modes.** `play` and `crossfade` are what they
  were, with speeds and clips of any length; the graph counts whole ticks.
