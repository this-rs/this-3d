# Real Nadir water interface path witness (native CPU, version 1)

This qualification evaluates the actual source-generated wet interface and bed
of the Nadir café scene from #462, not an opaque water surface, a made-up flat
plane, nor a GPU production material. `this-3d-liquid::optical_path` reuses
`scene::refracted_cosine` and `scene::fresnel_reflectance`. The new typed
contract separates the direction and power of a single crossing, total
internal reflection, medium-only exponential absorption over an actual metric
chord, and a named opaque endpoint. It refuses unbound, obstructed, internal
exit and off-ray endpoints. It does not claim that a caller's endpoint came
from valid geometry: the geometry provider owns first-hit verification.

## Exact source and commands

Source commit `9efc25a3a48bf8e2a0be64e68d917f93c394ef7e`, tree
`ade68f7e8a724044aa0ab2e32dfd5082398735fd`. Existing #462 native-world
workflow produces the source fixture and cooked scene. The separately captured
actual `terrainJob`, `createLake` (CPU wind t=0, initial zero wake) and actual
forest/treeline producers are reproduced by `web/test/nadir-native-layers.mjs`.
The latter records both source layers but neither is admitted as opaque.

Keep the original `native-source` and `native-scene-uv` directory contents.
Use the source exporter and exact source fixture without moving the frame:

```sh
cd <checkout>/web
npm ci --no-audit --no-fund
node test/nadir-native-layers.mjs <run>/native-source <run>/layers
cd ..
cargo test --locked -p this-3d-liquid --lib optical_path::tests
cargo test --locked -p this-3d-liquid --example nadir_optical_path
cargo run --release --locked -p this-3d-liquid --example nadir_optical_path -- \
  <run>/native-source <run>/layers <run>/native-scene-uv <run>/optical-witness.json
node web/test/nadir-native-optical-verify.mjs <run>/native-source \
  <run>/layers <run>/native-scene-uv <run>/optical-witness.json
```

The initial execution used a standalone transfer of exact liquid/json/lattice
source files and original dependency versions with Rust 1.101.0; only its
local dev-only `this-3d-optics` path dependency was omitted for targeted tests.
No production dependency or feature changed. Full workspace CI is not claimed.
The independent Node oracle checks file hashes against the existing source
manifests, and exact original native scene and interior bytes. Archive hashes:
source fixture `5e64ec9f73ed50462fb670cbbf8b9063cb7ae1724b182499dbac31ace3f57017`;
native scene `e1fb005794ffdaea56d3006fd161ff9f8a67f2242a23ea9ad1299a2874fe7561`;
actual source layers `b77ec130739874a17d3e8f07df8e4e6f258065d395eaff42408c4f497b6cfea8`.
Native interior CLUS
`518b52e0bd0859ac47fbaebc905873dbadb50ddf7acfc7bbf82816e376c45d32`,
scene JSON `dd6a4cd3cb4f02f15b212061189d76d4f3e940484cb8fcc25823c2302123fcdb`.
These binary artifacts need not and should not be committed.

## Executed result

- 288,043 oriented triangles of genuine static source wet interface, 159,901
  source bed triangles, 19,016 retained district triangles, and all 109,447
  level-zero native interior triangles tested as actual opaque occluders.
- Seven broad-camera rays: four dry or ground-occluded controls correctly
  decline water transport; three first-hit interfaces refract to genuine bed
  source triangles. At pixel (640,400), water is 51.004991581 m and original
  primary ground 56.522573394 m. Their difference (5.517581813 m) is **not the
  refracted chord**. Snell bends the actual ray to source bed triangle 146163,
  giving chord 1.968028067 m. The other chords are 1.991052071 and 2.518723681 m.
- The complete projected chord lies beneath the actual piecewise-linear wet
  interface and within its conservative admitted support: intersect affine
  barycentric and height inequalities with [0,1] and merge the ranges; 21,
  14 and 15 intervals, zero observed gaps with 1e-10 numerical tolerance.
  The nearest second interface or other opaque hit is checked before accepting
  the genuine bed. This is not a closed-volume proof at the cropped boundary.
- At (640,400), exact smooth-interface Fresnel reflected power 0.544740502;
  per-channel incident power reaching bed [0.224163900,0.376883789,0.365201202];
  absorbed [0.231095599,0.078375709,0.090058297]. Nonnegative power partitions
  conserve incident power in each channel. These are **power fractions**,
  not complete rendered linear radiance, and the bed's reflectance/GI is absent.
  The IOR 1.333 and sigma [0.36,0.096,0.112] m^-1 are the existing **source
  shader parameters**, not independent laboratory measurements. Deep color
  from the source is preserved in the layer manifest but not approximated by
  an invented scattering term.
- Two targeted actual Rust contract tests and one actual Rust support-union
  negative test pass (3/3). Independent Node oracle: 13 source and 55 layer
  file hashes, 6 actual intersected faces, max Snell direction discrepancy
  9.872e-16, energy residual zero (f64 displayed). Actual witness SHA-256
  `9428a5795ec8504b06fd739b6b32fd9304732391a78f94764afa2f2f526dd404`.

## Native integration is the following gate, not implemented here

