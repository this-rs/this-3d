# Bounded grid navigation with the real World

Run from `web/`: `node --test test/nav-grid-consumer.test.mjs`.

The host builds a unit-spaced, single-height grid (at most 16 × 16 nodes).
It checks the endpoints with overlap and every candidate move with the
existing sphere sweep. Breadth-first search gives the shortest path on this
discrete graph, not the continuous shortest path. Budget exhaustion,
blocked endpoints and exhaustive failure are separate results. Routes are
tagged with the observed tick: the host must discard or revalidate after
the world advances; the search is read-only and has no simulation clock.

The second lane is behind a moving blocker. A point ray can pass straight
through the first lane; a 0.34 m sphere cannot. Reopening the second lane
admits a six-step detour. The tests compare the sweeps and shortest-path
length with an independent rectangle-distance and exhaustive-path oracle
and ask a replayed World to reproduce the result.

This is a consumer recipe, not exported navigation, a navmesh or proof of
walkability. The host chooses grid height and valid area. Scene terrain
and actors are not covered by this World sweep API, and a sphere is not a
character capsule. No slope, ground support, jumping, climbing, steering
or moving-obstacle prediction is assumed.
