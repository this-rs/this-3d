#!/usr/bin/env bash
set -euo pipefail
[[ $# == 2 ]] || { echo 'preflight.sh exact-engine-checkout fresh-prepared-directory' >&2; exit 2; }
engine=$(cd "$1" && pwd -P); fixture=$(cd "$(dirname "$0")" && pwd -P); out="$2"; expected=fa6a7209da09ca87f54980bfbb70a56ccb46e840
[[ $(git -C "$engine" rev-parse HEAD) == "$expected" && $(git -C "$engine" rev-parse HEAD^{tree}) == cd7d261fa04384385edc0932285d9bb2348d6aee ]]
[[ ! -e "$out" ]]; mkdir -p "$out"; out=$(cd "$out" && pwd -P); case "$out/" in "$engine/"* ) exit 2;; esac
# The historical geometry witness and all negative gates are unchanged.
bash "$engine/web/scripts/masonry-witness/run-check.sh" "$engine" "$expected" "$out"
cd "$out"
check() { local sha="$1" file="$2"; printf '%s  %s\n' "$sha" "$file" | sha256sum -c -; }
check 40217683248446af460d390470a734fb5857a743c84da8f8306bc8b03130c465 masonry.glb
check a5f0c3362a8fd03c7ab11a625f9e29ca1bce8b01ea1910c6b46d3d37fe1dd1a9 masonry.clus
mkdir rock01
# Pinned public CC0 URLs and exact bytes from manifest. No arbitrary download URLs.
node - "$fixture/masonry-visual-manifest.json" <<'JS' > maps.tsv
const m=require(process.argv[2]); if(m.texture.license!=='CC0-1.0'||m.texture.maps.length!==3)throw Error('wrong license or inventory');for(const p of m.texture.maps){if(!/^https:\/\/dl\.polyhaven\.org\/file\/ph-assets\/Textures\/png\/2k\/rock_01\/rock_01_(diff|rough|nor_gl)_2k\.png$/.test(p.url)||!/^rock01\/rock_01_(diff|rough|nor_gl)_2k\.png$/.test(p.name)||!Number.isSafeInteger(p.size)||p.size>10000000||!(/^[a-f0-9]{64}$/).test(p.sha256))throw Error('unexpected map manifest');console.log([p.url,p.name,p.size,p.sha256].join('\t'));}
JS
while IFS=$'\t' read -r url file size hash; do
  curl --fail --silent --show-error --location --max-redirs 2 --proto '=https' --proto-redir '=https' --max-filesize "$size" --max-time 120 "$url" -o "$file"
  [[ $(wc -c < "$file" | tr -d ' ') == "$size" ]]; check "$hash" "$file"
done < maps.tsv
node "$fixture/prepare-masonry-uv.mjs"
check d210f8b342dc10e9abb1485f70f5e20b7b1a523545b70e665458b9f4ef850362 masonry-uv.glb
# Twice actual locked production cooking. Commit and byte pins cannot be replaced by receipts.
for mode in uv uv-replay; do (cd "$engine" && cargo run --release --locked -p this-3d-clusters --bin clusters -- "$out/masonry-uv.glb" "$out/masonry-$mode.clus" --step=0.00006103515625 --quality=90 --smooth --threads=2) > "masonry-$mode.cook.json"; done
cmp masonry-uv.clus masonry-uv-replay.clus; cmp masonry-uv.pics masonry-uv-replay.pics
check 38cb39d3b575ef6a58ed270d313fa20e3d1597293a47c68d38011aea887d6868 masonry-uv.clus
check d3c078020e7e576aa6b1a80cd594fd035c5bf72b719f7dca7ab62c8a816dc2f1 masonry-uv.pics
(cd "$engine" && cargo run --release --locked -p this-3d-clusters --example masonry-audit -- "$out/masonry-uv.clus" "$out/masonry.glb") > masonry-uv-audit.log
node "$fixture/compare-masonry-clus.mjs"
# Use the exact built Rust production decoder without mutating engine source.
target="${CARGO_TARGET_DIR:-$engine/target}/release"
mapfile -t libs < <(find "$target" -type f -name 'libthis_3d_clusters-*.rlib')
[[ ${#libs[@]} == 1 ]]
search=(); while IFS= read -r dir; do search+=(-L "dependency=$dir"); done < <(find "$target" -type f -name '*.rlib' -printf '%h\n' | sort -u)
rustc --edition=2024 -O "$fixture/pics-cpu-audit.rs" --extern "this_3d_clusters=${libs[0]}" "${search[@]}" -o "$out/pics-audit"
./pics-audit > masonry-uv-pics-receipt.json
# Existing public admission script resolves './uvrepo' relative to itself.
cp "$fixture/pics-public-admission.mjs" "$out/"; ln -s "$engine" uvrepo; node pics-public-admission.mjs
check 9237f4fc847352bcbda4c608ca8ee5ecff8578028eb7158756e0dd933dcb30dd masonry-uv-public-admission.json
node "$fixture/abc-material-oracle.mjs" --self-test
# Required handoff consists only of small receipts and one shared cook; no binaries/executables.
