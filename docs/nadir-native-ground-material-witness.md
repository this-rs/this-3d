# Native Nadir terrain material witness (static qualification)

This is an isolated CPU authoring witness for the actual generated Nadir café
and exterior, **not** a new terrain producer, globally installed material,
production renderer, dynamic water or foliage implementation. It uses the
existing native CLUS/PICS cooker and the exact `nadir_scene` source fixture
from commit `9efc25a3a48bf8e2a0be64e68d917f93c394ef7e`, tree
`ade68f7e8a724044aa0ab2e32dfd5082398735fd`.

## Replay from the cumulative checkout

The original baseline below is historical. The replay now builds both native
examples from the checkout being tested. It reads the web source from a clean
detached #476 tree and the parcel input from the original #462 workflow's
pinned producer. Neither source worktree is merged. Both commits are ancestors
of the held reference or its head. With Node 24, Chromium and Rust installed,
run from the repository root with unused sibling paths.

```sh
git fetch origin refs/pull/476/head
git worktree add --detach ../nadir-source 45babd877bfb75e78e9b24eb3e2cb50882bf20fd
git worktree add --detach ../parcel-source 984a7186eedf46bdda21f2f3091c92b3d1e1152a
npm ci --prefix ../nadir-source/web --ignore-scripts --no-audit --no-fund
CHROMIUM_BIN="$(command -v chromium)" scripts/check-nadir-ground.sh ../nadir-source ../parcel-source ../ground-run
cargo test --locked -p this-3d-clusters --features ground-material-witness --example nadir_ground_material
```

The driver verifies both revisions and trees, the pinned parcel GLB, original
source fields, district ownership, floor clearance, and all three decoded
triangle counts. The material oracle also checks the oriented geometry,
camera, lamps, texture charts and unchanged interior and district bytes.
Cook the baseline with default features. Enable `float_roundtrip` only for
the material pass. Enabling it in the baseline also changes the parsed source
numbers. A local comparison of the two scenes can then succeed despite drift
from the archive. The verifier pins all five input fields and the original
scene, CLUS and PICS hashes. The output also records the source revision,
toolchain, file digests and candidate commit. Canvas rasterization may depend on browser and system fonts.

## Historical inputs

The static source fixture and old cooked scene used for qualification have
archive SHA-256 respectively
`5e64ec9f73ed50462fb670cbbf8b9063cb7ae1724b182499dbac31ace3f57017` and
`e1fb005794ffdaea56d3006fd161ff9f8a67f2242a23ea9ad1299a2874fe7561`.
These are evidence identities, not required binary objects committed to Git.

The input producer imports the authentic Nadir ground, substrate, path, bedding,
wind, and sediment chart modules from the source checkout. It writes the input
files and the manifest; each sampled position belongs to the source terrain.


The standalone qualification used the exact `crates/clusters` sources, its
resolved dependency versions and Rust 1.101.0; the feature isolates JSON
`float_roundtrip` from normal material consumers. The independent JS oracle
parses packed CLUS geometry and PICS tables directly, checks the original
source oriented triangles, the unmodified metadata and other scene bytes,
actual visible triangle UVs, raw material channels, and input-file SHA-256.

The static atlas covers the 256 × 256 m square centred on the source café's
world frame; 1024² texel centres, 250 mm/texel. The 603 source triangles
fully within the atlas use the new native material; the other 159,298 retain
the baseline palette. This preserves the complete terrain geometry rather
than inventing another terrain layer. No visual improvement outside that
region is claimed. The material uses the existing dry substrate field, scan,
clay/litter/sand/rock pigments, source ground fractions and roughness. The
transition based on initial camera distance is intentionally **baked for this
single snapshot**, and omits the complete dynamic `shore` shader.

## Executed qualification (29 December 2026)

- 1,048,576 real texel centres, 749 source support triangles. Input SHA-256:
  `terrain-material-inputs.f32` `926c3a651beba650cbc17aa4e1c87e9e8c4343551bf057ae0da7ac41e98bd20b`;
  `substrate.rgba` `98f8f25cbc631feb2ce3276fea9cd94865b32de6a0e52e28d9af006abcdd8976`;
  `path.rgba` `eed0575d13b44e65afce8c1b9debb007d389bc69dce6cda6a484002dab089223`;
  `bedding.rgba` `5b1c7b3c85d93f997ad9153861cdda73e94ca5cd5de21fcac35442b3935fcf70`;
  `wind.rgba` `8bdffb1878d3f4989c1e2ca023ef4d01c202c8a0fff59d53a719759b28837d17`.
