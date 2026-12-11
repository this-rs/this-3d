# Trusted host wrench inputs

The headless `@this-rs/3d/world` entry accepts an optional second argument to `step`:

```js
const receipt = world.step(actorIntents, {
  wrenches: [
    { body: 'payload', atTick: world.tick, force: [0, 100, 0], torque: [0, 0, 12] },
  ],
});
```

A wrench is one net force through the body's centre of mass and/or one net torque about that centre. Both are in right-handed world XYZ, Y up. Units are newtons and newton-metres. `atTick` is the current **pre-step** tick; the receipt's `tick` is the completed tick. This is a continuous load over one fixed 1/60 s step, not an instantaneous impulse or a persistent property. Reissue it each step to keep applying it. Optional vectors that are absent become zero; at least one must be supplied.

This is an opt-in host input. Actor capabilities still expose observation and movement intent only; this does not add a path from agents or a world document to host force authority. Never relay arbitrary external commands to the trusted step API. Targets must be existing dynamic authored bodies. Actors, fixed/kinematic bodies, and despawned or unknown bodies are rejected. Only one wrench per body may be submitted per tick; compose your own sources into a single force and torque ahead of time. Force and torque are separately bounded by an absolute vector magnitude of 1,000,000 in their respective units. This is an input budget, not a numerically safe load for every mass or a stability guarantee.

The complete actor-and-wrench batch is validated before movement, path or force mutation. Accepted wrench receipts are canonicalized in body ID order and retain the actual supplied values (with absent vectors filled with zero). Ticks with no wrenches keep the old receipt shape. Direct receipt and bounded journal contents are detached. Replay a recorded tick with `world.step(receipt.commands, { wrenches: receipt.wrenches })`. The inputs are not queued or stored as future loads in a checkpoint; replay subsequent receipts against the matching trusted same-build checkpoint. The tests compare exact continuation of accepted recorded inputs and simulated poses on the tested build, not cross-platform bitwise reproducibility.

With the separate `@this-rs/3d/prescribed-fluid` sampler, a trusted host can apply the returned force and torque as a single wrench. The tests show a 500 kg/m³ sphere remaining half immersed in a prescribed 1,000 kg/m³ medium while a matched no-wrench control falls. That witness uses analytic hydrostatic equilibrium, not explicit drag feedback. Hosts can read [dynamic body kinematics](world-body-kinematics.md), including the world mass centre and velocities; they must still transform any authored offset proxies. The World API does not expose contact or force telemetry or raw backend handles. This is not a two-way fluid solver, a drag stability fix, or a full pinned-load validation.
