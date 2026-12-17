# Fixed convex Web World witness (#166)

Partial capability for the #165 matrix, not issue closure. An explicit
`{kind:"convexHull",points}` on a fixed, solid, unscaled and non-instanced root
admits 4–32 distinct f32 points in collider-local metres (coordinates within
±100 m). It rejects too-small, duplicate, coplanar and thin ambiguous inputs.
Existing ray, sphere-overlap and sphere-sweep queries read the committed
collider, not the render geometry or enclosing box.

No dynamic, kinematic, sensor, compound, joint or velocity support for this
shape. No change to the legacy shapes, renderer, or World snapshot format.
The source-bound checkpoint fingerprint rotates; earlier opaque checkpoints
are refused. Same-build checkpoint restore requires the original source.

Node with pinned Rapier 0.21.0: the rotated tetrahedron presents a near face
at x=2.5 m, so the ray from x=1 m travels 1.5 m with normal
`(-1,1,1)/sqrt(3)`. An enclosing-box-only ray misses the hull. The 0.1 m
sphere travels 1.3267852068 m, 9.72 µm short of the analytic
`1.5 - 0.1*sqrt(3)` m. Initial overlap returns zero with no unique normal.
The queries leave the checkpoint and journal unchanged. Invalid
scope/geometry does not allocate a World or low-level body.

Reproducible checks from the root:

```sh
npm ci --prefix web --ignore-scripts
node --test web/test/convex-admission.test.mjs web/test/world-fixed-convex.test.mjs
node --test scripts/checkpoint-producer.test.mjs
node scripts/checkpoint-producer.mjs --check
```

This qualifies the headless Web package on Node only with the tested
geometry, not the native reader, Leptos, browser/device parity, general
tangency, contact, or CCD.
