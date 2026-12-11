# A pinned, partially immersed rigid body

This reproducible #14 acceptance uses the public `@this-rs/3d/world` and `@this-rs/3d/prescribed-fluid` APIs. It couples a mechanical spherical joint to a **prescribed** hydrostatic load: body motion changes the sampled immersion, but never changes the fluid.

```sh
cd web
npm ci --ignore-scripts
node examples/pinned-prescribed-fluid.mjs
```

The example emits JSON and exits nonzero when a check fails. The same fixture runs in `npm test`. A package consumer installing from the root tarball can run `node node_modules/@this-rs/3d/web/examples/pinned-prescribed-fluid.mjs`.

## Independent reference at release

The body is a solid sphere of radius 0.25 m and density 500 kg/m³, with its mass centre 1 m below a fixed pivot. A spherical joint pins a point attached to the body, not its orientation. The spherical immersion proxy has the same radius but is attached 0.2 m to the body's local +X side; it supplies fluid geometry, not mass or contact geometry. At release, the centre of the proxy is exactly on the prescribed horizontal water surface, with fluid density 1,000 kg/m³, gravity magnitude 9.81 m/s², and no drag. Coordinates are world XYZ with Y up.

- Archimedes gives `Vwet = (4πR³/3)/2 = 0.0327249235 m³`; buoyancy is `ρgVwet = 321.0314993 N` upward. The force equals the sphere's weight at release; the buoyancy lever gives `+64.2062999 N·m` about world Z. The pin reaction passes through the pivot; it contributes no moment about it.
- About the pivot the independent rigid-sphere inertia is `m(L²+2R²/5)`, by the parallel-axis theorem. The small first tick has reference `ωz = τΔt/I_pivot = 0.0319024390 rad/s`; `vx = Lωz = 0.0319024390 m/s`. Using the body's inertia about its own mass centre instead would overpredict spin by a factor of 41. This reference is local to release, not an analytical solution of the later nonlinear trajectory.
- The tests gate release angular/tangential response to within `0.0001` in the respective SI units, check non-planar spin, and bound transformed-anchor separation at every sampled tick by 0.5 mm. The no-fluid control hangs vertically. An independent force-only control receives buoyancy but no offset torque and also stays vertical; dropping the moment is not interchangeable with applying it.

On the observed Darwin arm64 run: first spin `0.0319024324 rad/s`, first tangential speed `0.0319024362 m/s`, maximum anchor separation 0.00566 mm across 120 ticks, and maximum lateral travel 0.41939 m versus zero in both controls. Exact same-build pose, dynamic kinematics and receipt replay pass from both tick zero and a checkpoint at tick 40. Replays use recorded wrenches without resampling the fluid.

This verifies coupling through the headless load path and supported spherical constraint, not a loaded hinge with axis limits, solver reaction-wrench instrumentation, cross-platform exactness, renderer parity, viscosity/wall effects or two-way hydrodynamics.
