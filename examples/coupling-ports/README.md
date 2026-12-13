# Inert tracer: two participants, one commit

```sh
node examples/coupling-ports/run.mjs
node --test examples/coupling-ports/model.test.mjs
```

Requires Node 24, no dependencies or networking. This extends the *idea* of
the [single-state witness](../coupling-witness/README.md) with two independently
represented participant states. One adapter stores mol; the other stores
concentration in mol/m³. Both declare the **exchange** unit mol, volumes in m³,
and integer sample strides. The coordinator requires exact agreement on supported
exchange units and never assumes a conversion between unlike tags.

Every outer window aligns both strides (least common multiple, with an explicit
cap). The example uses strides 2 and 3, hence 6 fine ticks per window. For accuracy
the shared transfer quadrature computes a staged concentration predictor at every
fine tick. Separately, each adapter accumulates and applies the proposed amounts
only at its own stride. This is explicit coupling with a shared tick and predictor,
not asynchronous co-simulation or stale-sample integration.

Each participant prepares a pure proposed state and may refuse without writing.
After validating both candidate clocks and an independent two-sided conservation
ledger, the coordinator replaces one reference containing both states and the
ledger. If the second participant rejects its concentration limit after the
first participant has prepared, neither change is visible. This guarantee does
not extend to participants performing I/O or hidden mutation; no arbitrary
participant callbacks are admitted.

The trusted JSON checkpoint binds both port descriptors and clock settings,
checks both local counts against the outer/fine clock, verifies the ledger and
restores the combined state. Restart is tested for exact JavaScript results in
the same runtime. This is an example, not a package export or compatibility ABI.

The closed-form concentration difference is
`(c_left(0)-c_right(0)) exp(-k (1/V_left+1/V_right) t)`.
The example checks refinement against it, not high precision, and reports
conservation separately. It does not generalize to geometry, stiff reactions,
external solvers or any biological data.
