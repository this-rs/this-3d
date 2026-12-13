# Read-only energy audit for a real Rapier World sphere

Run the public World entry in a headless, package-local consumer:

```sh
npm ci --prefix web --ignore-scripts
node --test web/examples/world-energy/trial.test.mjs
node web/examples/world-energy/run.mjs
```

This isolated example owns its scene: one dynamic sphere, the default floor,
no joints, no actors, no other bodies, and known uniform Y gravity. It reads
`World.rigidBodyKinematics` before and after each accepted World step. It does
not write energy state to the engine or change the physics checkpoint. The
60 Hz reports carry the two consecutive tick tags and use SI units.

The measured subtotal is `½ m |v|² − m g_y y`, with gravitational potential
zero at the floor plane at Y=0. The translating sphere uses World mass;
a separate test compares it with the volume-density formula. For a known
constant host force over one tick, the diagnostic uses the force actually
accepted in the receipt and computes `F · (COM_after − COM_before)`. The
residual is the subtotal change minus that work. It is not zeroed when
nonzero and is not labeled damping, drag or energy loss. The integrator's
discrete positions and velocities and numerical rounding need not satisfy
continuous work-energy balance exactly.

For the known scene and bounded wrenches, floor proximity invalidates the
free-flight audit; contact work is unknown rather than zero. Applied torque
or observed angular velocity also makes the full residual unknown, without
suppressing the measured translational/gravitational subtotal. This tool
never reconstructs rotational kinetic energy, floor interaction work,
constraint work, damping or energy of external systems. The zero-restitution
drop is an independent dissipative negative control: the subtotal decreases
after contact, but the example does not calibrate or account for that loss.

Tests cover an analytic ballistic trajectory and constant horizontal force
with gravity off, force work from observed displacement, floor impact,
rotation/torque refusal, and exact same-build World checkpoint replay. The
numbers are fixture results, not guarantees about World in general, energy
conservation, cross-platform determinism or contact fidelity.
