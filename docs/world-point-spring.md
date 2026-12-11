# A bounded soft point handle for World

A trusted host can guide a body without changing its transform or adding a persistent joint. Keep the handle specification outside the world; sample one force per tick, submit it as an ordinary [host wrench](world-wrenches.md), and release simply by no longer submitting the wrench.

```js
const handle = {
  body: 'payload',
  localAnchor: [0.2, 0, 0],
  target: [1, 3, 0],
  stiffness: 300,
  damping: 90,
  maxForce: 100,
  maxTorque: 50,
};
const wrench = world.pointSpring(handle);  // read only; ready for this tick
const receipt = world.step([], { wrenches: [wrench] });
// Release: stop producing the wrench, e.g. world.step([]).
```

The body must be a live authored dynamic body. `localAnchor` is measured in metres relative to the authored body origin, then rotated into world space. It is not relative to the centre of mass: the physical lever is calculated from the body's actual world COM. `target` is a world point in metres; `targetVelocity` optionally supplies its world velocity in m/s (zero by default). Stiffness is N/m, damping N·s/m, caps are N and N·m. Bounds are ±100 m per local component, ±10,000 m target, ±1,000 m/s target velocity, nonnegative stiffness/damping up to 100,000, and required nonnegative force/torque caps ≤ 1,000,000.

Sampling never advances the world, captures an entity or allocates a constraint. Invalid samples throw before mutation. The returned force, torque and tick are detached values. Compose multiple influences on the same body into a single wrench subject to the World's limits. Once a step accepts it, the wrench goes in the normal receipt; replay those inputs without re-sampling a controller. Restoring a checkpoint does not restore an external handle specification or a future applied force.

## Fixed-step model and scope

With `u` the line from material point to target, `d` their distance, and `r` the current COM lever, the one-direction compliance is `K=1/m+(r×u)ᵀ I_world⁻¹ (r×u)`. The signed relative radial velocity is `v=u·(targetVelocity−pointVelocity)`. With `h=1/60 s`, stiffness `k` and damping `c`, approximate the target velocity and direction as constant across the tick. Substitute `v_next=v−h K F` and `d_next=d+h v_next` into `F=k d_next+c v_next`:

```text
F = (k d + (c+k h) v) / (1 + (c+k h) h K)
```

The effective inertia term matters for an offset attachment. The resulting world force is `F u` and torque is `r×(F u)`. A shared scale applies both caps without applying a physically inconsistent moment. If the points are coincident to 10⁻¹⁰ m, use the slip direction and zero extension; when both are zero, return a zero wrench. This is a soft, directional interaction, not a bilateral hard position constraint or a full tangential damper. It can push as well as pull. Energy can be added by a moving target or loaded spring. Contacts, changing geometry during the step, multiple controls and poor settings can change response; caps are guards, not universal stability guarantees. It does not acquire targets, prevent reaching through walls, inherit target reactions, or implement gameplay permissions. Both collision and ongoing motion are decided by the normal World solver.

Run `cd web && node --test test/world-point-spring.test.mjs`: independent mass/inertia response (including a transformed offset), force and moment caps, a specific thick-wall setup without teleporting past it, coasting after release, and exact same-build replay across checkpoint. A gravity fixture also compares a 60 N cap to the same grounded sphere’s independently computed 64.21 N weight: the weak handle cannot lift it, a 150 N cap lifts and settles at the discrete support point, its receipt carries the weight, and the body falls at the expected acceleration after release. Since the sample does not predict external gravity, in this centred static case the equilibrium extension is `mg(1+(c+k h)h/m)/k`, not the continuous Hooke-law value `mg/k`. It does not certify high-speed tunneling, general constrained manipulation, native actor parity, or a browser control.

The [soft handle inspector](../web/examples/point-handle/README.md) shows the same public commands in a browser and replays accepted inputs without consulting the visual view.
