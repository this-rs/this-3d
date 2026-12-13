# Headless two-reservoir coupling witness

Run from the root with Node 22+ (no npm install or network):

```sh
node examples/coupling-witness/run.mjs
node --test examples/coupling-witness/model.test.mjs
```

This example exercises a narrow coupling protocol useful to a future scientific
host: unequal-volume reservoirs expose concentrations, one shared transfer is
computed from the difference, and both reservoirs and the clocks publish only
after the complete outer update is accepted. It uses no biological inputs,
geometry, field solver or external simulation partner. The existing vivarium
couples its own reaction/diffusion and World through game-specific staging;
this example independently tests exchange, multi-rate sampling and rollback
with a closed-form oracle. Neither is a general co-simulation API.

The left clock samples after every fine step and the right clock at each outer
boundary. Both amounts are evolved in the staged fine quadrature and committed
together at the outer boundary; no stale concentration or asynchronous right
reservoir integration is implied. Quantities are explicit: m³, seconds, mol,
mol/m³; conductance is m³/s. Forward Euler fine steps use the same signed
amount on the opposite ports and reject a step size that could cross equilibrium.
The ledger records signed transferred moles and measured rounding residual.
A per-outer-step, host-provided throughput limit counts absolute transfer, not
net cancellation. A late limit failure neither publishes amounts nor advances
time, sampling counters or ledger. The example uses a same-configuration,
trusted JSON checkpoint only, not a network or hostile-input format.

The oracle uses the analytic decay of concentration difference at rate
`k(1/Vleft + 1/Vright)` and the volume-weighted equilibrium. Tests require lower
error under refinement, opposite-direction behavior, no transport at equal
concentrations, exact same-build replay, rejection after staged transfers and
a stale outer-tick rejection. Floating-point conservation is measured against
small bounded tolerances, not exact real arithmetic or cross-platform replay.