`clusters-gpu::Matter` currently describes opaque PBR but no medium identity,
transmission or absorption, and its visible/shadow/indirect traversal treats
first hit as a surface. `optics` already has dielectric paths and caustics for
closed SceneV2 bodies; do not fork that physical law. A common V1 host record
must explicitly encode outside/inside IOR and absorption, an admitted interface
and medium region ID, a crossed-boundary side, ray chord bounds and terminal
hit provenance. The native shader must distinguish boundary entry/exit and
opaque hit, compute the refracted ray, follow true geometry and account for
Fresnel, Beer–Lambert and transport in visible, shadow and indirect paths.
The host/source producer must prove wet support and report unknown for an exit
from the admitted region or a missing ray hit. `Matter` alone cannot truthfully
admit a water surface; no opacity flag or planar thickness is sufficient.

The current Rust witness has smooth geometric normals only, no roughness,
multiple crossings, secondary scattering, moving contacts, dynamic shoreline,
foam, full reflection transport, shadows/indirect integration, or GPU output.
The recorded reflected-ray nearest opaque distance is a diagnostic, not a
law of reflected light or a complete secondary path. The source wet geometry
is conservative and cropped; it does not establish a globally closed volume.
Until admission and visibility/transport gates run on the actual source/second
world, `opticalAdmission` must remain false. In particular do not display a
black or opaque slab simply because the source geometry is ready.

## Cumulative reference and opt-in native storage/transport helper

The complete water source lot was ported on exact rich/common cumulative tree
`94394ce3e5173ad819ef6c09034e8c7e6af549c9`. The liquid/json/lattice source and
source descent producers remain byte-identical to the already executed water
witness; rerunning the actual prior native executable on the same fixtures and
the cumulative Node oracle reproduces witness SHA-256 `9428a579...404` exactly
(3 actual refracted bed candidates, 4 dry/occluded controls). The Naga harness
also compiles the cumulative liquid and cluster crates themselves. This is
not a replay of every cumulative renderer or a new biological/world solver.

`this-3d-clusters::optical_boundary` supplies a strict version-1 *sidecar*,
separate from the existing 64-byte opaque material ABI. A 16-byte header
(version, count, record words, zero) precedes sorted 48-byte records:
`vec4<u32>` stable logical material ID / region ID / reserved / reserved;
`vec4<f32>` exterior IOR / interior IOR / reserved / reserved;
`vec4<f32>` three nonnegative absorption coefficients in m^-1 / reserved.
An absent ID or unsupported terminal is not an opaque fallback. Pack/read
reject duplicate identities, bad version/length/reserved words, NaN and
unrepresentable coefficient values. The native producer/visibility provider
must independently prove the first opaque bed hit inside the admitted region;
merely writing `FirstOpaqueBed` in a sidecar is not a geometry receipt.

`gpu::OPTICAL_BOUNDARY_V1` is one opt-in WGSL source helper for the same
smooth interface crossings and power law, requiring a named same-region
first opaque terminal and validating unit directions, finite parameters,
positive chord and f32 endpoint alignment. It is intentionally not appended
into the ordinary opaque `MODULES` configuration: that would silently
misclassify water whenever the existing first-hit path cannot see through it.
The optical frame caller must explicitly link the helper and supply real
geometry receipts. The helper has no bindings; the shared canary uses 128-byte
inputs and 48-byte outputs (Naga independently verified all member offsets).

Actual qualification on 29 December 2026:

- Two ABI/terminal Rust tests pass (2/2); with prior actual contract/interval
  tests, 5 targeted tests total. The cumulative source input/output hashes
  and geometry receipt are unchanged.
- Naga 31.0.1 parses and validates the real helper and its shared compute
  entry point, checks host/WGSL struct spans and offsets, and validates
  concatenation with the exact native `shade`, `back`, `shine`, `stand_cast`,
  and `burn` programs. The existing programs do **not** call the helper yet;
  successful linking is not proof of optical visibility/transport.
- The f32 **CPU canary** over the three actual f64 source-ray paths has maximum
  chord error 1.828031670e-6 m, reflection power error 6.725189883e-8, per-channel
  power error 2.075584976e-7, and direction error 5.818328108e-8.
  This is CPU arithmetic parity, not a GPU execution receipt.
- A real WebGPU compute runner is prepared (`nadir-optical-boundary-webgpu.mjs`),
  syntax checked but **not dispatched** here. It uses the exact same WGSL
  helper/canary as Naga. It requires an identified non-software adapter by
  default, three actual candidate paths and nine unknown/invalid terminals
  including wrong region, absent material, off-axis endpoint, another
  interface, total internal reflection; it records exact shader SHA and
  output power/chord/energy errors. No image or runtime admission is implied.

```sh
# Actual source snapshot and previous source.json / optical-witness.json are
# generated by the commands above. CPU sidecar and WGSL qualification:
rustc --edition 2024 --test crates/clusters/src/optical_boundary.rs -o /tmp/optical-boundary-tests
/tmp/optical-boundary-tests
cargo run --locked --manifest-path experimental/native-optical-boundary-qualification/Cargo.toml -- \
  <run>/native-source/source.json <run>/optical-witness.json
# Hardware WebGPU compute gate (optional software explicitly diagnostic only):
cd web
npm ci --no-audit --no-fund
CHROMIUM_BIN=<verified Chromium executable> node test/nadir-optical-boundary-webgpu.mjs \
  <run>/native-source/source.json <run>/optical-witness.json <run>/optical-gpu.json
```

A true full native rendered result still needs a geometry-driven multi-hit
path sharing the same admitted medium region across primary visibility,
reflection/refraction, opaque occlusion, shadows and indirect rays. A scene
which lacks this path must continue to refuse admission rather than display
an opaque colored surface, apply refraction to primary depth, or use a
screen-space fake water plane. `opticalAdmission:false` remains the gate.
