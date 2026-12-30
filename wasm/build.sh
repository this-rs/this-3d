#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
root="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "${1:-}" == --optics ]]; then
  out="${2:-"$root/web/build/optics.wasm"}"
  target="${CARGO_TARGET_DIR:-"$root/target"}"
  mkdir -p "$(dirname "$out")"
  cargo build --manifest-path "$root/Cargo.toml" --locked --release --target-dir "$target" \
    -p this-3d-optics --lib --features web --target wasm32-unknown-unknown
  cp "$target/wasm32-unknown-unknown/release/this_3d_optics.wasm" "$out"
  exit
fi
if [[ "${1:-}" == --terrain || "${1:-}" == --generation ]]; then
  name="${1#--}"
  crate=this-3d-world
  if [[ "$name" == generation ]]; then crate=this-3d-generation; fi
  out="${2:-"$root/web/build/$name.wasm"}"
  target="${CARGO_TARGET_DIR:-"$root/target"}"
  mkdir -p "$(dirname "$out")"
  # The crate stays an rlib for Rust consumers: only this build links a module.
  cargo rustc --manifest-path "$root/Cargo.toml" --locked --release --target-dir "$target" \
    -p "$crate" --lib --features web --target wasm32-unknown-unknown --crate-type cdylib
  cp "$target/wasm32-unknown-unknown/release/${crate//-/_}.wasm" "$out"
  exit
fi
module=motion
asset=this_3d
if [[ "${1:-}" == --field || "${1:-}" == --fluid3d || "${1:-}" == --planet ]]; then
  module="${1#--}"
  asset="$module"
  shift
fi
out="${1:-"$root/web/build/$asset.wasm"}"
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
compiler="${RUSTC:-rustc}"
opt=s
if [[ "$module" == planet ]]; then opt=3; fi
flags=(--edition=2024 --target wasm32-unknown-unknown -C opt-level="$opt" -C panic=abort)
mkdir -p "$(dirname "$out")"
"$compiler" "${flags[@]}" --crate-name this_3d --crate-type rlib \
  "$root/src/lib.rs" -o "$temp/libthis_3d.rlib"
"$compiler" "${flags[@]}" --crate-name "this_3d_$module" --crate-type cdylib \
  --extern "this_3d=$temp/libthis_3d.rlib" -C lto -C strip=symbols \
  -C link-arg=-zstack-size=32768 --remap-path-prefix "$root"=. \
  "$root/wasm/$module.rs" -o "$out"
