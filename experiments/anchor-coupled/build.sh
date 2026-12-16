#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$root/web/build/anchor-coupled-fixture.wasm"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
compiler="${RUSTC:-rustc}"
flags=(--edition=2024 --target wasm32-unknown-unknown -C opt-level=s -C panic=abort)
mkdir -p "$(dirname "$out")"
"$compiler" "${flags[@]}" --crate-name this_3d --crate-type rlib "$root/src/lib.rs" -o "$tmp/libthis_3d.rlib"
"$compiler" "${flags[@]}" --crate-name anchor_fixture --crate-type cdylib \
  --extern "this_3d=$tmp/libthis_3d.rlib" -C lto -C strip=symbols \
  "$root/experiments/anchor-coupled/fixture.rs" -o "$out"
