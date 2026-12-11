# Trusted sphere sweep

Use `world.sweepSphere` to ask where a moving sphere would first touch current authored rigid-body geometry, without moving or adding a body. This is a geometric query for a trusted host, not a time advance, visual picking, or a permission granted to actor ports.

```js
const hit = world.sweepSphere({
  center: [0, 1, 0],
  radius: 0.3,
  direction: [1, 0, 0],
  maxDistance: 4,
  mode: 'fixed',  // optional: fixed, dynamic, or kinematic
  excludeBodyIds: ['ignored-rack'],  // optional authored IDs
});
```

- `maxDistance` is the maximum **centre travel in metres**. Direction is normalized; its magnitude is not speed or distance. Input bounds: each centre/direction component ±10,000, nondegenerate direction length ≥ 10⁻⁹, sphere radius 0.001–10,000 m, maximum travel 10⁻⁶–10,000 m, and at most 256 distinct authored exclusion IDs. Excluded and nonmatching modes are skipped. The normal design use is spatial clearance at ordinary scene scales; Rapier uses f32, so very small clearances at large coordinates and exact tangency/end boundaries are not guaranteed across engines.
- The result is `undefined` for a clear sweep. Otherwise it includes `id`, body `mode`, zero-based authored `part` (0 for a primitive), current `tick`, nonnegative `distance`, and the world-space sphere `center` at impact, not a surface contact point. The unit `normal` on a swept hit faces out of the contacted geometry; an exact equal reported distance within the same hit class is resolved by lexical ID and authored part order, not an epsilon window. A genuine initial overlap takes precedence over a numerical zero-distance cast.
- If the starting sphere intersects a part according to the same test as [sphere overlap](world-overlap-sphere.md), it blocks at zero distance even when the requested motion leaves the solid: `initialOverlap:true`, unchanged centre, and `normal:null`. At a numerical boundary a sweep may also report a zero-distance first contact without starting overlap. The returned distance is strictly bounded by the requested maximum; a hit exactly at the boundary may round either way in the backend. Query `overlapSphere` for all intersecting parts rather than inferring a depenetration direction from the nearest result.
- Bodies are frozen at their committed poses: even for moving platforms this does not predict their future motion. Large fixed or kinematic boxes use their authored **solid volume**, at the same transformed pose as the internal controller mesh. Actor capsules, implicit floor/terrain and renderables are not queried. The scan is linear and bounded by the 1,024 authored-collider budget. No world tick, broad-phase refresh, state, receipt, or checkpoint is mutated.

`cd web && node --test test/world-sweep-sphere.test.mjs` tests a thin obstacle and clear paths, metre/normal values, a large solid and outward starting overlap, stable compound tie breaking and filters, moving/despawned bodies, same-build restore, and no mutation. This is not a continuous simulation guarantee, moving-target trajectory forecast, visual/browser or native parity claim, or a query throughput benchmark.
