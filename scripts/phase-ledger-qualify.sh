#!/bin/sh
# Run from repository root. No wasm-bindgen, npm package or Cargo dependency.
set -eu
out=$(mktemp -d "${TMPDIR:-/tmp}/phase-qualification.XXXXXX")
echo "Qualification artifacts: $out"
mkdir -p "$out/fixtures"
cargo test --locked --test fluid3d_phase_ledger
PHASE_LEDGER_FIXTURES="$out/fixtures" cargo test --locked --release --test fluid3d_phase_ledger -- --nocapture
rustc --edition 2024 -Dwarnings tests/support/phase_harness.rs -o "$out/native-debug"
rustc --edition 2024 -Dwarnings -O tests/support/phase_harness.rs -o "$out/native"
rustc --edition 2024 -Dwarnings -O --crate-type cdylib --target wasm32-unknown-unknown \
    tests/support/phase_harness.rs -o "$out/ledger.wasm"
python3 scripts/phase-ledger-oracle.py "$out"
mkdir -p "$out/frozen-debug" "$out/frozen-release" "$out/frozen-wasm"
frozen=tests/fixtures/phase-feasibility/packets
"$out/native-debug" "$frozen" "$out/frozen-debug"
"$out/native" "$frozen" "$out/frozen-release"
node scripts/phase-ledger-wasm.mjs "$out/ledger.wasm" "$frozen" "$out/frozen-wasm"
python3 scripts/phase-feasibility-check.py "$out/frozen-debug" "$out/frozen-release" "$out/frozen-wasm"
