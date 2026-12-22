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

- `maxDistance` is the maximum **centre travel in metres**. Direction is normalized; its magnitude is not speed or distance. Input bounds: each centre/direction component ±10,000, nondegenerate direction length ≥ 10⁻⁹, sphere radius 0.001–10,000 m, maximum travel 10⁻⁶–10,000 m, and at most 256 distinct authored exclusion IDs. Excluded and nonmatching modes are skipped. The normal design use is spatial clearance at ordinary scene scales: the travel is computed in double precision ([precision](world-volume-queries.md#precision)), on poses that the physics keeps in single precision, so very small clearances at large coordinates are not guaranteed.
- The result is `undefined` for a clear sweep. Otherwise it includes `id`, body `mode`, zero-based authored `part` (0 for a primitive), current `tick`, nonnegative `distance`, and the world-space sphere `center` at impact, not a surface contact point. The unit `normal` on a swept hit faces out of the contacted geometry. Of targets met within a micrometre of travel of one another, the first by ID and authored part answers. A genuine initial overlap takes precedence over all of them.
- If the starting sphere intersects a part according to the same test as [sphere overlap](world-overlap-sphere.md), it blocks at zero distance even when the requested motion leaves the solid: `initialOverlap:true`, unchanged centre, and `normal:null`. A gap of half a micrometre is told as such, not as an overlap. The returned distance is strictly bounded by the requested maximum. Query `overlapSphere` for all intersecting parts rather than inferring a depenetration direction from the nearest result.
- Bodies are frozen at their committed poses: even for moving platforms this does not predict their future motion. Large fixed or kinematic boxes use their authored **solid volume**, at the same transformed pose as the internal controller mesh. Actors, their limbs and the ground are read [when they are asked for](world-query-families.md); renderables never are. A sweep looks at the few solids on its way ([cost](world-volume-queries.md#cost)); `world.sweep` takes any other volume, turning if asked, and `world.sweepAll` tells everything on the way. No world tick, broad-phase refresh, state, receipt, or checkpoint is mutated.

`cd web && node --test test/world-sweep-sphere.test.mjs` tests a thin obstacle and clear paths, metre/normal values, a large solid and outward starting overlap, stable compound tie breaking and filters, moving/despawned bodies, same-build restore, and no mutation. This is not a continuous simulation guarantee or a moving-target trajectory forecast.
