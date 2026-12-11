# Prescribed fluid: one spherical immersion proxy

`@this-rs/3d/prescribed-fluid` is an optional, renderer-independent model for a rigid object interacting with a horizontal liquid surface. It samples volume, application point, force and torque from a supplied rigid-body state. It has no WASM or Three.js dependency of its own. The fluid height and uniform velocity are imposed by the caller; the object never modifies the fluid.

```js
import { samplePrescribedFluid } from '@this-rs/3d/prescribed-fluid';

const wrench = samplePrescribedFluid(
  { surfaceY: 0, density: 1000, gravity: 9.81, current: [0.2, 0, 0], linearDrag: 18 },
  {
    sphere: { center: [0.2, 0, 0], radius: 0.3 },
    centerOfMass: [0, 0, 0],
    linearVelocity: [0, 0, 0],
    angularVelocity: [0, 0, 0],
  },
);
```

All positions and velocities are right-handed world XYZ, Y up. Lengths are metres, volume m³, density kg/m³, gravity a nonnegative magnitude in m/s², linear/current velocity m/s, angular velocity rad/s, force N, and torque N·m. The sphere centre is independent of the contact body or mesh and may be offset from the world-space centre of mass. Its radius determines volume; the proxy does **not** assign the body's mass. The return contains `displacedVolume`, `submergedFraction`, `centerOfBuoyancy` (null when dry), `buoyancy`, `drag`, `force`, and `torque` about the supplied mass centre.

## Calculation

- Let `h` be the wet height from the sphere's bottom, clamped to 0–2R. Integrating the horizontal cross section `π(2Ru-u²)` from 0 to `h` yields displaced volume `πh²(R-h/3)`. The centroid's height above the bottom is `h(8R-3h)/(4(3R-h))`. Half immersion gives half the volume and a centroid `3R/8` below the sphere centre.
- Buoyancy is upward, magnitude `ρgV`. Linear drag uses point velocity at the submerged centroid, `vCOM + ω×r`, relative to the imposed current. It opposes that relative motion, scaled by the submerged volume fraction and independent user coefficient `linearDrag` (N·s/m), then capped by `maxDragForce`. This is a reduced model, not an empirical drag curve.
- The torque is `r×(buoyancy+drag)`, where `r` is the world lever arm from the centre of mass to the submerged centroid. Body gravity is not part of the output. Apart from drag at that point, this model has no independent viscous spin resistance.
- Dry returns exact zero. Malformed or out-of-range values are rejected. Numeric bounds: position components and surface ±10,000 m, radius 0.001–100 m, density 0–20,000 kg/m³, gravity 0–100 m/s², linear/current components ±1,000 m/s, angular components ±1,000 rad/s, drag coefficient 0–100,000 N·s/m and cap 0–1,000,000 N. Default current and body velocities are zero; defaults for gravity, drag and its cap are 9.81, 0 and 100,000 respectively. These are input guards, not accuracy guarantees.

## Applying the result, and what is verified

Sample from the current state at the host's fixed physics tick and apply the net force at COM and the returned torque separately (or apply the force at `centerOfBuoyancy` and **do not** add the moment again). When using an accumulator that persists across ticks, replace your prior contribution instead of accumulating it indefinitely. The headless test uses an exclusively owned Rapier body, replaces its force and torque each tick, and advances it with public `advanceFrame`. The higher-level `this.world/1` document has no general wrench input or fluid configuration; this module does not change it or the old `waterAt` character hooks. The caller owns the time series and must preserve/reapply the same inputs for replay.

`cd web && node --test test/prescribed-fluid.test.mjs` checks dry, submerged, analytical partial volume and centroid, off-centre moment, point drag including moving current and magnitude clamp, and one 600-tick headless float. The synthetic body's density is 50 kg/m³ in a fluid of 100 kg/m³, so the independent equilibrium target is 50% volume displaced and COM at the surface. The test gates 3 mm height error, 0.005 m/s residual speed, and 1 N force discrepancy. Values intentionally fit the current authored rigid-body density range of 0.01–100 kg/m³; they are not calibration for a 500 kg/m³ solid in water.

There are no arbitrary box/mesh immersion geometries, multiple-proxy volume union, waves, free-surface Navier–Stokes, two-way coupling, wake, slamming, or matched browser/native claim. The first combined pinned-load scenario and generic high-level force inputs remain later work. Clamp and input bounds do not guarantee stability for extreme drag-to-mass ratios or coarse timesteps.
