#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="$PWD/target"
cargo build --locked --target wasm32-unknown-unknown --example scene
wasm-bindgen --target web --out-dir target/browser target/wasm32-unknown-unknown/debug/examples/scene.wasm
node tests/browser.cjs
