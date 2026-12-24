# Headless solid-mechanics baseline

This is a numerical regression baseline for [#14](https://github.com/this-rs/this-3d/issues/14), not a new solver or an engineering accuracy certification. The fixtures go through the public package import `@this-rs/3d/world` and use ordinary `this.world/1` documents, `step()`, and `pose()`. No renderer, model, or raw Rapier test configuration is involved.

```sh
cd web
npm ci --ignore-scripts
node examples/solid-mechanics.mjs > solid-mechanics.json
```

The command exits nonzero if any physical check fails. The same fixtures run in `npm test`. The output gives each measurement, reference or bound, and verdict. Timings are wall-clock time for stepping and collecting poses, excluding world construction and WASM initialization; report includes Node/platform/architecture and process RSS and heap used after the run. These figures are diagnostic, not CI gates, per-world memory measurements, peak measurements or sustained scale benchmarks.

## Existing physics contract

- The fixtures use metre/kilogram/second units (density in kg/m³), right-handed XYZ with Y up, and nominal `g = 9.81 m/s²`. World gravity is downward Y or zero. `shape.halfExtents` are half lengths; scene Euler rotations are in degrees or supplied as a quaternion. Collision shapes are explicit and not inferred from the visual geometry.
- One `step()` advances one fixed 1/60 s Rapier step. Rapier supplies contact solving and the current integrator defaults; the document does not expose solver iterations, CCD substep count, material combine rules, or damping. The runtime enables CCD for authored dynamic rigid bodies. The scenarios have no random initialization; the world seed currently matters for configured actor spawn jitter.
- `world` exposes pose and despawn; actor receipts include movement, blocked and grounded status. Trusted hosts can provide [one-tick forces and torques](world-wrenches.md); [`contacts()`](world-contacts.md) tells what the solver did, impulse by impulse, and which pairs sleep, and the [inspector](world-tools.md) how far the ends of a joint have come apart. The fixture below probes a spherical joint; axes, stops and motors have [their page](world-hinge-motor.md), and what the solver does against closed forms [its own](rigid-mechanics.md).
- Restore requires the same world document and a trusted, same-build checkpoint; behavior across engine versions or platforms is not certified. Existing replay tests compare exact sampled outcomes in their environment. The physical checks here are tolerance-based, not bit-identical.
- Compound primitives, custom static terrain, and character controllers are implemented but not qualified by this fixture set. Geometry, speed, scale, support width and test time are fixed here. Do not extrapolate to long-running/high-energy mechanisms, fluids, massive scenes, or coupled solvers.

## Reference cases and an observed run

Example measured through Node 24.4.1 on Darwin/arm64; authoritative values for another runner come from its JSON report. References are calculated from physical inputs or static geometry rather than recorded Rapier output.

| Fixture | Independent reference and pass limit | Observed |
| --- | --- | --- |
| Drop from 5 m onto 1 m pad; radius 0.25 m, same restitution 0.8 on both surfaces | At 0.5 s, `5 - g*(0.5²)/2`, error ≤ 0.06 m. First rebound apex `1.25 + 0.8²*(5-1.25)`, error ≤ 0.16 m. | 0.0102 m and 0.0304 m absolute errors |
| Sphere at 96 m/s vs 0.05 m slab, gravity off | In the no-wall control, one tick moves the sphere fully past the wall location; position error ≤ 0.005 m. With slab, worst sampled penetration ≤ 0.02 m and final centre within 0.04 m of geometric contact. | 1.3e-7 m control error, 0.0129 m penetration, 0.00069 m final error |
| Identical boxes on a 20° ramp, with both surfaces at friction 0 or 0.65 | Frictionless downhill over 1 s = `g*sin(20°)/2`, error ≤ 0.06 m; normal motion ≤ 0.025 m to distinguish sliding contact from free fall. With friction 0.65 > tan(20°), static equilibrium is feasible; downhill drift ≤ 0.025 m. | 0.0070 m downhill error, 0.000065 m normal drift, and 0.00018 m high-friction drift |
| Four 0.5 m cubes with level contacts for 6 s | Height relative to ideal packing and lateral drift each ≤ 0.04 m; motion over the last second ≤ 0.005 m. | 0.00332 m height error, 0.00035 m lateral drift, no measured final-second motion |
| 0.2 m sphere pinned 1.5 m from centre, 5° release, 10 s | Small-angle physical pendulum period `2π sqrt((L²+2r²/5)/(gL))` within 0.05 s; at least three same-direction zero crossings; radial drift ≤ 0.025 m. | 2.46680 s vs 2.46564 s, 4 crossings, 1.1e-6 m radial drift |

The thin-wall control removes the wall, not CCD: it demonstrates that an obstacle changes a trajectory that would otherwise cross the wall within one tick, not that all CCD paths work. Positions are sampled per tick and do not bound intra-tick penetration. The stack readout is not evidence that the sleeping flag is set. The pendulum period includes spherical-body inertia in its analytical reference, but does not independently measure the backend inertia tensor or validate a loaded hinge. Next independent fixtures should exercise mass/inertia, sleeping and wake-up, constraint loads, and more demanding scale/timestep cases.
