# Trusted sphere overlap

`world.overlapSphere(query)` checks a sphere in world-space metres against the **committed authored rigid-body colliders**. It is a trusted host query, not visual picking and not an actor capability.

```js
const nearby = world.overlapSphere({
  center: [2, 1, 0],
  radius: 0.4,
  mode: 'dynamic',
  maxHits: 8,
});
```

- A hit represents one authored body, with its stable ID, mode and the zero-based authored indexes of all intersected parts (index zero for a primitive). Results are in lexical ID order and part indexes use authored order, not nearest-first ranking. Shape intersection is against the authored shape at the pose of its collider, in double precision: two solids within 10⁻⁹ m touch ([precision](world-volume-queries.md#precision)). A large fixed or kinematic box, whose collider is a triangle shell internally for controller stability, is tested as the solid authored cuboid, including complete containment. There is no bounding-box approximation and no physics-solver change.
- Output is detached `{tick, hits, truncated}`. `truncated` means at least one additional matching body exists, not merely that the result filled the limit. `maxHits` defaults to 32 and accepts 1–256. Optional `mode` selects fixed, dynamic or kinematic bodies; `excludeBodyIds` is an optional list of at most 256 distinct authored body IDs (including despawned ones). A per-component centre bound of ±10,000 m and a radius from 0.001 to 10,000 m apply before traversal.
- The query reads the current shapes and writes no poses, journal, physics settings or future commands; it never creates a collider or refreshes the broad phase. It looks at the few solids whose bounds the sphere meets ([cost](world-volume-queries.md#cost)). Actors, their limbs and the ground are read [when they are asked for](world-query-families.md); visual meshes never are. This is not a continuous sweep or an occlusion test. `world.overlap` takes any other volume.

A host can choose a dynamic hit as a [soft point handle](world-point-spring.md) candidate, but it still chooses the body-local attachment, checks visibility or permissions if needed, and submits a current-tick wrench. The query returns no target choice, mutation or automatic grasp.

`cd web && node --test test/world-overlap-sphere.test.mjs` exercises real box/capsule/sphere/compound geometry (including rotated boxes whose AABB alone would give a false positive), stable filtering/ordering and truncation, motion/despawn and restored checkpoints, immutable receipt/state, and a sample public handle handoff. The native runner answers the same ([conformance](native-world-conformance.md#actors-families-and-surfaces)).
