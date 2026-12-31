# Inverse kinematics

`this-3d-kinematics` (`crates/kinematics`) and its JavaScript twin
`@this-rs/3d/inverse-kinematics` (`web/presentation/inverse-kinematics.js`)
solve three problems on plain numbers:

| Solver | Rust | JavaScript | Use |
|---|---|---|---|
| Two-bone chain | `solve_two_bone(&TwoBone)` | `solveTwoBoneIk({...})` | a foot on the ground, a hand on an object |
| Aim | `solve_aim(&Aim)` | `solveAimIk({...})` | a head, an eye or a held object turned toward a point |
| Bounded chain | `solve_chain(&Chain)` | `solveChainIk({...})` | a spine, a tail, a tentacle |

They are pure functions: no renderer, no skeleton type, no clock, no random
number and no state kept between calls. The same inputs give the same outputs.
Vectors are `[x, y, z]`, rotations are unit quaternions `[x, y, z, w]`, numbers
are `f64`, and all inputs of one call share one space (called *world* here).

The engine has no skeleton abstraction of its own: on the web a rig is a
Three.js hierarchy animated by `createAssetAnimator`. The solvers therefore
read joint positions and return rotations; the host reads and writes its rig.

## Order of application

Inverse kinematics corrects an animated pose, so it runs after the clips:

1. Evaluate the clips (`animator.sample(tick)`), then update world matrices.
2. Read the animated world position of each joint, and the animated world
   rotation of each bone you will write.
3. Solve. Independent chains can be solved in any order; a chain that depends
   on another (a foot aim after its leg) reads the earlier solution's output.
4. Write the rotations **parent first**. Every solver returns *world deltas*:
   the new world rotation of a bone is `delta * animatedWorld`
   (`apply_delta` / `applyDelta`). `world_delta_to_local(parentWorld,
   animatedWorld, delta)` gives the local rotation to store, where
   `parentWorld` is the parent's world rotation as it will be rendered: the
   unchanged one for the first bone of a chain, the *new* one for a bone whose
   parent the solve also turned.
5. Update world matrices again before rendering or before a solver that
   depends on the result.

```js
import {applyDelta, solveTwoBoneIk, worldDeltaToLocal} from '@this-rs/3d/inverse-kinematics';

const leg = solveTwoBoneIk({root: hip, mid: knee, tip: foot,
  target: [foot[0], height(foot[0], foot[2]) + ankle, foot[2]],
  pole: [1, 0, 0], maxBend: 2.6, weight: planted});
thigh.quaternion.fromArray(worldDeltaToLocal(pelvisWorld, thighWorld, leg.rootRotation));
shin.quaternion.fromArray(worldDeltaToLocal(applyDelta(leg.rootRotation, thighWorld), shinWorld, leg.midRotation));
```

`midRotation` already contains the upper bone's delta, and each rotation of a
chain already contains its parents': they are world deltas, not local ones.

## Weight

Every solver takes `weight` from 0 to 1. The deltas are interpolated on the
sphere from the identity; 0 returns exactly the animated pose and 1 exactly the
solution. Positions are always recomputed from the rotations, so bone lengths
are those of the animated pose at every weight. `reached`, `residual`, `bend`,
`angle`, `clamped` and `aimed` describe the full-weight solution.

## Two-bone chain

Input: the animated `root`, `mid` and `tip` positions, the `target` of the tip,
an optional `pole` *direction* the middle joint bends toward (for a pole point
pass `point - root`), `weight`, and `minBend`/`maxBend`, the bend of the middle
joint in radians (0 is straight, π is folded back; defaults 0 and π).

Output: `mid`, `tip`, `rootRotation`, `midRotation`, `bend`, `reached`,
`residual`.

