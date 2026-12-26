# Rock09 — photogrammetric normal-map witness (manual)

This is a manual, optional reproduction of a bounded graphics witness, not a second renderer or a general glTF cooker. No binary model, image, downloaded data or dependency is shipped here. No network or CI job runs this witness automatically.

## Inputs and provenance

Acquire the **1K glTF** edition of [Rock 09, Poly Haven](https://polyhaven.com/a/rock_09) (CC0; [license](https://polyhaven.com/license)) yourself. Keep `rock_09_1k.gltf`, `rock_09.bin` and the three original JPEGs under the paths named by that glTF. The admitted source identities and decoded/encoded image hashes are in `mikk-clean-receipt.json`; the scripts require the exact glTF and BIN hashes. See the [glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html) and the [MikkTSpace reference interface](https://github.com/mmikk/MikkTSpace/blob/master/mikktspace.h).

The source omits TANGENT; the diagnostic uses the JS MikkTSpace implementation in **Three 0.187.0** (`examples/jsm/libs/mikktspace.module.js`, SHA256 `851a109d9a418d78f7c731fe2c14350728bbd7ab4168b72a23927a7fc2ff339e`). This port documents a correction to some edge-neighbour buckets relative to the original C reference; no C/Rust byte-equivalence claim. The adapter applies Three's documented glTF sign conversion exactly once. It does not flip UVs, the normal texture green channel or modify authored tangents. The mesh triangles and attributes are unchanged when reconstructed by corner; only the derived GLB's identity is new.

**Scope:** the diagnostic asset is one-sided, linear-repeat without mipmaps. Original `doubleSided:true` and minFilter9987 are deliberately outside the profile; this is not source-equivalent general glTF rendering. The JPEG rasters are decoded to RGB then losslessly encoded as PNG, with ICC metadata omitted. The decoded pixels are verified exactly equal; these are neither original PNGs nor unchanged JPEG bytes. No resampling, no synthetic normal map.

## Manual reproduction

From a disposable checkout, with a previously installed Three 0.187.0 package or an independently acquired exact copy of its module, and local inputs:

```sh
W="$PWD/experimental/rock09-mikk-witness"
SOURCE=/absolute/path/to/rock09
MIKK=/absolute/path/to/three/examples/jsm/libs/mikktspace.module.js
OUT=$(mktemp -d)
# Node-only tests, no model needed for the mirror/continuous case.
node "$W/rock09-mikk-witness.mjs" "$MIKK"
# Optional source model tangent generation and exact corner comparison:
node "$W/rock09-mikk-witness.mjs" "$MIKK" "$SOURCE"
# Optional diagnostic cooker, separate from the product (Python 3 + Pillow 13.0.0).
python "$W/cook-mikk-clean.py" "$SOURCE" "$MIKK" --output "$OUT/rock09-mikk-linear-clean.glb"
node "$W/rock09-mikk-witness.mjs" "$MIKK" "$SOURCE" "$OUT/rock09-mikk-linear-clean.glb"
cp "$W/scene.json" "$OUT/scene.json"
```

The Python/JPEG codec version can affect output bytes. The exact cooked hash is required; any difference is a new unqualified witness, not a reason to weaken admission. The optional Node third argument independently verifies the admitted GLB's digest and exact expanded position/normal/UV/tangent streams; it does not decode PNGs. The cooker checks raster equality and the independent Bernstein f64 certificate. Its receipt's `native_engine_admission:not run` refers only to the cooker; native execution is a separate step.

The optional Rust drivers use the real renderer and default asset profile; copy only these example drivers into a temporary checkout of the intended source (no modification to production files), then:

```sh
mkdir -p crates/optics/examples
cp "$W/render_rock.rs" "$W/proof_rock_gpu.rs" crates/optics/examples/
cargo run --locked -p this-3d-optics --features gpu,web --example render_rock -- "$OUT"
cargo run --locked -p this-3d-optics --features gpu,web --example proof_rock_gpu -- "$OUT"
# Optional Linux software GLES witness, requires installed Mesa libEGL/libGLESv2,
# NumPy and Pillow. No browser, no physical GPU claim.
python "$W/egl-rock.py" "$OUT"
```

These driver commands reproduce the original proof configuration; they have not been rerun from this documentation-only packaging. Record exact engine commit and environment when replaying. The scene title is historically “scope base/MR”; the three-map asset changes the material, not the scene document.

## Recorded results (historical exact engine candidate b3c955d8)

- Source 6,628 vertices / 12,416 triangles / 37,248 corners. Generated, per-corner reindex emits 6,628 vertices, no split needed on this asset (not assumed in general). Every expanded position, normal, UV and tangent byte reconstructs exactly. Tangent SHA256 `5e600ee6c1e1c75b95f4b4bbd76ae80edf0156590cd772e629cad04639b74a8e`. All 37,248 handedness +1. Max absolute normal dot tangent 2.32e-7. Independent f64 certificate minimum coefficient 0.1518442838, 0 failures.
- Clean GLB SHA256 `e094b18eb75b5329f3c22abbe71fa04631d23ea45eace5c950d9a5be6ddddcaf`, 4,043,712 bytes; base, metallic/roughness and normal maps each 1024², default texture profile.
- CPU ColorRenderer 720×540 four samples: 43.3429s cloud debug, unrendered `[]`. Comparison with old **two-map nearest** witness: 77,801 pixels changed, RGB MAE 1.52958 bytes, max 93. This changes normal mapping **and** filtering, not an isolated normal-map improvement metric.
- CPU vs actual GLSL GLES 3.2 software renderer (Mesa 25.0.7 llvmpipe LLVM19.1.7), 320×240 four samples: 297/76,800 pixels changed, RGB MAE 0.001536458 byte, p95=0, maximum 1. Not physical GPU performance, not WebGL/browser equivalence or source-fidelity qualification.
- Manual synthetic Node control executed using exact public Three module SHA above: mirrored 4→6 vertices and old index overwrite rejected; continuous 4→4 and old index overwrite equivalent. Source and cooked optional arguments were not rerun by this documentation lot; they retain the original independent cooking receipts and are provided for replay.
- Authored Avocado comparison from earlier diagnostics: glTF-converted sign matched 2,043/2,046 authored corners (raw matched 3/2,046). One non-degenerate face differed; authored frames must always win. Not a claim that generated tangents universally reproduce authoring software.

No new renderer feature, universal import claim, new dependency or asset in CI is qualified by this lot.
