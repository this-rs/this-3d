# Shallow-water outlets feeding passive vessels

Run from the root with Node 24, no npm install or network:

~~~sh
node --test examples/outlet-receivers/model.test.mjs
node examples/outlet-receivers/run.mjs
~~~

This headless #14 / #185 witness connects the real, depth-averaged
finite-volume basin to one constant-area receiver per metered outlet.
The producer is `createShallowWater2D`, not another reservoir
approximation. Each receiver stores depth in metres; it adds packet
volume in m³ divided by its fixed area in m². Its capacity can refuse
a proposed step. The producer's per-face volume increments are the
packets, not volumes recomputed from a second flow law.

At a fixed tick, a fresh solver restored from the committed checkpoint
stages the donor's step. The host then stages receiver depths. It checks
time and each face ledger and measures the basin inventory independently
from finite-volume depths. A single reference publication commits the
field, clock and receivers. If the second receiver rejects capacity, the
first receiver's proposal and the donor field/ledger are also discarded.
No participant uses I/O or hidden commit callbacks. The original state
stays available for a caller to inspect. This example does not model
overflow, reverse flow, a hydraulic head feedback path, absorption or
any general 3D geometry. A capacity rejection is not backpressure.

The reference for the first single CFL substep uses the known initial
head and the critical-depth condition: V = C × width × h_c ×
sqrt(g × h_c) × dt. The two independent face references check losses
against the field and the gains against each receiver's own area.
A closed-face control, late receiver refusal, and trusted same-build
JSON restart exercise the actual solver and transfer boundary.
At 0.16 s the 40-step case transfers 23.841573 L, split between the
two vessels (14.107382 L and 9.734190 L), with a maximum combined
inventory residual of 2.22e-16 m³ in Node 24. This is floating-point
validation on the fixture, not a guarantee of other flows or runtimes.

The checkpoint binds canonical outlet/receiver mapping, initial
solver configuration and the step duration. It validates restored
clock, per-face accounting and total inventory. It is an example-level,
trusted same-producer checkpoint, not a package export or wire ABI.
