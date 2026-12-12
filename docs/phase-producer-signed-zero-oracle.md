# Signed-zero time-step oracle follow-up

This is an oracle-only correction after PR130, based on merge
`da1e276bc349e3de1447cd4811585b44d3644570`. The private producer, certificate,
arithmetic, ceilings and resource limits remain unchanged. The independent
review found a nonblocking false oracle rejection, not a producer failure:
2 cubed, C=0.5, dt=-0, h=1, one interior x speed=0.25 succeeds with phi=q=-0,
but the Fraction-based auditor incorrectly expects phi=+0.

## Regression contract, fixed before the follow-up measurements

Fractions represent numerical values, not the sign of zero. For a moving face,
the signed-zero RN chain has the XOR of the signs of dt and donor C: h is
positive and the speed magnitude is nonnegative. Preserve that provenance
separately from the exact rational magnitude. Stationary faces have canonical
+0 amounts, as specified by the unchanged producer and certificate.

Cross dt in {+0,-0}, uniform C in {+0,-0,0.5}, and one interior x speed in
{+0.25,-0.25,+0,-0}: 24 deterministic cases on 2 cubed, h=1, unchanged default
ceilings and resource caps. Execute each on native debug, optimized native and
actual Rust WASM. Every runtime call must succeed, preserve C bits and return
six zero report values. The auditor must accept every exact output, including
the original negative-zero-dt case and the double-negative dt/C zero sign.

Before changing the oracle, retain the runtime successes and the old oracle's
specific `rebuilt phi bits` failures. After correction, require all crossed
cases to pass. Add two real auditor mutations that flip a reconstructed phi
zero sign: negative dt with occupied donor, and negative dt with negative-zero
donor. Both must fail at the intended bit-provenance check.

Retain every previous generated case, exact rational check, zero-C/sign check,
nonimage proof, mutation, ceiling and boundary condition. No normalization,
epsilon, runtime change or relaxed comparison is allowed. The previous
101 fresh plus 20 boundary cases remain; adding 24 gives 125 fresh plus
20 boundary cases, 435 executions across three targets. Keep the old
900 certificate/witness cases per target separately.

The original producer results and evidence JSON are historical PR130 records;
their source hashes and 121-case counts are not a manifest of this follow-up.
Report follow-up execution separately. This establishes oracle fidelity only,
not a physical basin, general admission, or a new numerical algorithm.

## Observed follow-up results

On Rust 1.100.0 / macOS arm64, Node 24.4.1 and Python 3.15.2 (the separate
red/green probe used Python 3.13.7):

- Crossed controls: all 72 runtime calls succeed before and after the oracle
  change. The old auditor falsely rejects 18 outputs; the corrected auditor
  accepts all 72. Both new zero-sign corruptions reject at `rebuilt phi bits`.
- Full updated qualifier: 125 fresh cases (79 accepted, 46 explicit rejections)
  plus 20 boundary cases on three targets: **435 executions**, with all
  **11 auditor corruption checks** passing. The original 484 input/output
  packet files (121 inputs and their three-target outputs) are byte-identical
  to the parent PR130 qualification; only the additional controls are new.
- All old 900 certificate/witness cases per target still pass. Producer tests
  are 5/5 in debug and release; old ledger tests are 6/6 in both profiles.
  Format and all-target Clippy checks pass. No fresh full-workspace claim is
  made for this oracle-only follow-up.

The RED/GREEN records are retained under
`/private/tmp/phase-producer-zero-dt-regression/`; the fresh complete run is
under `/private/tmp/phase-producer-zero-dt-full/`, with its log at the same
prefix plus `.log`. Local paths are supplemental evidence, not required to
reproduce: run `sh scripts/phase-producer-qualify.sh` and
`sh scripts/phase-ledger-qualify.sh` from this repository.
