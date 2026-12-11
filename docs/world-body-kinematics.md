# Dynamic body kinematics for trusted hosts

`world.rigidBodyKinematics(id)` reads the current state from the headless `@this-rs/3d/world` API. It returns an ordinary detached object with the sampled `tick`, or `undefined` for unknown, despawned, fixed, kinematic or actor IDs. Reading does not advance physics, change a receipt, or expose a backend handle. It is not part of the actor observation capability and does not change the world document or checkpoint format.

| Field | Physical meaning |
| --- | --- |
| `mass` | Kilograms, as used by the rigid-body backend |
| `centerOfMass` | World-space XYZ metres; not necessarily the origin returned by `world.pose(id)` |
| `linearVelocity` | Velocity of that mass centre in world-space m/s |
| `angularVelocity` | Right-handed angular velocity in world-space rad/s |
| `worldInverseInertia` | Symmetric row-major 3×3 effective inverse angular inertia in 1/(kg·m²), about the mass centre |

The tensor includes the body orientation and backend rotation locking. It is the inverse inertia for a body, not the constrained effective mass of joints/contacts or a promise that a load will produce that standalone response. For example, an isolated body's instantaneous angular-velocity change from an angular impulse is `worldInverseInertia * angularImpulse`; finite-step dynamics and contacts can differ. The tensor is a moment-of-inertia property, not a velocity Jacobian or solver diagnostic.

A host can use this state to evaluate point velocity at an explicit immersion proxy, then submit the resulting [one-tick wrench](world-wrenches.md). The host supplies the sphere centre in world coordinates, using the authored local proxy transformed by `world.pose(id)`; use this new mass centre for the torque lever arm even when it differs from the authored origin. Providing the readout does not stabilize explicit drag by itself, introduce new solver behavior, or authorize arbitrary actor commands.

The test checks a rotated offset body against independently computed box mass, mass centre and inertia, exercises nonzero off-diagonal inertia with a small one-tick torque, confirms query detachment, and compares exact checkpoint continuation in the same build. It does not claim bitwise cross-platform reproducibility, tied multi-body constraint response, or browser performance.
