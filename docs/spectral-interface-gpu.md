# Spectral interface GPU witness (opt-in)

The current ordinary clusters renderer stores RGB material data and accumulates
RGB in the shared WGSL. The optics GPU adapter produces a GLSL fragment shader
and scene textures for WebGL; neither is a per-wavelength optical transport
renderer. Do not equate either with the experimental CPU sampled spectral tracer.

This witness uses the same scene-material data as the CPU spectral daylight
reference (scene SHA256 912e8542f9a9e26fe457b6e2ee80a9605569fb26eca2445773b7535512bac45c):
N-BK7 dispersion, Rakić aluminium n/k interpolation and the CIE 1931 2° and
D65 trapezoidal quadrature of 21 nodes, 380–780 nm, step 20 nm. Source provenance,
including official observer and illuminant hashes and compiled Rust oracle
hash, is recorded in the fixed fixture. The input regime is restricted to the
explicit f32 pilot domain; invalid values are refused, not clipped to a
different physical model. Synthetic absorption/extinction cases are labelled;
extinction removal is not called deposition. No polarization phase or
interference is claimed.

One GPU work item evaluates each band of a supplied local optical interface.
A separate compute dispatch accumulates the CIE XYZ contribution over exactly
that band's supplied source weight. Dielectric Fresnel/Snell and total internal
reflection are exact power laws; the conductor uses the passive complex root
and separates s/p reflectances. A rough conductor uses the CPU single-scatter
separable GGX direct BRDF (per steradian, not normalized power), not an RGB
roughness tint. The power ledger in a rough record describes its smooth local
boundary only; the BRDF is a distinct directional quantity. No full rough
multiple-scattering or geometry traversal is inferred.

Run the shared shader against the fixed CPU oracle:

```sh
node web/scripts/spectral-interface-probe.mjs spectral-gpu
(cd crates/clusters-gpu && cargo run --release --locked --example spectral_interface_probe -- ../../spectral-gpu)
```

The existing manual Graphics processor workflow accepts `only: spectral` and
records raw readbacks/receipts for both hosts. There is no software fallback in
these witnesses; the scene GPU renderer is not modified. The supplied probe
runs on local boundary inputs, not actual scene ray intersections; its
resource and output tests do not attest a photo.

## Next transport stage, shared geometry rather than a second scene

Make the exact CPU scene admission/BVH/primitive and triangle IDs available to
a shared WGSL geometry provider with nearest-hit ownership and metric chord.
The existing clusters near-room intersection machinery is an opaque,
potentially coarse acceleration path; it cannot establish every dielectric
crossing. The existing smooth optical-boundary helper requires an actual
first terminal hit and matching region. Keep these conditions, and do not
infer a chord from primary depth, material identity, or an arbitrary thickness.

Use one scalar path state per ray/wavelength and a versioned material/region
table referencing admitted n/k/absorption rows (not expanding the existing
64-byte RGB material into guessed colours). Share geometric BVH and ray
scheduling, evaluate actual direct-area visibility and rough facets, resolve
reflection/transmission separately including refraction-dependent geometry.
Keep spectral power scalar until CIE reduction. Tile/batch the rays to bound
storage; 4K × 21 bands × 64 bytes would otherwise require over 11 GB just for
one path-state array. Reuse CPU and GPU exact scene, fixed camera, source
weights, spatial/facet samples and geometry admission. Qualify per-hit
identity/region/chord, per-band energy and geometry, final linear XYZ and
independently reviewed image against the actual sampled CPU reference. Only
then benchmark GPU timings and integrate the photographic quality path.

## Actual analytic scene transport witness

The next opt-in module uses the same admitted 20-object CPU SceneV2 studio
(source SHA256 d2890bf1cd5a5d1cdcd66b8db26c455fdbbf7d3e433ca177f486a87d7d97b395),
not a reconstructed opaque buffer. The fixture contains actual CPU-exported
local/world transform, half extents, shape, owner, optical law, roughness and
emission labels, plus actual CPU linear XYZ, primary IDs and depths. It is
pinned to the physical source and the CPU export by hashes; another scene
cannot masquerade as this witness. Spheres/boxes use the actual native
analytic intersection equations and nearest owner; glass must cross the same
closed owner, yielding a metric exit chord; invalid paths are refused. The
CPU fixed 13-bounce bound, cutoff, black surroundings, 16 visible-normal
facet samples and 21 D65 bands are carried into WGSL. A separate GPU reduction
produces linear XYZ pixels. The f32 self-intersection threshold excludes
only the previous owner below 10 μm, independent of other owners. This is
not an arbitrary SceneV2 transport API: it admits only this exported
analytic scene with prescribed emissive surfaces, not Lambertian area
integration, scattering, arbitrary meshes, layered dielectrics or textures.

```sh
node web/scripts/spectral-scene-probe.mjs spectral-gpu/scene
```

Actual Apple Metal 3 WebGPU nonfallback: at 64×36, all 2,304 primary IDs
match, no refusals; max camera-forward depth difference 5.245 μm, raw XYZ
max difference 1.865e-6 and RMS 5.815e-8, and 2,730 glass ray-band exit
chords independently match the analytic sphere oracle to 1.144 μm. All
6,912 display sRGB channels equal. This is actual GPU-rendered image
evidence at 64×36, not a 4K or whole material suite photorealism claim.
The native Rust host is still to be qualified for the scene traversal.

