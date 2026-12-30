# Deterministic native atelier fixture (test only)

The original source experiment was prepared against This-3D #476 base
`fcf32e72fb68a3365c3f0ebc5426fd164c070de8`. The literal engine field in
the authored source receipt records that initial producer reference; CI
separately records the real checkout commit/tree for qualification.

The fixture is not a public package surface. All four GLB assets are generated
in a new scratch directory, never committed. The source scripts and numeric
data have pinned SHA256 checks and the generated GLBs must be byte-identical:
heterogeneous carbonate 52,192 triangles; polished marble 480; limestone
3,968; fine wood 81,920. Native JS conversion and independent geology carrier
produce identical bytes for both simple geological specimens.

The numeric measurements are USGS public spectral-library specimen samples:
https://pubs.usgs.gov/publication/ofr03395 and
https://pubs.usgs.gov/of/2003/ofr-03-395/datatable.html. Original band records,
source metadata and source-file hashes are preserved in both spectrum JSON
tables. The compact 21-band D65/CIE grid is an exact numeric subset of the
already-qualified native spectral source pack, parent SHA256
`94aa390438a09038430bdd950db17fd1512b079db6dc1a38f88c0b44ab19f240`.
The wrapper independently recomputes five diffuse RGB projections. These
are diffuse reflectance estimates, not measured finish/BRDF or real quarry
morphology; roughness and material distribution are explicit authored
hypotheses. The wood vertex colour is an estimated synthetic source tint.

The two original geology `.jsbody` source files contain a factory function
body read as text by the pinned wrapper; they are not ESM entry points and
must not be directly imported. The package syntax witness compiles these
fragments as function bodies without executing them. Geometry generation
and the native packer are reused; the GLBs contain no images, textures or
network URIs.

Reproduction with pinned Node 24.4.1 and Rust 1.101.0 on a Metal-capable
host:

```sh
OUT=$(mktemp -d)
node web/test/fixtures/atelier/atelier-fixture-generate.mjs "$PWD/crates/places/tests/fixtures/atelier" "$OUT/assets"
THIS_ATELIER_ASSETS="$OUT/assets" THIS_ATELIER_OUTPUT="$OUT/cooked" cargo test --release --locked -p this-3d-places --lib cook_new_daylight_materials_atelier -- --ignored --nocapture
(cd crates/clusters-gpu && cargo run --release --locked --example frames -- "$OUT/cooked/scene-room.json" "$OUT/seen-room")
(cd crates/clusters-gpu && cargo run --release --locked --example frames -- "$OUT/cooked/scene-detail.json" "$OUT/seen-detail")
node crates/places/tests/fixtures/atelier/atelier-capture-verify.mjs "$OUT/cooked" "$OUT/seen-room" "$OUT/seen-detail"
```

Source fixture generation executed on Node 24.4.1 and produced all four exact
GLB hashes. The native Rust test is intentionally opt-in and must explicitly
run with `--ignored`; it is not qualified merely by ordinary test discovery.
The capture verifier is prepared and syntax-checked, not qualified by actual
GPU output yet. It requires the native ordinary RGB PBR renderer (not the
separate static-GI-v2 path), verifies actual source/cooked identity counts,
Metal adapter, visible source specimens, loaded material pictures, and reports
same-Halton-phase differences. The reported pixel comparison is not a claim
of calibrated photorealism; inspect real native outputs before promotion.
