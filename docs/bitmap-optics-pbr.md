# Native bitmap optics, bounded PBR

The host supplies an approved static GLB and SHA-256. Only the single-slot opaque profile is covered: embedded RGB/RGBA PNG, UV0, explicit repeat/nearest or repeat/linear sampler, base colour in linear light after sRGB decoding, roughness from G, metallic from B, and optional certified authored tangent normal (TANGENT VEC4 with W sign, uniform positive scale). The untextured routes retain their old law.

At preparation, byte and pixel ceilings are checked before PNG decoding. Standard: 8 Mi texels in a catalogue, 2048 per side, 8 MiB per GLB and 32 MiB of compressed catalogue records. Native CPU high-detail explicitly chooses an envelope up to 96 MiB and retains up to 12 Mi texels / 48 MiB logical RGBA8. This handle is not exposed as a regular GPU/WASM catalogue. The envelope is not process RSS and excludes other catalogues, geometry and render buffers.

Budgets are deliberately per catalogue ID, even when two records hold the same digest. Fresh IDs can decode the same embedded images twice; revisions can reuse their existing decoded images while both IDs still count. This conservative policy does not promise deduplication by image content.

A missing runtime normal frame falls back to the interpolated smooth normal without discarding the already sampled colour, MR or layers. Admission of malformed normal frames still fails; genuine alpha cutouts still mean no surface. No new material is admitted by this fallback.

Native atlas packing preserves the admitted rectangles without resizing, with source repeat addressing and contiguous pages. Prepared GPU frames have a separate f32 certificate. The standard and high-detail profiles reject mipmapped samplers. A [separate native profile](bitmap-primary-mip.md) filters a single base-colour image for primary rays.

General GLB materials, AO and emissive bitmap roles, animated bitmap assets and high-detail GPU/WASM remain outside this scope. Native packing tests do not attest physical GPU performance or same-asset Three parity. Run the independent three-camera comparison on interior pixels before claiming that parity.

Witnesses and controlled defects are listed in capabilities.json and controlled-defects.json. The seven native witnesses listed in the matrix (including the injected frame refusal and the per-ID alias accounting test) and all six bitmap controlled defects passed on the exact CI preview `34b38f7bd657cf02f86f287c96bce3430c16a2b1` of #382, head `edddfcf20b4b823c057f1bcfa82e1c1d9b27b829` ([run 51764235961](https://github.com/this-rs/this-3d/actions/runs/51764235961)). This receipt is native Rust, including software-side atlas packing. It does not claim physical GPU, Three, browser parity or global photorealism. The merged tree and new matrix must pass their own CI.
