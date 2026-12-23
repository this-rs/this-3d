#!/usr/bin/env bash
# Build the actual Leptos view used by the optical comparison and smoke tests.
set -euo pipefail
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="$PWD/target"
if ! command -v wasm-bindgen >/dev/null; then
  echo "Install the matching CLI with cargo install wasm-bindgen-cli --version 0.2.130 --locked" >&2
  exit 1
fi
cargo build --locked --release --features gpu,lattice --target wasm32-unknown-unknown --example scene
wasm-bindgen --target web --out-dir target/browser target/wasm32-unknown-unknown/release/examples/scene.wasm
mkdir -p ../../web/build/leptos
cp target/browser/scene.js target/browser/scene_bg.wasm ../../web/build/leptos/
