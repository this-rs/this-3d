# Opt-in spectral CPU witnesses

The `spectral` feature is not enabled by default. Its analytic public entry point
admits explicit wavelength-grid bindings and uses ordinary SceneV2 geometry and
source visibility. Mesh admission, source-ordinal routing and layered carbonate
experiments are test-only. They do not establish a general spectral mesh API,
measured directional BRDF, birefringence, diffuse interreflection or a full GI
renderer.

## Embedded tests

```
cargo test --locked -p this-3d-optics --features spectral --lib spectral
```

The embedded suite contains 12 tests; three export witnesses require the exact
external fixtures described below. The source-ordinal witness belongs to the
static-assets module, not the `spectral` filter. All four external witnesses
are marked ignored so ordinary CI cannot silently substitute a fixture or fail
on an absent data pack. Run them explicitly; ignored is not passed.

## Exact external replay

Store the following source files in local, separate directories. These are
experimental scene/geometry data, not a required production dependency. Every
witness checks the expected SHA-256, source identifiers, geometry and/or
material profile. Never rewrite a source file to satisfy the witness. The
mutations in tests deliberately verify refusals. Use absolute environment
paths if invoking Cargo from another directory.

| File | SHA-256 |
|---|---|
| `specimens/scene.json` | `1025e43a93ab8df4f77bbda2d7958ba9f872c1dad87192f849d8e5174c3e9032` |
| `specimens/limestone-geometry-only.glb` | `2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de` |
| `specimens/marble-geometry-only.glb` | `be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b` |
| `original/heterogeneous-marble.glb` | `2f356e2020caaa98ee29cf3a27eeffeb83ca46a8a273dca9fb53806af28f2928` |
| `original/heterogeneous-marble-owner.json` | `804b3e8c548a9bd898e2b7f37e4b29250a40b9b73998c9116e3ab23703eedf70` |
| `heterogeneous/heterogeneous-marble-geometry-carrier.glb` | `eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec` |
| `heterogeneous/heterogeneous-marble-geometry-carrier-receipt.json` | `7060f6f27d539cfd11c7592cef98ab4fc05c270629cf440aeb6792b412829c74` |
| `heterogeneous/prior-scene.json` | `915d8c01300cc8b0d14a4f25b3cbd098060905046a032db831400724c2de9856` |
| `heterogeneous/scene.json` (finite softbox added) | `6a7d97fee5bfc5afc706fc4bb48270efb818d117af5dd93d28e542737c842ae4` |
| `heterogeneous/prior-4-rock-spectra.json` | `5280d46c5774db1d51dda56d9db7ece3756550a6e25bcf2801dbe494bd9eee8e` |
| `heterogeneous/constituents-spectra.json` | `7f2ed19f303e6e0ca8c99b11852abdacaf5b9adcf9a17fd16f7cbe4417f7273d` |
| `heterogeneous/layer-oracle-receipt.json` | `ba849cae34a18da5d1a4aba8d6705da92bd7ecccc5055d6f34a244d017a3a69a` |

Use a new empty directory for exports. Set `FIXTURES` to the root containing
`specimens`, `original` and `heterogeneous`; set `OUT` to the output directory.

```sh
export HETERO_ORIGINAL_GLB="$FIXTURES/original/heterogeneous-marble.glb"
export HETERO_ORIGINAL_OWNER="$FIXTURES/original/heterogeneous-marble-owner.json"
export HETERO_CANONICAL_GLB="$FIXTURES/heterogeneous/heterogeneous-marble-geometry-carrier.glb"
export HETERO_CANONICAL_RECEIPT="$FIXTURES/heterogeneous/heterogeneous-marble-geometry-carrier-receipt.json"
export HETERO_NATIVE_ORDINAL_OUTPUT="$OUT/native-ordinal.json"
cargo test --locked -p this-3d-optics --features spectral --lib actual_heterogeneous_geometry_carrier_retains_all_native_leaf_ordinals -- --ignored --nocapture
# Generated ordinal receipt must match SHA ce156b75de02f895572968f7341ff271d6238c86afdab636d00bcf8b14eb351e.
export USGS_MESH_SCENE_PATH="$FIXTURES/specimens/scene.json"
export USGS_LIMESTONE_GLB="$FIXTURES/specimens/limestone-geometry-only.glb"
export USGS_MARBLE_GLB="$FIXTURES/specimens/marble-geometry-only.glb"
export USGS_MESH_RAW_OUTPUT="$OUT/mesh.json"
cargo test --locked -p this-3d-optics --features spectral --lib export_exact_usgs_mesh_scene_for_gpu -- --ignored --nocapture
export HETERO_NATIVE_ORDINAL_RECEIPT="$OUT/native-ordinal.json"
export HETERO_PRIOR_SPECTRA="$FIXTURES/heterogeneous/prior-4-rock-spectra.json"
export HETERO_NEW_SPECTRA="$FIXTURES/heterogeneous/constituents-spectra.json"
export HETERO_PHASE_SCENE="$FIXTURES/heterogeneous/prior-scene.json"
export HETERO_PHASE_RAW_OUTPUT="$OUT/phase.json"
cargo test --locked -p this-3d-optics --features spectral --lib export_native_heterogeneous_measured_phase_studio -- --ignored --nocapture
export HETERO_ORIGINAL_PHASE_SCENE="$HETERO_PHASE_SCENE"
export HETERO_PHASE_SCENE="$FIXTURES/heterogeneous/scene.json"
export HETERO_LAYER_MODEL_RECEIPT="$FIXTURES/heterogeneous/layer-oracle-receipt.json"
export HETERO_LAYER_MATTE_OUTPUT="$OUT/matte.json"
export HETERO_LAYER_POLISHED_OUTPUT="$OUT/polished.json"
export HETERO_LAYER_SAWN_OUTPUT="$OUT/sawn.json"
cargo test --locked -p this-3d-optics --features spectral --lib export_native_heterogeneous_layered_studio -- --ignored --nocapture
```

