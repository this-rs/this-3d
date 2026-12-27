#!/usr/bin/env bash
# Independent fixture: output outside source checkout; no changes to #418.
set -euo pipefail
[[ $# == 3 ]] || { echo 'Usage: run-check.sh THIS3D_CHECKOUT EXPECTED_SHA OUTPUT_DIRECTORY' >&2; exit 2; }
root="$(cd "$1" && pwd -P)"
fixture="$(cd "$(dirname "$0")" && pwd -P)"
expected="$2"
[[ "$fixture" == "$root/web/scripts/masonry-witness" ]] || { echo 'Use fixture source of the exact checkout' >&2; exit 2; }
[[ "$expected" =~ ^[0-9a-f]{40}$ ]] || { echo 'Explicit full checkout SHA required' >&2; exit 2; }
[[ "$(git -C "$root" rev-parse HEAD)" == "$expected" ]] || { echo 'Unexpected engine checkout' >&2; exit 2; }
mkdir -p "$3"; out="$(cd "$3" && pwd -P)"
case "$out/" in "$root/"*) echo 'Output must be outside engine checkout' >&2; exit 2;; esac
[[ ! -e "$out/masonry.glb" && ! -e "$out/preflight.receipt.json" ]] || { echo 'Use a fresh output directory' >&2; exit 2; }
git -C "$root" rev-parse HEAD HEAD^{tree} > "$out/checkout.txt"
if [[ -n $(git -C "$root" status --porcelain=v1 --untracked-files=all) ]]; then echo 'Engine checkout is not clean' >&2; exit 2; fi
node "$fixture/stable-controls.mjs" --self-test | tee "$out/stable-controls.log"
node "$fixture/jitter-controls.mjs" --self-test | tee "$out/jitter-controls.log"
node "$fixture/visibility-order.test.mjs" | tee "$out/visibility-order.log"
rustc --edition=2021 --test -O "$fixture/masonry.rs" -o "$out/masonry-tests"
"$out/masonry-tests" | tee "$out/rust-tests.log"
rustc --edition=2021 -O "$fixture/masonry.rs" -o "$out/masonry"
"$out/masonry" "$out/masonry.glb" | tee "$out/geometry.log"
"$out/masonry" "$out/replay.glb" >/dev/null
cmp "$out/masonry.glb" "$out/replay.glb"
node "$fixture/verify-masonry.mjs" "$out/masonry.glb" | tee "$out/geometry-verification.log"
"$out/masonry" "$out/overlap-mutant.glb" --overlap-mutant > "$out/mutant-generate.log" 2>&1
if node "$fixture/verify-masonry.mjs" "$out/overlap-mutant.glb" > "$out/mutant-verification.log" 2>&1; then echo 'Overlap mutant unexpectedly accepted' >&2; exit 2; fi
grep -q 'AssertionError.*west-jamb-course-00-stone-00' "$out/mutant-verification.log"
(cd "$root" && cargo run --release --locked -p this-3d-clusters --bin clusters -- "$out/masonry.glb" "$out/masonry.clus" --step=0.00006103515625 --quality=90 --smooth --threads=2) > "$out/masonry.cook.json"
# Two actual deterministic cooks, and one real negative fixture on the same grid.
(cd "$root" && cargo run --release --locked -p this-3d-clusters --bin clusters -- "$out/replay.glb" "$out/replay.clus" --step=0.00006103515625 --quality=90 --smooth --threads=2) > "$out/replay.cook.json"
cmp "$out/masonry.clus" "$out/replay.clus"
"$out/masonry" "$out/nonconforming.glb" --nonconforming-mutant > "$out/nonconforming-generate.log" 2>&1
(cd "$root" && cargo run --release --locked -p this-3d-clusters --bin clusters -- "$out/nonconforming.glb" "$out/nonconforming.clus" --step=0.00006103515625 --quality=90 --smooth --threads=2) > "$out/nonconforming.cook.json"
(cd "$root" && cargo run --release --locked -p this-3d-clusters --example masonry-audit -- "$out/masonry.clus" "$out/masonry.glb") > "$out/conforming-audit.log"
if (cd "$root" && cargo run --release --locked -p this-3d-clusters --example masonry-audit -- "$out/nonconforming.clus" "$out/nonconforming.glb") > "$out/nonconforming-audit.log" 2>&1; then echo 'Nonconforming mutant unexpectedly accepted' >&2; exit 2; fi
grep -q 'Nonconforming cooked edge: endpoint inside collinear interval' "$out/nonconforming-audit.log"
[[ ! -e "$out/masonry.pics" && ! -e "$out/replay.pics" && ! -e "$out/nonconforming.pics" ]] || { echo 'Unexpected pictures in the geometry-only fixture' >&2; exit 2; }
node "$fixture/verify-cooked.mjs" "$out/masonry.glb" "$out/masonry.clus" "$out/masonry.cook.json" > "$out/render-recipe.json"
node "$fixture/shadow-budget.test.mjs" "$root" "$out/masonry.clus" | tee "$out/shadow-budget.log"
node "$fixture/preflight-receipt.mjs" --write "$root" "$expected" "$out"
