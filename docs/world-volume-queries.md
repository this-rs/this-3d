# Trusted oriented box and capsule queries

`world.overlapBox`, `world.overlapCapsule`, `world.sweepBox` and `world.sweepCapsule` extend the [sphere overlap](world-overlap-sphere.md) and [sphere sweep](world-sweep-sphere.md) to two oriented volumes, against the same **committed authored rigid-body colliders**. They are trusted host queries, not actor capabilities and not visual picking.

```js
const blocked = world.sweepBox({
  center: [0, 1, 0],
  halfExtents: [0.3, 0.9, 0.2],
  rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
  direction: [1, 0, 0],
  maxDistance: 4,
  mode: 'fixed',
});
const crowd = world.overlapCapsule({center: [2, 1, 0], radius: 0.35, halfHeight: 0.55, maxHits: 8});
```

- **Volumes.** A box takes `halfExtents` in metres (0.001–10,000 per axis). A capsule takes `radius` and `halfHeight` (same bounds) and lies along its local Y axis, as authored capsule colliders do. `rotation` is an optional `[x, y, z, w]` quaternion whose norm is within 1e-6 of one; it is normalized, and defaults to identity. `center` is bounded to ±10,000 m per component. Unknown keys, non-finite values and a degenerate direction are refused before traversal.
- **Overlap result.** The same detached `{tick, hits, truncated}` as the sphere overlap: one entry per authored body in lexical ID order, with the zero-based authored indexes of the intersected parts. `maxHits` (1–256, default 32), `mode` and `excludeBodyIds` behave identically.
- **Sweep result.** The first hit, or `undefined`: `{id, mode, part, tick, distance, center, initialOverlap, normal}`. The volume translates without rotating; `distance` is the travel of its centre in metres and `center` its centre at impact, not a surface contact point. `normal` is a unit **world-space** vector facing against the sweep. A starting intersection blocks at zero distance with `initialOverlap: true` and `normal: null`, even when the motion leaves the body.
- **Geometry actually tested.** Rapier's narrow phase against the transformed collider, with no bounding-box approximation. A large fixed or kinematic box whose collider is a triangle shell internally is tested as the solid authored cuboid at the same committed transform, including complete containment.
- **No mutation.** Queries read current shapes; they write no pose, journal, physics setting or future command, create no collider and do not refresh the broad phase. Traversal visits every authored collider, bounded by the existing collider budget (1,024), and skips the narrow phase for a sphere, box, capsule or cylinder collider whose bounding sphere the query provably cannot reach (5 cm margin); hulls and meshes are always tested. The bounds are read once per committed tick. Actor capsules, the implicit floor, terrain and visual meshes are excluded.

## Measured limits

Rapier stores shapes and transforms in `f32`. On the fixtures of this slice:

| Pair | Reference | Largest error |
| --- | --- | --- |
| Box or capsule sweep against a flat face (wall, rotated plate, solid cuboid, 8 mm blade) | support-function distance to the face plane | below 0.2 mm, normal within 1e-3 |
| Capsule sweep against a sphere | segment-to-point distance | 1.3 mm of over-travel, normal within 5e-3; declared band 2 mm |
| Box or capsule overlap against 60 spheres, 200 random poses | closed-form signed gap | no disagreement outside a 50 µm undecided band |

The curved-pair sweep error is over-travel, so a caller that needs clearance must keep its own margin. Sphere queries keep their own refinements; `sweepSphere` remains the precise choice for a sphere.

## Not covered

No convex-hull or mesh query volume, no rotation during a sweep, no all-hits sweep, no collision-layer filtering. Actors and the ground as targets, a support on a seam, a turned convex hull and the comparison with the native runner are in [world-query-families.md](world-query-families.md). No throughput claim is made.

## Reproduce

```sh
cd web && npm ci --ignore-scripts
node --test test/world-volume-queries.test.mjs
```

The test compares sweeps with analytic distances for seven orientations, checks overlaps against an independent double-precision oracle that never calls Rapier, covers compound parts, kinematic motion, despawn and cold restore, and verifies that a queried world produces the same receipts and checkpoints as an unqueried one. Each comparison also rejects a controlled defect (5% scale error, flipped normal, omitted filter, bounding box used as the shape).
