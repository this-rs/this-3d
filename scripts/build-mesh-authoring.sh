#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --locked --release --target wasm32-unknown-unknown -p this-3d-mesh-edit --features web --lib
target_dir="${CARGO_TARGET_DIR:-target}"
wasm-bindgen --target web --no-typescript --out-name mesh_edit --out-dir web/examples/mesh-authoring/wasm \
    "$target_dir/wasm32-unknown-unknown/release/this_3d_mesh_edit.wasm"