One actual matched small-scene run took 35.3 ms WebGPU host submission and
GPU readback, versus native Rust 264.777 ms uncached / 240.090 ms after an
independent CPU transport cache, package dev opt-level 2, not release.
Input allocation/upload was not included in that scene timing; shader
pipeline compilation for all four entry points was 346 ms. This is not a
general GPU speedup. Local spectral 210 / 6,720 / 53,760 record batches
were independently measured with 2 GPU warmups + 4 measured repetitions.
CPU medians 0.055667 / 1.915750 / 15.632083 ms; GPU host
dispatch+readback medians 1.25 / 0.9 / 1.4 ms, separate upload/allocation
0.6 / 1 / 2.1 ms. The GPU emits more diagnostic fields (24 f32 per
record versus CPU 13 f64s); this is the same optical cases, not a
bit-identical memory workload. The adapter supported timestamp-query,
but timings vary. A production release CPU comparison and an HD/4K
matched scene remain required.

## Qualified native typed transport and finite diffuse witness

The opt-in Rust `spectral::image::capture::prepare_analytic_gpu` shares the
ordinary SceneV2 admission, exact optical bindings and quadrature validation.
No RGB interpretation, default profile switch, environment proxy or partial
CLUS result is admitted. Width/height are explicitly capped at 4096; unsupported
spatial/facet/area quality refuses rather than reducing samples. The original
CPU viewport limit remains unchanged. The typed packet retains native metric
transforms, independent wavelength/material rows and source SHA. The old
shared optical columns are zero for table-only packets; the cached spectral
shader binds the per-owner table and validates every law. Only the dielectric
law carries a compensated eta-low word; the qualified conductor uses f32 n,k.

The existing native example exports an explicitly requested typed packet via
`THIS_TYPED_CAPTURE_EXPORT=1`. The manual spectral CI runs the existing
interface/scene witnesses, native typed packet replay and finite diffuse
witness; failures are not suppressed.

```sh
f=crates/optics/tests/fixtures/spectral-typed
mkdir -p spectral-gpu
THIS_TYPED_CAPTURE_EXPORT=1 cargo run --release --locked -p this-3d-optics --features spectral --example spectral_daylight -- "$f/spectral-lit-studio-final.json" "$f/cie.csv" "$f/d65.csv" 64 36 spectral-gpu/native-packet.json 32 32 1 20
node web/scripts/spectral-typed-capture-probe.mjs spectral-gpu/typed spectral-gpu/native-packet.json
cargo test --locked -p this-3d-optics --features spectral --lib spectral::image::indirect_diffuse_witness_tests
node web/scripts/spectral-bounce-probe.mjs spectral-gpu/bounce
```

Actual Apple Metal3 nonfallback reference, source SHA 912e8542… and independent
CPU native XYZ 0aafabece…: all 2304 owners and depths exact, raw max XYZ error
3.00307e-6 (gate 1e-5), no refusal. Five negative controls refused every
pixel; restored packet byte-equivalent GPU output. The first exporter
correctly failed admission because it supplied a nonzero conductor residual;
the export was corrected, not the guard.

A test-only measured specimen scope admits the exact canonical carbonate
carrier (eeabacb5…, 52,192 source triangles), validates its catalogue
digest, native leaf/order, canonical and source ordinal and exact phase
ID, and binds separate per-band material rows, no uniform fallback.
Its exact native material/camera rows and independent native-equivalent
geometry bank replayed all 2304 pixels; all 926 mesh hits matched the source
and phase, raw max XYZ error 3.48407e-6. All 18,432 readback floats matched the
prior qualified GPU output. Actual native large GPU bank export and arbitrary
mesh/layered/GI production admission remain unqualified. The four named USGS
observations represent specimen reflectance, not measured layered BRDF,
substrate separation, isotropic eta or spatial morphology.

The bounded one-bounce fixture is separate and test-only; the same native
geometry first-hit/source visibility and metric area quadrature are used on
two matte planes and an actual finite emitter (256 x 256 midpoint pairs).
GPU compares 15 raw scalar cases against actual native CPU reference, including
a real blocker, dark reflector and unchanged direct term. Native and GPU agree
within 1.3e-8 direct and 4.7e-10 bounce, no RGB approximation; no general GI.

Macro close-up diagnostic, source SHA 9d3e9b41…: base 52,192 versus refined
155,212 actual closed source triangles, same authored object transform,
camera and lights, same four measured-spectrum phase slots (21 wavelength
samples per phase) and residual alpha .06 hypothesis; no normal-map or
extra roughness. Native verified all corners under exact source-to-world
affine; both 64x36 GPU gates exact owner/depth and source/leaf/phase/parent
identities, max XYZ error 2.71e-6. At 1920x1080 both 2,073,600 samples admitted;
base 3.589s, refined 10.231s host dispatch/readback. Raw SHA f0c072a0… and
bc876a08… respectively; 11,639 changed Y by >.01, max actual depth variation
25.42 micrometres. Eleven changed phase pixels were independently verified
against the two source GLBs, all 22 slot matches, max depth error 2.31e-10m.
This is a geometry/optical proof, not a convincing photo nor measured marble
surface morphology. Full native GI, textured/material transport, photoreal
quality and actual room integration remain required before any default change.
