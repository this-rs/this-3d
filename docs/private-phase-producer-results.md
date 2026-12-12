# Actual private producer qualification — 2026-12-12

**Private/test-only, partial admission. NOT a basin or physical integrator.**

This document and its companion evidence JSON retain the historical PR130
qualification at `d93301e`. Later oracle-only signed-zero regressions are
reported in [the follow-up](phase-producer-signed-zero-oracle.md); these archived
source hashes and case counts are not a manifest of the updated oracle.

Baseline `755f8048d32da335d9e3fbbc73de59b9c01db8ee`; spec-first commit
`583cdd45d6dc8e69e806587a22322a189867fdde`; implementation
`fa9a1eaee719b6f62bb15b5edb13a4013ca0596f`.
The specification preceded implementation and measurements. Historical prior
Python/certificate results were explicitly labelled regressions, not port proof.
No protected source/Cargo/kernel/harness change. No new runtime dependencies.

## Executed

- Root `cargo test --locked`: **158 passed, 0 failed, 5 pre-existing ignored**.
- Producer unit/integration tests: **5/5 debug + 5/5 release**; existing ledger
  integration tests **6/6 in each profile**. Root fmt and all-target Clippy
  `-D warnings` pass; standalone harness fmt/type checks pass; exact producer and
  certificate modules compile as a **no_std** rlib.
- New corpus: **101 fresh-input cases +20 boundary cases**, each on native debug,
  native optimized and actual compiled Rust WASM under Node: **363 executions**.
  The 101 cases contain55 accepted and46 rejected cases, including5 independently
  proved theta nonimages (22/15 and4 fixed-seed cases). No failures hidden by
  success filtering. All20 boundaries have their required outcome: inclusive and
  immediately adjacent rejection for each of6 budgets and4 resource limits.
- Independent integer/Fraction auditor reconstructs fields, original-phi caps,
  source/storage/demand flows, exact primal balance, residual reduced costs,
  selected q, theta products, closed labelled intervals, literal candidate,
  physical reference, all6 report bounds and drift. **9 real checker mutations**
  reject (q, phi, capacity, conservation, dual, theta, candidate, budget, -0 phi).
- Every output byte agrees across targets except the explicitly target-dependent
  `size_of` payload measurement word. Includes errors, work counts, raw integer
  flow/cost/potential evidence, theta, C and report. Every rejected call preserves
  caller C/report bits; velocities are immutable slices. Faults include corrupt
  index, overflow, primal/residual audit, reconstructed q mismatch and after the
  successful certificate but before final publication.
- Entire previous **900 packets per target (2,700 executions)** preserved and
  rerun, including the10 frozen witnesses and6 exact primal/residual certificates.
  Those are separate from the actual new producer executions, not counted as new
  producer functionality.

## Observed bounds and costs (not real-time guarantees)

| Quantity | Observed maximum | Frozen ceiling |
|---|---:|---:|
| cells / heap entries |512 /512|512 /514|
| augmentations |531|1024 (caller can lower)|
| Dijkstra arc scans |2,718,720|5,242,880|
| heap comparisons/swaps |8,873,902|24,000,000|
| residual/primal audit inspections |5,632|2,631,680|
| theta products |48,384|63 per face|
| payload, native64 |283,202 bytes|294,912 bytes|
| payload, WASM32 |268,866 bytes|294,912 bytes|

The audit counter meters the residual/primal graph pass (10N edges +N source/sink
checks). Fixed construction, six-incidence donor checks, F target/cap checks and
F postcertificate comparisons have their own N/F loop bounds, not hidden growing
storage. Work caps can reject feasible problems. No completeness claim.

Static **local frame** accounting (not dynamic high-water measurement): all
emitted standalone compilation-unit frame reservations sum to65,264 bytes debug
(largest7,328),5,008 bytes optimized native (largest2,560),1,616 bytes WASM linear
stack (largest768). This deliberately overcounts inactive harness frames and is
not a claim about entire process/VM/allocator stacks. Producer/certificate call
paths have no recursion or variable-length local arrays. Regression ceilings
256KiB native local frames and16KiB WASM linear frames were recorded after the
initial assembly inventory; they do not relax any failed gate. Compiler/runtime
changes require remeasurement and review.

Final strengthened-oracle run:101-case wall times10.279s debug,0.456s native
optimized,0.292s Node-WASM;20 boundary cases0.021s/0.010s/0.076s respectively.
Includes process startup/IO and machine load, **not per-step solver timings**.
Earlier full qualification of the same producer measured4.090s/0.494s/0.267s;
this variability is why no timing/faster-than-native claim is made.

## Numerics and limits

- Fresh saturated3/1 cycle,49/1 cycle, fixed-seed nonsaturated fields and all four
  n8 C profiles execute the solver successfully. The n8 velocities are historical
  immutable inputs; theta is discarded and always regenerated. Fresh48-case seed
  `0xC055` is not filtered:44 accept and4 reject genuine nonimages.
- 22*2^-40 ->15*2^-40 rejects the chosen target unchanged, before any certificate
  call.49*2^-36 ->2^-36 succeeds. No quantum/eta/q/budget adaptation or zero fallback.
- Arbitrary mixed C gives exact E=drift=25/2^63. The explicit carry case reaches
  the **closed upper labelled endpoint**, E=drift=2^-54, without relabelling k.
- Subgrid profile explicitly erases **all768 positive fluxes**, charged/reported
  W≈2.7889456e-21. This is resolution loss, NOT relative fidelity or usefulness.
- Moving -0 phase and no-transport -0 copies preserve bits while validating
  all inputs/CFL. Unsupported subnormals/intermediates still reject.

Sole-writer author qualification is **not independent review or remote CI**.
General admission, bigger grids, alternate feasible solutions, physical CFL beyond
this certificate's scope, gravity, pressure coupling, interface geometry/kinematics,
phase momentum and energy remain unproven. Parent alone reviews/merges; physical
basin task/design/review/post-CI states remain open.

## Reproduction and evidence

Use a separate CARGO_TARGET_DIR; run `sh scripts/phase-producer-qualify.sh` and
`sh scripts/phase-ledger-qualify.sh`. CI runs both, uploads new input/output packets,
actual binaries, exact audit summary, stack assembly and toolchain identity.
Rust1.100.0/LLVM23.1.5 aarch64-apple-darwin; Node24.4.1. Full suite used Python3.15.2;
strengthened signed-zero oracle replay used Python3.13.7. No toolchain or threshold
changed to turn a failed numerical test into success. Initial compilation/type/
lint errors were corrected before qualification; sccache stalled on `rustc -vV`,
so explicit permission was obtained to rerun without its wrapper.

`private-phase-producer-evidence.json` records exact source and binary SHA256s,
selected exact defects and summary/hash-manifest digests. Local retained evidence:
`/private/tmp/phase-producer-final/full-checks.log`,
`/private/tmp/phase-producer-verified/producer-summary.json` (all484 packet hashes),
and `/private/var/folders/bq/qkgkz2hs0k37sw8z5k2s9_080000gn/T/phase-qualification.zRHAvl`.
No historical prototype evidence was executed or overwritten.