Source material observations in the tests retain USGS sample identifiers and
exact source/interpolation provenance. Geometry carrier normals are derived,
not measured; the original single closed body's ordered corner values and
per-face source identity are preserved. Layered GGX slopes and scalar refractive
indices are explicit hypotheses. Source reflectance budgets are not measured
substrate-separated reflectance. No RGB pigment is inferred.

### Native typed measured capture and microrelief fixture

The same exact HETERO_* inputs as the layered studio above can request a
test-only typed transport packet instead of rendering a new CPU frame:
set `HETERO_TYPED_CAPTURE_ONLY` to an output file. The test validates the
actual catalogue digest, exact source and native leaf mapping, explicit
phase tables and six refusal controls before writing. Production
`prepare_analytic_gpu` still refuses the specimen mesh. The external
native GPU bank is not silently generated or certified by this test.

For the microrelief fixture, all input bytes are externally supplied with
the exact digests checked in the source. Material identity and measured
spectra do not imply measured shape or actual layered BRDF. There is one
closed carrier per geometry; the generated microrelief does not attach
separate open planes.

```sh
export MICRO_SOURCE_GLB=.../microrelief-refinement.glb
export MICRO_SOURCE_OWNER=.../microrelief-refinement-owners.json
export MICRO_CANONICAL_GLB=.../microrelief-geometry-carrier.glb
export MICRO_CANONICAL_RECEIPT=.../microrelief-geometry-carrier-receipt.json
export MICRO_ORIGINAL_GLB=.../heterogeneous-marble.glb
export MICRO_ORIGINAL_OWNER=.../heterogeneous-marble-owner.json
export MICRO_NATIVE_ORDINAL_OUTPUT=.../microrelief-native-ordinal.json
cargo test --locked -p this-3d-optics --features spectral --lib actual_microrelief_geometry_carrier_retains_all_native_leaf_ordinals_and_normals -- --ignored --nocapture

export MICRO_CLOSE_SCENE=.../close-scene.json
export HETERO_PHASE_SCENE=.../scene-layered-softbox.json
export HETERO_PRIOR_SPECTRA=.../prior-4-rock-spectra.json
export HETERO_NEW_SPECTRA=.../constituents-spectra.json
export HETERO_LAYER_MODEL_RECEIPT=.../layer-oracle-receipt.json
export MICRO_BASE_CARRIER=.../heterogeneous-marble-geometry-carrier.glb
export MICRO_BASE_MAP=.../heterogeneous-native-ordinal-receipt.json
export MICRO_BASE_RECEIPT=.../heterogeneous-marble-geometry-carrier-receipt.json
export MICRO_NATIVE_ORDINAL_RECEIPT="$MICRO_NATIVE_ORDINAL_OUTPUT"
export MICRO_CLOSE_BASE_OUTPUT=.../base.json
export MICRO_CLOSE_REFINED_OUTPUT=.../refined.json
cargo test --locked -p this-3d-optics --features spectral --lib export_native_heterogeneous_microrelief_closeup -- --ignored --nocapture
```

Actual native close-up source SHA256
9d3e9b4105f997ee3c9e127fe10099bdc11d6c4e933f5a044eef9830a92989f6.
Carrier/ordinal SHA256 checks are embedded in the fixture; the refined native
ordinal receipt is
1cf9f71d42e31539717c2175a4a70b3811c77bf8007afeac8fd31c49f59c3304.
The external-input tests are ignored by normal runs with reason, and are only
counted as passed when executed with `--ignored` and their exact inputs.
