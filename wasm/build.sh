#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-"$root/web/build/this_3d.wasm"}"
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
compiler="${RUSTC:-rustc}"
flags=(--edition=2024 --target wasm32-unknown-unknown -C opt-level=s -C panic=abort)
mkdir -p "$(dirname "$out")"
"$compiler" "${flags[@]}" --crate-name this_3d --crate-type rlib \
  "$root/src/lib.rs" -o "$temp/libthis_3d.rlib"
"$compiler" "${flags[@]}" --crate-name this_3d_motion --crate-type cdylib \
  --extern "this_3d=$temp/libthis_3d.rlib" -C lto -C strip=symbols \
  -C link-arg=-zstack-size=32768 --remap-path-prefix "$root"=. \
  "$root/wasm/motion.rs" -o "$out"
