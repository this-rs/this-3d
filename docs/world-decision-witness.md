# Paused host decisions and accepted-command replay

The optional `@this-rs/3d/decisions` scheduler does not own the clock.
A trusted host can stop calling `step()` while a controller considers
an observation, then submit a bounded plan through the decision ticket.
This is different from continuously advancing and revalidating a late
plan. The world still rejects a raw command whose observed tick is
different from its current tick.

Run an executable example using only the public world and decisions APIs:

```sh
npm --prefix web ci --ignore-scripts
node web/examples/decision-world-witness.mjs
```

The example opens one ticket at tick 0 and holds its response promise
while the fake host clock advances 2,000 ms. It does not sleep or step
the simulator; the checkpoint bytes and receipt journal remain unchanged.
The host releases one direction and a configured 120-tick limit, then
steps the scheduler. The zero-gravity, contact-free fixture keeps the focus
on the decision boundary: at 2 m/s and 60 Hz, the actor moves 4 m within
2 cm of the expected displacement, while an observed marker stays in sight.
This is not a grounded-controller, collision, or real-time scheduling benchmark.

The example compares receipts, observations, and checkpoints with a no-delay
control. It also starts a fresh world and replays the **accepted World
commands** verbatim, serializing and restoring a checkpoint at tick 60.
Neither scheduler tickets nor pending/active plans are serialized or
replayed. No historical input is relabeled; a separate raw stale-command
test confirms rejection leaves the world unchanged. This witness has no
model, agent-specific rules, network service, renderer, or wall-clock wait.
