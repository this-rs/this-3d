# Hinge stops, a bounded velocity motor and joint diagnostics

A revolute joint of `@this-rs/3d/world` can carry stops and a velocity
motor, and any revolute joint can be read:

```js
joints: [{
  kind: 'revolute', a: 'frame', b: 'rotor',
  anchorA: [0, 0, 0], anchorB: [-1, 0, 0], axisA: [0, 0, 1], axisB: [0, 0, 1],
  options: {limits: [-0.6, 0.4], motor: {velocity: 2, damping: 5, maxForce: 10}},
}]

world.jointState(0);
// {joint, tick, angle, angularVelocity, limits, motor: {targetVelocity, torque}}
```

## Contract

- **Angle.** Rotation of `b` relative to `a` about `axisA`, right-handed,
  measured from the authored assembly, in (−π, π] rad. It is derived from the
  committed poses, so it needs no saved state and survives a restore.
- **Stops.** `limits: [min, max]` in radians with `min ≤ 0 ≤ max`, within ±π
  and at least 1 mrad apart. They are solver constraints of the backend, not
  geometric clamps.
- **Motor.** `velocity` (±100 rad/s), `damping` (10⁻⁶–10⁶ N·m·s/rad) and a
  mandatory `maxForce` cap (N·m, up to 10⁶). Each tick the world applies an
  equal and opposite couple about the hinge axis to the two bodies:

  `torque = clamp(damping × (velocity − ω − drift) / (1 + damping × dt × (1/I_a + 1/I_b)), ±maxForce)`

  where `ω` is the relative speed, `I` the inertia of each dynamic endpoint
  about the hinge line and `drift` the speed gravity alone would add this
  tick. The torque is proportional to the speed error expected at the end of
  the tick, so every gain is stable and a brake holds a weight.
- **Receipt.** A tick with motors has `receipt.motors: [{joint, torque, work}]`,
  with `work = torque × relative angle travelled` in joules. Motor torque is a
  function of the committed state, so replaying `commands` and `wrenches`
  reproduces it; nothing extra is stored in a checkpoint.
- **Diagnostic.** `jointState(index)` reads; it never changes a pose, a
  receipt or a checkpoint.

## Why the backend's own motor is not used

Measured on the pinned `@dimforge/rapier3d-compat` 0.21.0, one fixed pivot and
a 0.98 kg bob at 1 m:

- its force-based velocity motor closes 4.9% of the speed error per tick
  whatever the damping, from 200 to 10⁶ (2.2% with one solver iteration,
  12.9% with sixteen);
- as a brake with a 20 N·m cap it lets a 9.6 N·m load fall at about 1 rad/s.

That is not a usable actuator, and its law is not the one its parameters
state. The cause inside the solver was not investigated. The native Rust
runner configures the backend's motor directly and was **not** re-measured
here.

## Measured

`cd web && node --test test/world-hinge-motor.test.mjs` (7 tests):

| Check | Reference | Result |
| --- | --- | --- |
| Pendulum released on a −0.6 rad stop | the stop | rest within 2·10⁻⁴ rad, overshoot under 10⁻³ |
| Free rotor, first tick | implicit law | 10⁻⁶ rad/s, torque to 10⁻⁹ |
| Free rotor, 240 ticks | implicit law | within 6·10⁻³ rad/s; settles 0.2% below target |
| Capped motor, 60 ticks | `cap × t / I` | within 2·10⁻⁴ rad/s |
| Two free coaxial bodies | reduced inertia | relative speed on the law, angular momentum zero to 10⁻⁴ |
| Brake under gravity, damping 50 and 10⁵ | creep `load / damping` | within 0.6%; torque equals the gravity moment to 0.2% |
| Cap below the load | `(load − cap) / I` | within 10⁻³ rad/s after 0.1 s |
| Push 2 N·m for 0.5 s, then brake at 0.5 N·m | stop after `ω I / cap` | within 1.5 ticks |
| Work budget of that run | host work + brake work = 0 | 0.391 J in, 0.388 J out, residual 0.0035 J |

Ten injected defects (reversed couple, motor off, cap ignored, reaction not
applied to the other body, gravity moment dropped, parallel-axis term
dropped, torque left on the body after the step, stops not sent or mirrored,
work without the torque) each make the test fail. A world whose joint state
is read three times per tick produces the same receipts and checkpoints as
one never read; a restore at tick 70 and a cold replay reproduce all 150
receipts.

## Unknown terms and limits

- The hinge constraint costs about 0.2% of speed at 2 rad/s and the work
  balance closes to about 1%. This is reported as a residual of the 60 Hz
  solver; it is not attributed to dissipation.
- A stop yields about 10⁻⁴ rad under a 5 N·m push, and the backend then
  reports a small non-zero speed for a joint that is not moving.
- The motor foresees gravity only. A host wrench or a contact is met one
  tick late.
- Joint reaction forces are not exposed by the backend and are not reported.
- The inertia used by the law assumes each endpoint turns about the hinge
  line; for two free bodies whose centres are off the axis it is an
  approximation.
- Hinges only: no position motor, no slider motor, no chains qualified, no
  refinement study (the world steps at 60 Hz only), no native parity, no cost
  measurement.
