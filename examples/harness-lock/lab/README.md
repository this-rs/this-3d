# Inert lock-gate pressure experiment

The fixed half-wet fixture tests bounded hydrostatic loads on a stationary
vertical gate. Run `node --test lab/gate-pressure.test.mjs` from the assembly
root containing `lab/`.

`compareGatePressure({revision, atTick, baseline, candidate, datum})` carries
the bounded input/time labels into an immutable result; it never advances a
clock or changes the engine. A right-to-left head gives a **negative net**
force legitimately; only a negative force magnitude on one side is invalid.
Net force alone is not the acceptance test, since equal errors can cancel.

The midpoint law samples pressure once per panel. The integrated law clips
to the exact wet part of every panel, then integrates its linear pressure.
Independent host oracle: each side force is density × gravity × width ×
depth² / 2. Accept only within the tolerance for left, right and net forces.
The negative-law mutation is a fixed fixture branch, not an eval facility.
There is no water evolution, moving gate, material certification or work
ledger. All dimensions in metres, forces in newtons, density in kg/m³,
gravity in m/s². Unknown fields, accessors and arbitrary law names reject.
