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
