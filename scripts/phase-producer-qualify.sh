#!/bin/sh
# Private executable producer qualification, never supplied-theta replay.
set -eu
out=${PHASE_PRODUCER_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/phase-producer.XXXXXX")}
mkdir -p "$out"
echo "Producer qualification artifacts: $out"
rustc -Vv > "$out/toolchain.txt"
node --version >> "$out/toolchain.txt"
python3 --version >> "$out/toolchain.txt"
cargo test --locked --test fluid3d_phase_producer
cargo test --locked --release --test fluid3d_phase_producer
rustc --edition 2024 -Dwarnings tests/support/phase_producer_harness.rs -o "$out/native-debug"
rustc --edition 2024 -Dwarnings -O tests/support/phase_producer_harness.rs -o "$out/native"
rustc --edition 2024 -Dwarnings -O --crate-type cdylib --target wasm32-unknown-unknown \
    tests/support/phase_producer_harness.rs -o "$out/producer.wasm"
# Typecheck the exact two modules without std/alloc. Only the harness owns Vec.
cat > "$out/no_std.rs" <<RS
#![no_std]
#![allow(dead_code)]
#[path="$PWD/tests/support/phase_ledger.rs"] mod phase_ledger;
#[path="$PWD/tests/support/phase_producer.rs"] mod phase_producer;
RS
rustc --edition 2024 -Dwarnings --crate-type rlib "$out/no_std.rs" -o "$out/no_std.rlib"
rustc --edition 2024 --emit asm tests/support/phase_producer_harness.rs -o "$out/native-debug.s"
rustc --edition 2024 -O --emit asm tests/support/phase_producer_harness.rs -o "$out/native-release.s"
rustc --edition 2024 -O --emit asm --crate-type cdylib --target wasm32-unknown-unknown \
    tests/support/phase_producer_harness.rs -o "$out/wasm.s"
python3 scripts/phase-producer-stack.py "$out"
python3 scripts/phase-producer-oracle.py "$out"
