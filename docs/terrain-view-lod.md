# Boundary-preserving view detail for terrain

This first Rust `this_3d_world::terrain_lod` slice takes a host-approved
`TerrainChunk` with an even canonical regular grid (at least four cells per
side). It validates coordinate order, finite attributes and original triangle
winding. It provides two render choices: the original mesh and an alternate
2:1 interior index buffer. Both use the **same vertex, normal and UV
buffers**; retaining the alternate adds index storage. The collision mesh
and authoritative state are unchanged.

Coarse cells on exterior edges use a centre fan that includes every
original edge vertex. Thus a matched shared border keeps the same ordered
segments on both sides, even if only one chunk changes level. This is not a
repair for missing tiles, two different authored revisions, or grids that
do not share a border and subdivision.

The vertical error bound is computed one 2×2 cell at a time: remove an
affine reference plane and find the range of residual heights over the
nine original points. Both triangulated surfaces lie within that residual
range above the plane, even where their diagonals differ. The selector
converts this vertical bound to pixels and applies a hysteresis band.
In the witness, an orthographic camera with matching projection/viewport
aspect uses viewport CSS pixels divided by visible vertical span. More
general perspective views must supply their own conservative projection
scale; this is not a perspective screen-error proof.

The approach is inspired by the seam problem in
[Oh and Lee, ETRI Journal (2025)](https://ksp.etri.re.kr/ksp/article/read?id=70918)
and boundary preservation in
[NVIDIA's cluster LOD sample](https://github.com/nvpro-samples/vk_lod_clusters/blob/main/docs/lod_generation.md).
It does not implement their tile graph, streaming, or cluster simplifier.

```sh
cargo build --locked --target wasm32-unknown-unknown --lib \
  --manifest-path examples/terrain-budget-consumer/Cargo.toml
TERRAIN_WITNESS=lod CHROME_PATH=/path/to/chrome node web/scripts/terrain-union.cjs
```

The fixed Chromium flyover compares an all-fine control with the same
Rust WASM-selected indices in Three. It probes heights independently and
checks actual framebuffer coverage. Its mixed states draw 728 instead of
1,024 triangles, with two draws and unchanged vertex allocation in both
cases. CPU draw-submission times are reported separately for diagnostics;
these runs do not establish frame speed, GPU timing or production-scale
results. A Leptos host can call the same Rust kernel rather than choose
its own thresholds, but an integrated Leptos terrain renderer is not
validated by this witness.
