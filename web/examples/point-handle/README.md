# Soft handle inspector

Serve `web/` locally with its dependencies installed and open
`/examples/point-handle/`. Use **Lift**, **Release**, and **Replay inputs**.
The host supplies a fixed target and reads reports from the same headless
World that would run without the canvas. The renderer copies the current pose;
it does not apply the force, update the clock, or determine contacts.

Lift samples the public `world.pointSpring` once per fixed tick and sends
the resulting wrench back in `world.step`. Release sends no wrench. Replay
restores the initial checkpoint, uses only the accepted commands and wrenches,
and checks every receipt and pose, then the final same-build checkpoint.
Reset removes the recorded inputs. The example runs 195 fixed physics ticks
in small batches between frames; it is not a wall-clock benchmark, general
grab-target selection, or a persistent constraint.
