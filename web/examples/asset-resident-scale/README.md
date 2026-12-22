# Mixed GLB residency across two live renderers

From the repository root with the web dependencies installed:

```sh
CHROME_PATH=/path/to/chrome node web/scripts/asset-resident-scale.cjs
# Optional: use the platform ANGLE backend instead of SwiftShader.
GL_BACKEND=default CHROME_PATH=/path/to/chrome node web/scripts/asset-resident-scale.cjs
```

The runner uses loopback modules, SHA-pinned synthetic CC0 assets, native
bitmap decoding and two WebGL renderers in a fresh Chrome session. Each
assembly uses 16 placements from 6 GLB IDs: 8 static solids from four
families, 4 textured skinned cloths and 4 textured banners. It uses
`buildSceneV2WithAssets` and `createAssembledSceneResidency`. Three is the
host renderer, not a simulator or an engine authority. The canvases are
transient and cleared as each view is retired.

| Assembly-time metric | One view | Two-view ceiling |
| --- | ---: | ---: |
| Geometry CPU backing buffers | 1,313,472 B | 2,626,944 B |
| Material objects, including unused fallback | 25 | 50 |
| Texture objects | 8 | 16 |
| Texels of decoded source images, each counted once | 16,388 | 32,776 |

Both initial canvases draw 24 calls and 51,208 triangles each. Under the
same host ceiling a third assembly is refused at 3,940,416 B after its
decode; the existing two framebuffer samples remain unchanged, and the
refused two bitmaps are closed. After retiring the auxiliary view, the
replacement reaches the two-view ceiling detached; the auxiliary renderer
still draws nothing. The host then displays it beside the old primary,
samples the relocated checker and verifies both a changed bone pose and
pixels after sampling its named animation clip. Hiding that rig clears all
warm colors in the replacement probe. The host retires the primary only
after the replacement is visible.

Both contexts return to zero geometry objects/draws after disposal; the
renderer retains one internal warmed texture per context. All 8 decoded
bitmaps close and all 8 temporary blob URLs are revoked; no external
requests are permitted. Runtime CI checks structural invariants, not
timing, raster hashes across backends, or hardware GPU memory usage. Counts
exclude in-flight candidates from the residency gauge, even though a
candidate can decode and assemble before refusal. This is a fixed synthetic
desktop Chrome workload, not production-scale performance or mobile/Safari
validation.
