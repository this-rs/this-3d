# Qualifying agent-driven part design

This is an inventory and test plan, not an assertion of CAD parity or a token
win. Engine baseline: `eb70d1c6275732e08e3ef9c8fdb48b7362200a6a`.
The engine accepts geometry and typed commands; the host owns object storage,
project authorization, the model's context and which edits to commit.

## Capability inventory

| Area | Evidence on this-3d baseline | Next independently testable change |
| --- | --- | --- |
| Shape construction and editing | [Modeleur](mesh-authoring.md): stack, primitives, boolean cuts, subdivision, sculpt and creases. The [plate witness](../scripts/check-mechanical-authoring.mjs) verifies two bores, rejection and correction through native CLI and WASM. | Compare flange, hollow enclosure, swept duct, repeated holes and an imported shell. Check dimensions, component count, edge winding and inside/outside probes; unsupported operations must say so. |
| Selection and placement | Operations are discoverable by family or name. Stack selections are not a general semantic feature graph. | Stable geometric selectors and part-local datums; select the same physical edge after an unrelated edit or refuse an ambiguous match. Compare placement in part and world coordinates. |
| Part inspection | `measure` observes bounds, surface, components, boundary and signed volume when defined. It does not certify valid solids, thickness or fabrication. | Plane sections with holes and disconnected loops; independent polygon area, open/coplanar refusal and tapered/void controls. Measure thickness as a separate task, with explicit domain and error bounds. |
| Fits and assemblies | `measure_parallel_pin` measures ideal static cylinders, not arbitrary geometry. [World clearance witness](world-clearance-witness.md) compares a ray with a swept sphere; it does not certify mating surfaces. | Minimum mesh-to-mesh distance with witnessed points, distinguish touch / separation / overlap / unknown. Include nested closed shapes, open surfaces, repeated instance transforms and numerical tolerances. |
| Mechanisms | The runtime provides fixed-step physics and contacts. It is not a continuous clearance oracle for arbitrary mechanisms. | Hinge with adjustable stop: analytical first contact interval, moved-stop/no-contact controls, independent replay and explicit distinction between observation at a tick and a guarantee between ticks. |
| Technical views and traces | Render previews are not dimensioned drawings; a screenshot is not a geometry measurement. | Bind orthographic views, section annotations and contact receipts to immutable asset/scene revision and time. Distinguish no contact from not measured; never show an older trace as the current measurement. |
| Exchange and fabrication | GLB is a mesh/material interchange path; do not treat it as analytic CAD or assert a watertight output from a successful export alone. | Separate exact/approximated feature export; external readers verify units, tolerances, material assignments and topology. Qualify STL/3MF/STEP individually; no fidelity claim from file extension. |
| Agent discovery, edits and recovery | The CLI/WASM catalogue can return an exact operation instead of every schema. The kernel does not prove that either host sends only compact evidence, or that a live model recovers. | Route compact tool help, dry-run, independent acceptance and revision-pinned references through installed hosts. Inject malformed calls and stale revisions; require zero unintended changes and recovery without re-sending a mesh to the model. |

The external baseline is the [published capabilities and format matrix][baseline].
It covers semantic selectors, sections, thickness, clearance, technical views
and STEP/3MF, among other features. Mark unsupported and untested separately:
an advertised feature is not a passing matched test. Do not copy source code
or make it a build dependency.

## Paired evaluations

1. **Freeze evidence first.** Pin the two engine revisions, all published tools
   and their wrappers, artifact format/units, exact model and provider, sampling
   settings, retry and time limits, and independent oracle revision. Use the same
   brief for both. Exclude evaluation hints and do not let an agent grade its own output.
2. **Use two views of the comparison.** On shared static tasks evaluate both
   systems against the same oracle. Score extra engine tasks (contact, motion,
   replay) separately: unsupported is a coverage gap, not a cheap successful
   run. Add a separate installed-host reversal (resize one bore, keep the others)
   and a failure path (stale part revision), not only fresh generation.
3. **Account for the whole turn.** Count provider-reported input and output,
   including tool definitions and results, retries and errors, with cache
   reads explicitly included in input rather than added twice. Publish cache
   and billed figures separately where available. Unknown provider usage stays
   unknown. Count verified payload tokens using a pinned tokenizer only as a
   diagnostic, never as provider usage. Bytes and elapsed time are separate metrics.
4. **Report coverage before cost.** Report all runs, successes and failures
   on each arm, and total tokens spent even on failures. Compare tokens on
   paired successes without presenting that conditional number as the overall
   cost. Require non-regression in correctness before declaring a token win.
   Retain traces and oracle outputs for inspection; do not publish private
   conversation data.

A scope is ready for an implementation PR when it has a positive case, a
counterexample that fails the old or deliberately incorrect implementation,
and an independent expected value. The comparison program is complete only
when installed-host and live-model runs are available; an engine fixture alone
cannot qualify them.

[baseline]: https://github.com/wrong-nebula/sculta/tree/bdf85539a2b458ba50e2acd92ec8a15d3bbc048b
