#!/usr/bin/env bash
# Replay the static witness using detached historical input producers.
set -euo pipefail
if [[ $# != 3 ]]; then
  echo "usage: $0 NADIR_WORKTREE PARCEL_WORKTREE NEW_OUTPUT_DIR" >&2
  exit 2
fi
nadir=$(realpath "$1")
parcel=$(realpath "$2")
mkdir "$3"
out=$(realpath "$3")
cd "$(git rev-parse --show-toplevel)"
check_source() {
  test "$(git -C "$1" rev-parse HEAD)" = "$2"
  test "$(git -C "$1" rev-parse 'HEAD^{tree}')" = "$3"
  test -z "$(git -C "$1" status --porcelain)"
  echo "$2 $3" >> "$out/sources.txt"
}
git log -1 --format='%H %T' > "$out/sources.txt"
git diff HEAD -- crates/clusters scripts/check-nadir-ground.sh web/test/nadir-native-ground-\* > "$out/local.patch"
check_source "$nadir" 45babd877bfb75e78e9b24eb3e2cb50882bf20fd bed4721b5129b190410bd823bc4fd6bba5955ce7
check_source "$parcel" 984a7186eedf46bdda21f2f3091c92b3d1e1152a 704060f0a4bf81c308df20c64579896fb20123cf
{ rustc -Vv; cargo -V; node -v; } > "$out/toolchain.txt"
id=nadir/1/front/15/16383/16384/13721/waterfront/1/2/1
cargo run --release --locked --manifest-path "$parcel/crates/places/Cargo.toml" \
  --example parcel_capture -- "$out/parcel" "$id" cafe-resolved
echo "7f1ceb6cf6f319a282682002064c385d82e9631421351339046322d83ded3a9e  $out/parcel/place.glb" | sha256sum -c -
node "$nadir/web/test/nadir-native-source.mjs" "$out/source" "$out/parcel/source.json" > "$out/source.log"
node "$nadir/web/test/nadir-native-shop.mjs" "$out/source" > "$out/shop.log"
node web/test/nadir-native-ground-inputs.mjs "$nadir" "$out/source" "$out/inputs" > "$out/inputs.log"
cook=(cargo run --release --locked -p this-3d-clusters --features ground-material-witness)
"${cook[@]}" --example nadir_scene -- "$out/source" "$out/parcel" "$out/base"
"${cook[@]}" --example nadir_ground_material -- "$out/source" "$out/base" "$out/inputs" \
  "$nadir/web/examples/descent/materials" "$out/candidate"
node web/test/nadir-native-ground-verify.mjs "$out/source" "$out/base" "$out/candidate" "$out/inputs" | tee "$out/verification.json"
(cd "$out" && sha256sum {source,parcel,base,inputs,candidate}/* > sha256sums.txt)
