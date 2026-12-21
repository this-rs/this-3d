# Pose blending, masks and root motion without a renderer

`@this-rs/3d/pose-blend` (`web/presentation/pose-blend.js`) composes poses
on plain numbers. It has no renderer, skeleton type, clock or state, like
the [inverse-kinematics](inverse-kinematics.md) solvers it is meant to run
before. The host reads poses from its rig or clips and writes the result
back.

```js
import {blendPoses, blendSpace1D, rootMotionDelta} from '@this-rs/3d/pose-blend';

const locomotion = blendSpace1D([{at: 0, pose: idle}, {at: 1.5, pose: walk}, {at: 4, pose: run}], speed).pose;
const pose = blendPoses(locomotion, [{pose: wave, weight: 0.8, mask: {arm: 1, forearm: 1, spine: 0.3}}], {previous});
const [dx, , dz] = rootMotionDelta(walkRoot, tick, tick + 1);   // a command for the body's owner
```

## Contract

- **Pose.** An object mapping bone names to `{rotation?, position?}`:
  a unit quaternion `[x, y, z, w]` (within 1e-6) and a vector in metres, both
  local. At most 256 bones.
- **Layers.** `blendPoses(base, layers, {previous})` applies up to 16 override
  layers in order. A layer replaces a bone by `weight × mask[bone]`. A bone not
  listed in a mask is returned exactly as it was; a layer may not introduce a
  bone the base does not have. Inputs are never modified.
- **Additive layers.** A layer with a `reference` pose adds
  `reference⁻¹ ⊗ pose`, scaled by `weight × mask[bone]`, in the bone's own
  frame; positions add `pose − reference`. The reference must pose the same
  bones and channels as the layer, and the base must pose them too.
- **Rotation sign.** `q` and `−q` are one rotation. Interpolation takes the
  shortest arc and renormalizes, so two keys of opposite sign neither flip nor
  collapse. With `previous`, each output rotation is returned with the sign
  nearer to the previous output, so a consumer that compares raw components
  sees no jump.
- **One-axis blend space.** `blendSpace1D(samples, value)` clamps `value` to
  the samples' range and blends the two neighbours. Samples must pose the same
  bones at strictly increasing `at`.
- **Root motion is an output.** `sampleRootTrack` and `rootMotionDelta` read a
  keyed root translation (integer ticks from 0, linear between keys). A looping
  track adds its first-to-last displacement on every cycle, so the delta across
  the loop seam does not jump back. `withoutRootMotion` returns the pose with
  the root held at the first key. Nothing here moves a body or a collider: the
  host submits the delta to whatever owns the body and reads back what happened.

## Measured

`cd web && node --test test/pose-blend.test.mjs` (8 tests, about 1 s):

- Two clips blended on a planar two-bone leg put the foot on the analytic
  position at five weights, to 1e-12. A 10% weight error moves it by more
  than 1 mm.
- A layer masked to the arm leaves the leg bit-for-bit; unmasking the thigh
  moves the foot by the analytic amount (more than 0.3 m here).
- 120 frames whose keys alternate in sign: the largest frame-to-frame change
  equals the chord of the true rotation step to 1e-9.
- The blended leg is planted by `solveTwoBoneIk` to 1e-9 with unchanged bone
  lengths; a target 3 m away is reported unreached with the exact residual.
- Root positions match a piecewise oracle up to tick 6001; 200 per-tick
  deltas sum to the direct displacement across three loop seams.
- **Against collision.** The per-tick delta is submitted as an actor intent to
  a headless world with a wall. While free, the body stays within 2 mm of the
  animated root; at the wall it stops near x = 1.65 m while the clip's root
  reaches 2.7 m, and the host can read that gap. Running the same commands
  with and without a per-tick visual blend gives identical receipts.

Eight injected defects (sign alignment removed, mask ignored, mask weight
dropped, loop cycles not accumulated, `previous` ignored, unnormalized linear
mix, unclamped blend space, in-place pose keeping its translation) each make
the test fail.

## Not covered

No Rust twin yet, so no Rust/JavaScript parity check. No scale, no root
rotation, no curve interpolation other than linear. States, transitions,
two-axis blends, clips keyed by ticks, morph weights, retargeting between
compatible rigs and the cost per rig are in the [animation graph](pose-graph.md),
which also measures the additive layer. The `createAssetAnimator` crossfade is
unchanged and does not use this module.
