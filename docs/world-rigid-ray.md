# Trusted world-space rigid-body ray

`world.raycast({origin, direction, maxDistance})` finds the nearest
surface of a live authored simulation rigid body in the current state.

```js
import { createWorld } from '@this-rs/3d/world';

const world = await createWorld(document);
try {
  const hit = world.raycast({
    origin: [0, 3, 0],
    direction: [0, -1, 0],
    maxDistance: 6,
  });
  // hit: {id, tick, distance, position, normal}, or undefined.
} finally {
  world.dispose();
}
```

All inputs use world coordinates. Origin and direction components must
be finite and within ±10,000; direction length must be at least 10⁻⁹.
The query normalizes direction internally, so `maxDistance` and
the returned distance both use metres. Max distance is finite and in
[10⁻⁶, 10,000]. Invalid inputs throw. Results use the physics solver's
f32 geometry; do not assume exact arithmetic for grazing rays.

Fixed, dynamic, and kinematic rigid bodies are included, using their
actual collider transforms and compound parts. Actors, their limbs and the
ground are read [when `targets` asks for them](world-query-families.md).
Despawned bodies and render-only geometry are not candidates.
The query searches surfaces, so a ray starting inside a primitive can
intersect its exit surface rather than reporting a synthetic zero-distance
hit. The returned normal is a world-space unit vector facing against the
ray. Exact ties resolve by lexical body ID, then collider part order.
Each result is detached and returned with the committed world tick.

As on sphere overlap/sweep, optional `mode` selects `fixed`, `dynamic` or
`kinematic`, and `excludeBodyIds` can name up to 256 distinct authored
body IDs (including removed bodies). Filtering precedes nearest-hit selection.
Omitting both yields the original candidate set; a sensor remains excluded
regardless of filter. Invalid or duplicate exclusions are rejected.

`collisionGroups` narrows the candidates to what a body on that layer would
meet ([layers](world-volume-queries.md#contract)).

This is a trusted host API, not an actor sensor or a Three.js picking ray. It
looks at the few solids on its way
([cost](world-volume-queries.md#cost)). Reads neither step nor
refresh the world; the same-build initial, replayed and restored states
are exercised without changes to checkpoint bytes or receipts.
