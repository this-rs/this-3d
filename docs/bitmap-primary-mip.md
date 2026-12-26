# Native mipmaps for primary rays

When one pixel covers several texels, a small camera movement can turn a checkerboard
from dark to bright. This native CPU profile measures the texture footprint of each
camera sample and blends adjacent mip levels in linear light.

## Prepare one image

Call `this_3d_optics::PreparedStaticAssets::prepare_cpu_primary_mip(records, png_bytes, retained_bytes)`
with one approved static GLB. Use a single embedded opaque base-colour PNG up to
2048 × 2048, UV0 and an explicit repeat sampler on both axes with `minFilter` 9987
and `magFilter` 9729. The [standard and high-detail profiles](bitmap-optics-pbr.md)
retain their original sampler rules.

Each limit runs from one byte to 64 MiB. The PNG limit covers raw and RGBA8
pixels plus a 32 MiB decoder allowance. The retained limit covers the base pixels,
floating-point levels and their records, including vector capacities. Read
`retained_texture_bytes()` for this charge. The host budgets geometry, render
buffers and allocator overhead separately.

## Render and verify

Call `PreparedCpuMipAssets::render(scene, width, height, samples)` for RGBA8 pixels
at one or four colour samples per pixel. Each call creates a fresh renderer.
Multiple mesh instances may share the image. Other objects must be untextured
and opaque matte. The profile rejects unused images, reflective or transmissive
materials, effects and post-processing. A degenerate UV chart or an invalid
neighbouring ray at a textured hit causes an error. This profile covers primary
rays on native CPU only.

The tests use an 8 × 8 checkerboard with perspective and orthographic cameras.
At two texels per pixel its sampled linear value stays within 1e-12 of 0.5.
A 3 × 1 image with one white texel averages to 1/3 within 1e-7. Two instances
and an occluding sphere preserve the IDs and depths of a constant-colour control.
The injected defects force the finest level and ignore the retained byte limit.

```sh
cargo test --locked -p this-3d-optics --lib mip
cargo test --locked -p this-3d-optics --lib primary_footprint
node scripts/check-controlled-defects.mjs --id bitmap-mip-footprint-ignored
node scripts/check-controlled-defects.mjs --id bitmap-mip-retained-budget-ignored
```
