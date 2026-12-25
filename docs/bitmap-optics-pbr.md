# Native bitmap optics, bounded PBR

The host supplies an approved static GLB and SHA-256. Only the single-slot opaque profile is covered: embedded RGB/RGBA PNG, UV0, explicit repeat/nearest or repeat/linear sampler, base colour in linear light after sRGB decoding, roughness from G, metallic from B, and optional certified authored tangent normal (TANGENT VEC4 with W sign, uniform positive scale). The untextured routes retain their old law.

A [separate native profile](bitmap-primary-mip.md) filters a single base-colour image for primary rays.

At preparation, byte and pixel ceilings are checked before PNG decoding. Standard: 8 Mi texels in a catalogue, 2048 per side, 8 MiB per GLB and 32 MiB of compressed catalogue records. Native CPU high-detail explicitly chooses an envelope up to 96 MiB and retains up to 12 Mi texels / 48 MiB logical RGBA8. This handle is not exposed as a regular GPU/WASM catalogue. The envelope is not process RSS and excludes other catalogues, geometry and render buffers.

Budgets are deliberately per catalogue ID, even when two records hold the same digest. Fresh IDs can decode the same embedded images twice; revisions can reuse their existing decoded images while both IDs still count. This conservative policy does not promise deduplication by image content.

A missing runtime normal frame falls back to the interpolated smooth normal without discarding the already sampled colour, MR or layers. Admission of malformed normal frames still fails; genuine alpha cutouts still mean no surface. No new material is admitted by this fallback.

Native atlas packing preserves the admitted rectangles without resizing, with source repeat addressing and contiguous pages. Prepared GPU frames have a separate f32 certificate. The standard and high-detail profiles reject mipmapped samplers.

General GLB materials, AO and emissive bitmap roles, animated bitmap assets and high-detail GPU/WASM remain outside this scope. Native packing tests alone cannot establish physical GPU performance or same-asset Three parity.

Witnesses and controlled defects are listed in capabilities.json and controlled-defects.json. The seven native witnesses listed in the matrix (including the injected frame refusal and the per-ID alias accounting test) and all six bitmap controlled defects passed on the exact CI preview `34b38f7bd657cf02f86f287c96bce3430c16a2b1` of #382, head `edddfcf20b4b823c057f1bcfa82e1c1d9b27b829` ([run 51764235961](https://github.com/this-rs/this-3d/actions/runs/51764235961)). This receipt is native Rust, including software-side atlas packing. It does not claim physical GPU, Three, browser parity or global photorealism. The merged tree and new matrix must pass their own CI.

## Same GLB in Rust and Three.js

The Three screen path uses the fifth-power Schlick term on opaque standard
GLB materials with a base map and a normal or metallic map. It evaluates
the full sRGB exponent when writing from linear sRGB to a display. Intermediate
linear targets retain their normal encoding.

For a metal with an unobstructed view of a uniform background, the reflected
radiance is the background multiplied by linear base colour, metalness and
`(1 - roughness)²`, as in the Rust tracer. The screen path cannot determine
whether another object blocks that ray. A gradient or procedural sky disables
the uniform approximation. An environment map supplies its own reflection.

Run the diagnostic from the repository root with the locked web dependencies
installed and `CHROME_PATH` pointing to Chromium. Use a fresh directory for
each run to preserve the input and output measurements.

```sh
out=$(mktemp -d)
THIS3D_BITMAP_WITNESS_OUT="$out/native.json" cargo test --locked -p this-3d-optics --features gpu --lib export_bitmap_three_witness -- --ignored --nocapture
node web/scripts/bitmap-native-three.mjs "$out/native.json" "$out/three.json" blink
```

Each of eight GLBs is drawn from three directions at 64 × 64. The report
records interior colour, silhouettes, depth and fifteen dependency controls
separately. On Chromium 156 with SwiftShader and Three r187, the CPU and
screen paths agreed on all 51,980 interior pixels of this suite. Silhouettes
differed by up to four pixels per frame. Rounding near byte boundaries and
rasterisation at edges can vary with hardware and browser.
