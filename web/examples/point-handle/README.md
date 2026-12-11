# Soft handle inspector

Serve `web/` locally with its dependencies installed and open
`/examples/point-handle/`. Select either movable payload on the canvas,
then use **Lift**, **Release**, and **Replay inputs**.

The host projects the pointer through the camera using canvas CSS coordinates.
`world.raycast` resolves that ray against the committed physics shapes, not
against rendered geometry. The fixed block produces a hit but cannot be
selected; the visible guide has no collider and produces no hit. A selection
changes no physics state. The host chooses the lift target and uses the
body's centre as an anchor, not the ray’s surface hit point.

Lift samples the public `world.pointSpring` once per fixed tick and sends
the resulting wrench back in `world.step`. Release sends no wrench. Replay
restores the initial checkpoint and uses only the accepted commands and
wrenches, checking every receipt, both payload poses, and the final same-build
checkpoint. Reset clears the input recording and selection. The example runs
195 fixed physics ticks in small batches between frames; it is not a wall-clock
benchmark, a drag gesture, or a persistent constraint.
