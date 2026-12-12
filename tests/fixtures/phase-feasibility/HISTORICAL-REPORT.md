# Next bounded step: saturated feasible-witness regression, not another runtime limiter

PO task4b76d712-ef28-4905-b3c2-b2ef658f277c; design step e126a301-006b-48b9-b81b-1cade5e557d5; plan8f759966-ae18-40c9-8e86-2477306d5d8d.

## New result — EXECUTED
The three actual **n8 saturated CG fields are feasible within the frozen six budgets**, and explicit prescribed-theta packets now demonstrate this on the UNCHANGED e96ad27 private kernel. Uniform-rho stagnation is therefore not necessary phase-budget infeasibility for these three fixtures. This does not resolve n16/n32 or moving interfaces.

Read source docs and full RFCv2, verified its supplied SHA256 and checkout HEAD. Reused the existing pressure fixture bits; no pressure solve, compilation, PR127 requalification/review, repo edit, push or merge. Common Obrain reading failed at the sandboxed lock; supplied relay `pr127-signed-certificate-e96ad27` used. No shared-memory writes, other contacts or subagents.

`premeasure.md` froze inputs, hypotheses, two representations within option B, resource cap and all ceilings BEFORE measurements: W<=1e-8m3, Wmax<=1e-8h^3m3, P/E<=64eps m3, D<=1e-8+64eps, L<=2e-8+64eps. These are numerical experimental ceilings, not physically validated tolerances. No gate changed.

| CG tolerance | Minimum ideal W (m3) | Realizable lattice W (m3) | Lattice Wmax (m3) |
|---|---:|---:|---:|
| 1e-8 | 3.297728462727017e-13 | 3.299402461910044e-13 | 7.503978858596812e-15 |
| 1e-12 | 1.251427162768154e-15 | 1.424568085331519e-15 | 2.333203207537704e-17 |
| 1e-14 | 5.483931027805616e-18 | 2.277780296263579e-16 | 2.567389950352286e-18 |

All three lattice packets: exact ledger and literal candidates bounded, **E=0 and exact inventory drift=0**, every positive phase face remains positive, no global/per-face zero fallback. Withheld fractions of total transported phase are respectively6.735e-9,2.908e-11,4.650e-12. W and Wmax include all quantization loss; L is not substituted for them. The 1e-14 lattice solution costs ~41.5x its ideal optimum: absolute smallness is not optimality across representations.

## Proof and representation boundary — DERIVED + EXECUTED
Solve an exact integer-scaled min-cost withheld-flow network, with final cell inventories represented as bounded reservoir arcs. This is equivalent to q<=phi, exact R(q) in[0,1] and per-face withholding cap. Independent `verify.py` reconstructs low-copy MAC topology and checks feasible flows plus nonnegative reduced costs on every residual arc: a primal/dual certificate of minimum W, not trust in a numerical LP tolerance. The residual-price criterion was read in [Karger's MIT notes](https://courses.csail.mit.edu/6.854/21/Notes/n10-mincostflow.html); it certifies optimization, not fluid physics.

The ideal optima are **not kernel packets**: respectively141/158/147 face amounts are not binary64-representable. Rounding those q values independently causes57/73/70 exact cell-bound violations. This provides a concrete new counterexample to “solve ideal flow, then just round”.

The separately predeclared lattice eps=2^-52 yields representable q. With initial C in{0,1}, outgoing-then-incoming partial inventories remain eps multiples in[0,1]; each RN addition/subtraction is exact. This explains E=0 without clipping or margins. It does not cover arbitrary C.

Representability still does not imply theta-product realizability. A monotone binary64 search found theta in[0,1] for every selected q; independent rational multiplication verifies **RN(theta*phi)=q exactly**. These theta arrays—not direct-q inputs—were supplied to the existing kernel.

EXECUTED:10 own packets on native debug, native release and actual Node/WASM; all30 outputs bit-identical across targets. Three new saturated witnesses accepted; their theta1 counterparts rejected with `Ledger(7)` and bitwise C/report rollback. Three nonsaturated controls and the real S0-B control accepted. Six report uppers independently cover exact quantities and meet frozen ceilings. This is execution of supplied binaries, not independent compilation or a repeat of parent890-packet qualification.

Small controls ran first: receiver5/4 versus manual feasible1; full3-cycle W=3/8 with L=0; four-edge bottleneck minimum circulation1/8, W=3/8 and an infeasibility cut under zero withholding. No silent theta0 fallback.

## Comparison with A — DERIVED only
A coherent flat-equilibrium split could exploit P(v+Gpsi_H)=Pv, preserving genuine non-gradient perturbations rather than snapping projected residuals. But subtracting hydrostatics from an already rounded predictor cannot recover perturbations lost during addition: delta=2^-60 is below half-ULP of -RN(9.81*.01). Separate predictor representation would need its own contract. F3a's gas-centre Dirichlet distance h also differs from the aligned free-surface h/2 closure. No A solver or gravity experiment was run. B gives the immediately testable bounded next step without changing either pressure geometry or predictor API.

## ONE recommended PR scope — PROPOSED, not authorized implementation
**A private saturated-feasibility witness suite**: freeze these three actual n8 velocity/fraction/theta packets, their hashes and exact proof witnesses; add replay tests against the existing private certifier and a small independent witness checker. No production network solver, iterative producer, public/direct-q API, pressure change or F1 relaxation. Suggested paths: `tests/fixtures/phase-feasibility/`, `tests/fluid3d_phase_ledger.rs`, a focused diagnostic checker and `docs/private-phase-ledger.md`.

Predeclared tests: exact fixture provenance; graph/primal/dual checks; negative rounded-ideal witnesses; all three positive theta-product equalities and exact E/drift0; unchanged theta1 rejection/rollback; six unchanged ceilings including W/Wmax; packet hash stability; native debug/release/executed WASM equality. Small receiver/cycle/bottleneck controls remain. Future fresh CG runs must be reported separately, not silently replace frozen fields to retain green tests.

What remains: general C and representation completeness; larger-grid feasibility; physical phase/momentum and pressure-work consistency; velocity extension; interface reconstruction, geometry/update timing and free-boundary kinematics; coupled atomicity; real-gravity duration/refinement and moving-interface references. Unchanged velocities alone prove none of these. No task/step acceptance or completion, and no acceptance of RFCv2 beyond the existing private-port decision.

## Artifacts
Scratch `/private/tmp/phase-next-d5924de9/`: `premeasure.md`, `inputs.sha256`, `probe.py`, `verify.py`, `proof.md`, `small.json`, six exact/lattice witness JSON files, `summary.json`, `verified.json`, `packets/`, `metadata/`, `native/`, `native-debug/`, `wasm/`. Reproduce the witness and audit via Python3.13; compiled binaries reused only. `MANIFEST.sha256` records artifact hashes; final handoff supplies its hash.
