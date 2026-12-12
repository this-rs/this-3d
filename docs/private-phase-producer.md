# Private partial residual-lattice producer — frozen specification

Baseline: `755f8048d32da335d9e3fbbc73de59b9c01db8ee`. Scope authorized by
PO decision `546b803f-6708-4821-a928-7489bdecfe90`, task
`4b76d712-ef28-4905-b3c2-b2ef658f277c`, plan
`8f759966-ae18-40c9-8e86-2477306d5d8d`. This specification is committed before
implementation/measurements. Test-owned only: no Grid/direct-q/pressure/F1/F2 or
physical integrator API, dependencies, heap allocation or recursion in producer.
Existing src, Cargo files, ledger and harness remain byte-identical. Ledger SHA256
`053cc39dab02292c5339dea0f12aae161cb3b8b1cca3dee9eea1439227476a0c`;
harness `2ac8ab14bf6be1b262e2cbd1edee23cfa96cd448f2c36dd6acd8473a4a683cef`.

## Exact construction and order

Strict individual binary64 RN operations; existing normal-or-zero guards are not
relaxed. Delta=2^-52, M=2^52. Decompose each C=K delta+r exactly, H=M if r=0,
else M-1. Retain CLOSED labelled intervals [k delta,(k+1)delta], including
rounded residue delta. Never recompute the integer label from the candidate.
All outgoing subtractions precede all incoming additions in ascending face ID.
All shapes, ranges, twins, walls and ceilings are validated even without transport.
Physical CFL counts moving zero-phase faces. Exact stored-phi donor sum<=C is
checked before constructing the integer network.

Eta in [0,1] is an explicit fixed search restriction, not a rounded budget/volume
quotient. Write phi=p delta+r_phi and eta=T delta+s exactly. The withheld cap is
min(p,T-[s<r_phi]); a negative allowance rejects. Floor loss is charged in W/Wmax.
Network: source->cell capacity H,cost0; donor->receiver capacity above,cost1;
cell->sink capacity x=K+Bp,cost0. Target sum K saturates sink demands. Deterministic
successive shortest augmenting paths with integer potentials, indexed binary heap
(node ID breaks ties), ascending insertion and fixed adjacency order. Checked
integer operations throughout. Audit every primal capacity/conservation equation
and residual optimality (nonnegative reduced costs) before theta realization.
No alternate quantum, eta, q, budget, retry or zero fallback after any failure.

q=m delta must be representable. For positive q use a monotone binary-bit search
in [0,1], at most 63 products/face including final exact bit comparison.
q=0 uses theta=0. Reject nonimage with the selected target unchanged. Then call
the unchanged certifier exactly once on an OUTER staged C/local report. Compare
its rebuilt phi/q to chosen values bitwise before final C/report copy. Velocities
are immutable. Any failure, including post-certificate faults, preserves caller
C and prior report bits. Scratch and attempt diagnostics may be dirty.

## Resource and fault gates (fixed before measurements)

N<=512,F=3N padded slots,V=N+2<=514, residual arcs<=5120. Dimensions>=2 and
checked products/indices. u32 indices, u64 capacities, checked i64 prices/distances,
i128 objective. Caller augmentation cap<=1024; no hidden enlargement. One indexed
heap entry/node, <=514 entries. At most 5,242,880 graph scans; heap work cap
24,000,000 swaps/comparisons; audit <=2,631,680 edge checks, theta<=63F products.
Caller may lower each cap, including to zero. Reject insufficient slices, wrong
indices, overflow, exhausted caps, infeasibility and nonprogress distinctly.
Actual size_of-based payload including BOTH staging buffers and certifier scratch
must be <=288KiB for N512. Bounded local stack must be documented separately
(using compiled WASM stack frames and conservative native type/call-depth bound).
Fault gates: injected corrupted index, arithmetic overflow, residual/primal
corruption, theta mismatch, after certificate before final commit. Fault controls
are private test surface; they must never publish a successful prefix.

