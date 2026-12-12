#!/bin/sh
# Run from this standalone crate; all outputs go to a fresh external directory.
set -eu
out=${PLANAR_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/planar-qualification.XXXXXX")}
test ! -e "$out/packets"
mkdir -p "$out/packets" "$out/debug" "$out/release" "$out/wasm"
echo "Planar qualification artifacts: $out"
export RUSTC_WRAPPER=
export CARGO_TARGET_DIR="$out/cargo-target"
rustc -Vv > "$out/toolchain.txt"
node --version >> "$out/toolchain.txt"
python3 --version >> "$out/toolchain.txt"
cargo fmt --all -- --check
cargo clippy --locked --offline --all-targets -- -D warnings
cargo test --locked --offline
cargo test --locked --offline --release
cargo run --locked --offline --example frozen_stage
python3 scripts/exact_oracle.py generate "$out/packets"
for profile in debug release wasm; do
  flags=""
  if test "$profile" != debug; then flags="-O"; fi
  target=""
  if test "$profile" = wasm; then target="--target wasm32-unknown-unknown"; fi
  rustc --edition 2024 -Dwarnings $flags $target --crate-name this_3d_planar_liquid_momentum --crate-type rlib src/lib.rs -o "$out/lib-$profile.rlib"
  if test "$profile" = wasm; then
    rustc --edition 2024 -Dwarnings -O --target wasm32-unknown-unknown --crate-type cdylib scripts/driver.rs --extern this_3d_planar_liquid_momentum="$out/lib-wasm.rlib" -o "$out/stage.wasm"
    node scripts/run.mjs "$out/stage.wasm" "$out/packets" "$out/wasm"
  else
    rustc --edition 2024 -Dwarnings $flags scripts/driver.rs --extern this_3d_planar_liquid_momentum="$out/lib-$profile.rlib" -o "$out/native-$profile"
    python3 scripts/run_native.py "$out/native-$profile" "$out/packets" "$out/$profile"
  fi
  python3 scripts/exact_oracle.py audit "$out/packets" "$out/$profile" > "$out/audit-$profile.json"
  cat "$out/audit-$profile.json"
done
python3 scripts/mutate.py "$out/mutations" "$out/packets/cut-1-2-0-0-dynamic-0.bin"
python3 scripts/manifest.py "$out"