| Case | Result |
|---|---|
| Target farther than the chain, or than `minBend` allows | chain extended as far as allowed toward the target; `reached` false, `residual` is the missing distance; no NaN |
| Target closer than the bones or `maxBend` allow | chain folded as far as allowed; `reached` false |
| Target on the root | the animated root-to-tip axis is kept (or the upper bone's direction if the animated tip is on the root too); finite result |
| No pole | the animated bend side is kept |
| Pole collinear with the root-to-target axis (relative 1e-6) | the pole is ignored and the animated bend side is kept |
| Pole and animated bend both collinear (a straight chain) | a fixed perpendicular, from the world axis least aligned with the chain |
| A bone shorter than 1e-9 | refused: `upper bone has zero length` / `lower bone has zero length` |
| A coordinate that is not finite or beyond 1e6 | refused, naming the field |
| `weight` outside 0..1, bend limits out of order or beyond π | refused, naming the rule |

## Aim

Input: the bone's world `position`, its animated world `rotation`, the
`target`, the bone-local `forward` axis that must point at it (default
`[0, 0, 1]`), a bone-local `up` axis (default `[0, 1, 0]`), an optional
`worldUp` direction, `maxAngle` (default π) and `weight`.

Without `worldUp` the bone swings along the shortest arc and keeps its roll.
With `worldUp` it is then rolled about the aimed axis so that `up` leans toward
`worldUp`. `maxAngle` bounds the swing away from the animated direction: beyond
it the bone turns `maxAngle` toward the target, `clamped` is true and `aimed`
is false. A target on the bone gives the identity delta with `aimed` false. A
target exactly behind turns the bone about its own up axis.

Refused: a zero-length `forward`, `up`, `worldUp` or `rotation`; `forward`
parallel to `up`; `maxAngle` outside 0..π; `weight` outside 0..1; coordinates
that are not finite or beyond 1e6.

## Bounded chain

Input: 2 to 32 animated `joints` from the root to the tip, the `target`,
`weight`, `iterations` (1 to 64, default 16 in JavaScript) and `tolerance`
(default 1e-4 in JavaScript). Rust has no defaults: every field is given.

The solver is FABRIK with a fixed upper bound on passes. It stops as soon as
the tip is within `tolerance`, and reports the passes run, `reached` and
`residual`. A target beyond the total length gives a straight chain in zero
passes. It has **no pole and no joint limits**: use the two-bone solver for
limbs. Convergence is slow when the chain must fold onto itself: on the test
corpus 94.3 % of reachable targets were met within 1e-4 of the reach in 32
passes; the others return the best pose found with `reached` false.

## Measurements

Printed by the tests (`cargo test -p this-3d-kinematics -- --nocapture`) and
by `node scripts/check-kinematics-parity.mjs`:

- Two-bone, 20 000 random reachable cases: largest distance from the tip to the
  target 1.6e-14, largest bone length drift 3.1e-15.
- Continuity: moving the target by 1e-6 moves the middle joint by at most 5.02
  times as much on the corpus (no jump of the bend side while the pole stays
  away from the chain's axis).
- Aim: largest direction error 4.2e-15.
- Rig round trip (`world_delta_to_local` applied parent first, then forward
  kinematics): 1.8e-15.
- Rust and JavaScript on the shared corpus of 1444 cases, 22 of them refused
  with the same reason: largest difference 8.9e-16; 96 % of the numbers are
  bit-identical. The two are **not** bit-identical in general: sine, cosine and
  arctangent come from the platform on each side. The script fails above 1e-12.
- Cost: the release budget test and the parity script print the time per solve;
  the test fails if 100 two-bone chains exceed 0.25 ms natively, the script if
  they exceed 2 ms in JavaScript. Measured on an Apple-silicon laptop: 127 ns
  per two-bone solve, 77 ns per aim and 352 ns per four-joint chain natively
  (0.013 ms for 100 limbs); 3.4 µs per two-bone solve in Node.js while the
  machine was busy (0.34 ms for 100 limbs). There is no WebAssembly build of this crate:
  the web uses the JavaScript twin, as it does for cinematics.

## Limits

- No skeleton, retargeting, or constraint graph: the host declares which bones
  form a chain and applies the result.
- No twist limits, no hinge axis: the middle joint bends in the plane given by
  the pole.
- The bounded chain has no pole and no per-joint limits.
- Exactly on a degenerate configuration the fallbacks above apply; a pole that
  crosses the chain's axis flips the bend side, as it must.

## Example

`node web/examples/inverse-kinematics.mjs` and
`cargo run -p this-3d-kinematics --example foot_on_slope` plant a foot on
ground given by a height function, then tilt it onto the slope with a bounded
aim. Both print the same lines. It is a headless example: no browser scene
drives a rendered rig with it yet.

See [bounded inverse observation](inverse-observation.md) for calibrated feature hypotheses and retargeting.
