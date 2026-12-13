# Explicit rigid cylinder collider

In `this.world/1` or `PhysicsWorld.addRigidBody`, use the physical
shape explicitly:

```js
const shape = {kind: 'cylinder', radius: 0.5, halfHeight: 0.75};
```

Its local axis is Y, its caps are flat at `±halfHeight`, and the full
physical height is `2 * halfHeight` (1.5 m here). Both dimensions are in
metres, inclusive bounds 0.001–100. A cylinder has no hemispherical
ends. `height` is **not** a physical spelling; it can describe a full
height in an independent visual primitive. No visual geometry is
inferred as collision geometry. The authored collider can differ
from the mesh.

A cylinder may be a compound part with the usual local translation
and quaternion, and participates in the existing collider budgets.
The portable native fixture accepts the same physical spelling.
It keeps its existing narrower visual schema; the conformance scene
deliberately uses sphere and box visuals, not visual cylinders.
The underlying analytic Rapier primitive is shared with the existing
backend; there is no triangle-mesh approximation supplied by the
author, no general sweep accuracy claim and no guarantee at arbitrary
tangencies. Same-build checkpoints preserve authored shapes and
committed poses; the prior producer fingerprint is rejected by policy.

`web/examples/native-conformance/cylinder-colliders.json` verifies
axial caps, a non-axis-aligned radial hit, a ray outside the circular
section but inside its enclosing square, cap/side overlap controls,
a locally rotated compound cylinder and current kinematic pose.
The axial fixture agrees at 2.25 m; the radial ray returns about
1.600047 m against the analytic 1.600000 m on both backends.
Its normal differs from analytic by about 0.00462 in Euclidean
unit-vector norm. This radial approximation is evaluated separately
from flat cap accuracy. Web tests also check the analytic physical
mass `density * π * radius² * 2 * halfHeight`, an actual wrench
and same-build replay. No new rendering ownership or native saved
state format is included.