## Qualification fixed before execution

Independent Python integer/Fraction oracle reconstructs fresh input phi, caps,
network primal/residual equations, theta RN images, literal candidate order,
closed labelled intervals, exact defects and six upper bounds. It MUST consume
actual producer output, not supplied theta. Include oracle corruption mutations.
Compile/run same fresh corpus on native debug, optimized native and real Rust
WASM under Node; byte-identical results including errors/work counters required.
No timing equality claim. Report per-target timings, work maxima, payload/stack.
Retain and rerun entire prior 900-packet suite and root cargo tests, fmt and
all-target clippy -D warnings. Add CI qualification for new producer.

Corpus includes fresh saturated and nonsaturated fields; arbitrary C/carries/
nonzero E/drift; frozen n8 velocity fields with nearfull, mixed and subgrid C;
22/15 negative and49 positive cycles; each six-budget report boundary and its
immediate predecessor rejection; shape/twin/highwall/zero-phase CFL/normal range;
under-sized workspace, index/work/augmentation caps and injected late atomicity.
Native unit tests additionally probe checked arithmetic helpers and interval
endpoints. Fixed seeded fresh-field corpus includes failures rather than selecting
only successful fields. Resource caps may reject feasible inputs; no completeness
claim. No gate may be loosened after failure.

### Known historical outcomes, REGRESSIONS not predictions

Prior Python study (manifest c4545fbd81c5634f9264d45f04c087c62fc84ac0bd7f437b0770156a5e79a55f)
and parent audit: 115 graphs/24 compiled CERTIFIER executions, NOT producer tests.
22*2^-40 ->15*2^-40 has no theta image;49*2^-36 ->2^-36 succeeds.
Mixed C showed E=drift=25/2^63. Subgrid C=2^-54 erased all768 positive fluxes;
loss must be charged/reported, never advertised as relative fidelity. Existing
900 certificate/witness cases are historical regressions. General admission,
large-grid speed, gravity balance, interface geometry/kinematics, phase-momentum,
energy and physical basin qualification remain OPEN. Draft PR only; parent reviews
and merges. Task/design/review/post-CI states are not completed by this work.

## Implementation refinements within the frozen contract

The fixed-size slices use exactly F=3N padded face arcs (stationary arcs have
zero capacity); thus exactly10N residual arcs, and a full Dijkstra scans no more
than that per augmentation. Precheck visits only the six geometric incidences
of each cell; it does not omit moving zero-phase faces. Global potential updates
assign the largest finite distance to unreachable nodes, maintaining feasible
reduced costs even across unreachable/reachable boundaries. The postsolve audit
checks every residual edge plus every source/sink capacity and primal balance.
Zero q uses the signed zero of `0*phi` for bitwise reconstruction (theta is +0);
zero amounts are still skipped by the unchanged candidate program.

The producer accepts no supplied theta. The harness is allowed to allocate and
decode trusted test packets; the producer and unchanged certifier also compile
as a standalone no_std library. The 288KiB payload limit is computed from actual
`size_of` on each target, so the one payload-measurement word is excluded from
cross-target byte identity. ALL other output bytes, including errors, work,
network evidence, theta, C and report, must be identical. No external VM stack,
allocator, input storage or harness buffers are misreported as producer payload.

Local stack accounting uses conservative sums of every emitted assembly frame
in the standalone harness compilation unit (including unused-on-producer-path
frames). Producer/certificate paths have no recursion or dynamic stack arrays.
This is a static frame bound, not an observed high-water mark. Native assembly
counts fixed sp/rsp reservations and register saves; WASM counts linear stack
reservations separately from engine-managed value/call stacks. After initial
assembly inspection, regression ceilings are256KiB native /16KiB WASM linear
stack; no prior failure is hidden by these ceilings. Actual sizes and compiler
identity belong in the qualification report, not this mathematical contract.