- 159,901 original and decoded oriented triangles identical to both the source
  and baseline at a 3.90625 mm quantization step. Material partition changes
  cluster IDs, not geometry; exact equality of cluster IDs is not required.
- All four identified camera rays (local source triangle IDs 142390, 142397,
  142504, 142512; global IDs 146043, 146050, 146157, 146165) meet textured
  source triangles. UV coordinate error is at most 7.8125 mm equivalent, below
  the 250 mm texel spacing. This is not a proof of water visibility.
- PICS 86 bounded, non-overlapping native page ranges. Raw sRGB RGB extrema
  [15,19,5]–[170,149,121]; finite quantized normals; physical roughness
  bytes 190–224, exact weighted roughness within half a quantization step.
- Existing interior/district CLUS/PICS byte-exact. All scene metadata other
  than one new material and one picture exactly equal; the first replay
  detected two 1-ULP lamp direction deviations, corrected by `float_roundtrip`.
- Exact verified output archive SHA-256:
  `8287d3ec463fb899f5117495cf9d5e2af7ffb8e51994b958f1ffa789d243d24e`.
  Terrain CLUS `2bd21f7b3c19956c1eb06632516aa2ca8267d4a964beead605cef21422f22362`;
  PICS `2994244ee45c6ae168fa6edd250e541c450d70b7ce5437df127a7c1c061617f8`;
  scene `9f994d6c1a145158c41ad733499f50c177c0867651de5c7c6f67cc05aa32848f`.
- Source-candidate replay with the opt-in feature reproduced all three hashes
  above byte-for-byte; both targeted Rust tests passed (2/2), and the independent
  Node oracle passed on that exact replay. The full workspace CI remains to run.
- Subsequent actual WebGPU comparison reported 58,513 terrain-owned pixels
  (6.349% of frame), mean terrain RGB delta 38.50/255. The image is evidence
  of changed pixels, not photorealism or a dynamic renderer qualification.
  Preserve exact camera/light and GPU owner/depth checks, independently compare
  any future GI change. This CPU witness does not alter the GPU engine.

## Next architectural change (not implemented here)

A native world-material descriptor must use a stable, metric world chart:
integer tile and cell identities plus local offsets (floating origin cannot
move deposits), multiple physical material weights, authored scan channels,
normal frame, wetness and dynamic state, and a footprint filter. Share this
between native and WebGPU; maintain the material/geometry identities across
LOD. Existing `shade.wgsl` reconstructs world points and barycentric shares;
`hit.wgsl::color_there` uses position and world-space ray width (`wide`). One
shared material evaluator should take world position, geometric normal, and
metric footprint, and return linear base reflectance, roughness, normal delta
and material transport identity. A view's footprint selects detail, not
physical pigment; the hit/ray and visible-surface evaluations must agree for
equal positions/footprints. Use existing PICS page residency for channels,
not per-scene textures or baked camera distance. Test against multiple source
positions/cameras/LODs, with a second procedural world chart as independent
case, and refuse mismatched or unavailable resources rather than overwrite
with arbitrary fallback geometry.

The native `Matter` contract currently has opaque PBR fields only. Water and
foliage cannot be admitted as those opaque fields: water needs a dielectric
interface (environment/inside IOR, absorption per metre, thickness from real
surface+bed geometry and consistent Fresnel/transmission) and coherent ray,
shadow and indirect transport. Test normal-incidence analytic Fresnel and
Beer–Lambert thickness, grazing reflection, water/ground order, dry-side
occlusion, and energy bounds using genuine producer geometry. Foliage needs
actual authored alpha coverage with consistent texture-filtered cutout,
visible, shadow and indirect-hit visibility, preserving actual source roots
and leaf atlas. Reuse the existing world/lake and forest producers rather than
adding transparent cards, synthetic trees, or opaque water as a shortcut.
