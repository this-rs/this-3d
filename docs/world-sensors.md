# Fixed sensors in Web World

Opt in with `sensor: true` on a fixed primitive body (box, sphere, capsule)
in `simulation.bodies`. A sensor does not support, block, or push bodies.
It has an ordinary authored node/pose; rendering is the host's decision.
Authoritative solid clearance queries (`raycast`, `overlapSphere`,
`sweepSphere`) and character locomotion do not block on sensors. This
contract is Web only; the native JSON adapter rejects the sensor field.

After an accepted tick the engine samples intersections of the sensor
volume with live authored dynamic and kinematic bodies. Both existing
collision group mask directions must match. Multiple compound parts
overlapping the same sensor count only once; volume for a large kinematic
box means its authored solid, not only the backend's triangle skin.
Character actors, terrain, other fixed bodies, and sensors themselves
are not targets. Sensors cannot be joint endpoints.

Each transition appears as `{sensor, body, kind: 'enter' | 'exit'}` in the
receipt's optional `sensorEvents` and in retained journal receipts. Pairs
are ordered lexically by sensor ID, then body ID. Initial overlap produces
an enter on the first committed tick if still overlapping. Removal of
an already overlapping body produces an exit on the despawn tick.
There is no event for a crossing completed between samples, no guaranteed
f32 boundary/tangency convention, no contact-force callback, and no
game-specific action attached to an event. A matching same-build restore
reconstructs the sampled baseline from saved poses without duplicating
an existing enter; journals still begin at resume as usual.

At most 16 fixed sensors are allowed. The ordinary 256-body and
1,024-collider caps also apply, bounding sampling to 16,384 collider
checks per tick before masks, liveness, and first-hit short-circuiting.
This is a fixed-cost upper bound, not a real-time throughput guarantee.
