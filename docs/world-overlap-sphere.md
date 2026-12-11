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

- A hit represents one authored body, with its stable ID, mode and the zero-based authored indexes of all intersected parts (index zero for a primitive). Results are in lexical ID order and part indexes use authored order, not nearest-first ranking. Shape intersection is against the transformed collider with Rapier's narrow-phase precision. For a large fixed or kinematic box whose collider uses a triangle shell internally for controller stability, the query tests the solid authored cuboid at the same committed collider transform, including complete containment. There is no bounding-box approximation, physics-solver change, or cross-backend/tangency tolerance promise.
- Output is detached `{tick, hits, truncated}`. `truncated` means at least one additional matching body exists, not merely that the result filled the limit. `maxHits` defaults to 32 and accepts 1–256. Optional `mode` selects fixed, dynamic or kinematic bodies; `excludeBodyIds` is an optional list of at most 256 distinct authored body IDs (including despawned ones). A per-component centre bound of ±10,000 m and a radius from 0.001 to 10,000 m apply before traversal.
- The query reads the current shapes and writes no poses, journal, physics settings or future commands; it never creates a collider or refreshes the broad phase. Traversal is linear in authored colliders and bounded by the existing authored-collider budget (1,024). It excludes actor capsules, implicit floor/terrain, and visual meshes. This is not a continuous sweep, an occlusion test, a collision-layer system or a high-frequency scale benchmark.

A host can choose a dynamic hit as a [soft point handle](world-point-spring.md) candidate, but it still chooses the body-local attachment, checks visibility or permissions if needed, and submits a current-tick wrench. The query returns no target choice, mutation or automatic grasp.

`cd web && node --test test/world-overlap-sphere.test.mjs` exercises real box/capsule/sphere/compound geometry (including rotated boxes whose AABB alone would give a false positive), stable filtering/ordering and truncation, motion/despawn and restored checkpoints, immutable receipt/state, and a sample public handle handoff. No native, browser rendering, or broad-phase scale parity is claimed.
