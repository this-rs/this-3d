#!/usr/bin/env bash
# Exact-source isolated fixture qualification, without installing software or changing the checkout.
set -euo pipefail
if (( $# != 4 )); then echo 'Usage: qualify.sh CHECKOUT EXPECTED_SHA (admission|full-gpu) OUTPUT' >&2; exit 2; fi
repo="$(cd "$1" && pwd -P)"; expected="$2"; mode="$3"
out="$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve())' "$4")"
fixture="$(cd "$(dirname "$0")" && pwd)"
case "$mode" in admission|full-gpu) ;; *) exit 2;; esac
case "$out/" in "$repo/"*) echo 'Output must be outside checkout' >&2; exit 2;; esac
identity="$(node "$fixture/evidence.mjs" --checkout "$repo" "$expected")"
node "$fixture/evidence.mjs" --self-test
python3 -c 'import sys,numpy,PIL; print("Python",sys.version.split()[0],"NumPy",numpy.__version__,"Pillow",PIL.__version__); assert sys.version_info[:2]==(3,12) and numpy.__version__=="2.3.5" and PIL.__version__=="13.0.0"'
if [[ "$mode" == admission ]]; then
 mkdir -p "$out"
 if [[ -e "$out/checkout.json" ]]; then echo 'Admission output already has a qualification identity; use a fresh directory' >&2; exit 2; fi
 printf '%s\n' "$identity" > "$out/checkout.json"
else
 [[ -f "$out/checkout.json" && "$(cat "$out/checkout.json")" == "$identity" ]] || { echo 'Admission checkout identity differs or is missing' >&2; exit 2; }
fi
if [[ "$mode" == admission ]]; then
 python3 "$fixture/prepare_scene.py" "$out/prepared"
 python3 "$fixture/check_reconstruction.py" "$out/prepared"
 for scene in 1 2; do
  d="$out/scene-$scene"; mkdir -p "$d"
  stem="courtyard-$scene"
  # Explicit --smooth preserves imported normals; not a claim about default importer behaviour.
  (cd "$repo" && cargo run --release --locked -p this-3d-clusters --bin clusters -- "$out/prepared/$stem.glb" "$d/$stem.clus" --quality=90 --smooth --threads=2) > "$d/$stem.cook.json"
  (cd "$d" && shasum -a 256 "$stem.clus" "$stem.pics" "$stem.cook.json" > cooked.sha256)
  node "$fixture/render.mjs" "$repo" "$expected" "$scene" "$out/prepared" "$d" --admission
  python3 "$fixture/convert.py" "$d"
 done
else
 # GPU receives precisely the admitted GLB and cooked data from the same CI run. No recooking, no fallback.
 for scene in 1 2; do
  d="$out/scene-$scene"; stem="courtyard-$scene"
  (cd "$d" && shasum -a 256 -c cooked.sha256)
  node "$fixture/render.mjs" "$repo" "$expected" "$scene" "$out/prepared" "$d" --gpu
  node "$fixture/render.mjs" "$repo" "$expected" "$scene" "$out/prepared" "$d" --gpu --without-bounce
  node "$fixture/render.mjs" "$repo" "$expected" "$scene" "$out/prepared" "$d" --gpu --without-bounce --without-shadow
  python3 "$fixture/convert.py" "$d"
  node "$fixture/evidence.mjs" "$d"
 done
fi
