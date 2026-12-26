# SceneV2 materials, hierarchy and instancing

One table describes the vocabulary that the web schema and the Rust optics
parser accept: `crates/optics/src/scene-table.json`. It holds the field lists
(node, instance, mesh, texture, procedural, material), limits, material ranges,
enums, primitive dimensions and procedural texture parameters.

- Rust reads it with `include_str!` (`scene_material.rs`, `scene_graph.rs`).
- JS reads `web/src/scene-table.js`, generated from it by
  `node web/scripts/gen-scene-table.mjs`. `web/test/scene-parity.test.mjs`
  fails when the generated file is stale. `SCENE_PRIMITIVE_FIELDS` is derived
  from the same table.
- Rules that are logic rather than data (alpha, transmission, texture/uv
  coupling, depth) exist in both languages. They are pinned by one corpus,
  `crates/optics/tests/fixtures/scene-parity.json` (documents with the expected
  verdict for each side), loaded by `web/test/scene-parity.test.mjs` and
  `crates/optics/tests/scene_parity.rs`.

## Parity and its documented gaps

A document the web schema accepts is accepted by `this-3d-optics` (the
validator used by this-game), with one exception. The corpus would mark any
other disagreement with a `gap` entry; it has none. Both camera projections
are rendered by both sides: see [scene-camera.md](scene-camera.md).

| Web accepts | Optics |
| --- | --- |
| catalog `asset` nodes | refused: they need a host asset catalog (web refuses them too without one) |

## Hierarchy

`parent` may name any node (declared before or after, at most 32 ancestors, no
cycle). In optics the world transform is parent matrix x local matrix, then
decomposed into scale, rotation and translation because the tracer stores
analytic solids as centre, rotation and half extents. Exact when the parent
scale is uniform or the child is not rotated relative to the parent; a
non-uniformly scaled parent with a rotated child shears in Three.js, and the
tracer keeps the column lengths and orthonormalised axes. A hidden ancestor
hides its subtree in both renderers.

## What the tracer does with each field

Fields are validated exactly like the web schema, then traced, approximated, or left
out. What is left out is not silent: see
[Accepted but not rendered](#accepted-but-not-rendered). What is traced is the picture
that Three draws, to a byte: see [same-picture.md](same-picture.md).

| Field | Tracer |
| --- | --- |
| `box`, `sphere`, `cylinder`, `capsule`, `plane`, `quad`, `arrow` | the exact surface, scaled and turned like the node: see [scene-primitives.md](scene-primitives.md) |
| inline `mesh` | its triangles: see [Triangle meshes](#triangle-meshes) |
| `baseColor`, `metallic`, `roughness`, `ior`, `emissive` | the law of the Three material, to a byte on flat surfaces: see [render-contract.md](render-contract.md#matter-and-light). A metal also mirrors the scene, dimmed by `(1 − roughness)²` |
| `transmission` | the ray through both faces, with absorption along its real path; lamps show in the glass. Rougher than 0.045, through sixteen facets of each face: see [clear-bodies.md](clear-bodies.md) |
| `shadow.caustics` | the light of that lamp, followed through the clear nodes that cast and gathered on what receives |
| `instances` | one object per instance (total at most 4096 objects, 256 nodes + instances); the instances of a mesh share one hierarchy |
| `spot`, `hemisphere` lights | traced with the defaults and falloff of the Three.js lights (cone with smooth-step penumbra; sky to ground by `0.5 * normal.y + 0.5`, diffuse only). No shadow, as in the format |
| `opacity` | the surface colour is blended with what lies straight behind it, unrefracted, like alpha blending. Shadows stay full, as with a shadow map. Without `alphaMode`, a surface whose `opacity` is under its `alphaCutoff` is not drawn |
| any `*Texture`, `normalScale` | the nearest texel, of the same 128 × 128 bytes as in the page, multiplied into base colour, emission, roughness (G) or metallic (B); a relief leans the surface that lamps light, not the way a ray is mirrored where it would look away from it |
| `mapping: "triplanar"`, `mappingScale`, `vertexColors` | by the place in the object, as the shader of the page; the colours of the corners across each triangle |
| `cutout`, `alphaMode`, `alphaCutoff` | a hole is not there for any ray, those to a lamp included; `blend` shows what is straight behind |
| `clearcoat`, `sheen` and what they say of them | a second interface over the first, without the relief; fibres that catch light at a slant |
| `environment.*` | the picture that Three draws, to a byte: skies, fogs, tones, the light of a sky; see [same-picture.md](same-picture.md#air) |
| `post.*` | each finish by the law of the page, once the picture is drawn; a `grain` is of the moment that `Renderer::set_time` says; see [same-picture.md](same-picture.md#what-comes-after) |
| `effects` | light over what is behind it, by the law of the page, in mirrors and through glass too, at the moment that `Renderer::set_time` says; a trail is along where its node was in the pictures before; see [scene-effects.md](scene-effects.md#what-an-effect-is). The `text` of a sign is not rendered; reported |
| `castsShadow`, `shadowExtent`, `shadow.softness`, `shadow.mapSize` | shadows in the box of the lamp, sharp or with an edge as wide as a map of that size would have; see [same-picture.md](same-picture.md#the-shadow-of-the-lamp). With `shadow.caustics` a `softness` is not rendered; reported |
| `label` | not rendered; reported |
| `shadow.bias`, `shadow.cascades`, `thickness` | no effect and no report: settings of a shadow map, or of an approximation the tracer does not need (it measures the real path in glass) |

The WebGL path (`Backend::RustGpu`, `mountGpuOptics`) draws all of the above by the same
law, written in a shader: any number of solids, meshes, textures, clear bodies one in
another, skies, fogs and effects, to a byte ([same-picture.md](same-picture.md#by-the-law-of-rays)).
It refuses one thing that the tracer draws, rather than drawing it otherwise:
`shadow.caustics` (`WebGL optics does not gather the light of clear bodies
(shadow.caustics); use the CPU tracer`). `GpuScene::unrendered()` is the tracer's list.
`captureOpticsScene` reads spheres, boxes, cylinders, capsules, planes and quads
back from a live Three scene; it refuses arrows, textures, parents, effects and
instanced meshes.

## Triangle meshes

A `mesh` node is traced triangle by triangle, on the CPU, natively and in
WebAssembly, with the same bits on both (the build and the traversal use only
`+ - * /`, `sqrt` and comparisons; CI compares an image digest).

- **Geometry.** `positions` and `indices`, under the node transform and each
  instance transform. `winding: "cw"` swaps the front face; the default is
  counter-clockwise, as in Three.js.
- **Sides.** A single-sided opaque material shows front faces only and its back
  faces neither hide nor shadow anything, like the analytic plane.
  `doubleSided` shows both.
- **Shading.** With `normals`, they are interpolated. Without, the tracer uses
  the area-weighted vertex normals of the indexed surface, which is what
  `computeVertexNormals` gives the browser: shared vertices shade smooth, split
  vertices shade flat. Sides, offsets and refraction entry use the geometric
  normal. A face that looks away from the lamp that casts shadows is not in its own
  shade: light fades out round a coarse smooth mesh as its normals say.
- **Shadows, mirrors, glass.** Meshes cast and receive shadows, reflect and are
  reflected like the solids. A transmissive material needs an inside: the mesh
  must be closed (every edge shared by two faces that traverse it in opposite
  directions; vertices at the same position count as one) with faces looking
  outwards, otherwise the scene is refused with `use a closed solid for a
  transmissive material: the mesh is open or its faces look inwards`.
  Absorption follows the real path inside, also where the mesh is not convex.
- **Guides.** Depth, identity and motion are filled as for a solid. A mesh
  whose arrays change between two frames resets its temporal history.
- **Degenerate input.** An index out of range or a fractional index is refused
  (`mesh.indices: ...`). A triangle without area is left out and counted in the
  unrendered report; a mesh with no other triangle is refused (`mesh.indices:
  no triangle with a nonzero area`).
- **Acceleration.** One bounding-volume hierarchy per distinct set of arrays
  (binned surface-area heuristic, leaves of at most four triangles, watertight
  ray/triangle test). It is built in the unit frame of the mesh bounds, so
  every instance and transform reuses it. A `Renderer` or `ColorRenderer`
  keeps the hierarchies of the last scene it admitted: a mesh still present in
  the next frame is not rebuilt. Two nodes with equal arrays share one.
- **Bounds.** Those of the format: 65 536 vertices and 131 072 triangles per
  mesh, 900 000 numbers of geometry per scene, and 512 KiB of document, which
  in practice allows about 20 000 distinct triangles per scene (instances
  multiply them without growing the document).

Measured on the reference scene of `crates/optics/tests/support/mesh_reference.rs`
(16 928-triangle relief casting and receiving shadows, a 320-triangle rock
instanced 64 times, a glass and a mirror twin: 38 048 traced triangles, 387 KiB
of document; one directional shadow light, one point light, one sample per
pixel), Apple M4 Max, one thread:

| | native (release) | WebAssembly (Node 24) |
| --- | --- | --- |
| first frame at 1x1: parse and build both hierarchies | 4.9 ms | 7.2 ms |
| later frame at 1x1: parse, hierarchies reused | 1.1 ms | 1.9 ms |
| hierarchy build alone | 3.8 ms | 5.3 ms |
| 320x180 frame | 41 ms | 52 ms |
| 1280x720 frame | 566 ms | 713 ms |
| same stage with a plane and 66 spheres, 320x180 / 1280x720 | 12.7 ms / 201 ms | not measured |

So this scene costs about three times its analytic twin. The document is
parsed on every frame; through `createOpticsRenderer`, schema validation and
`JSON.stringify` add about 3 ms per frame for this document. CI guards these
budgets (`tests/mesh_budget.rs` in release, `web/scripts/optics-mesh-budget.mjs`
on the WebAssembly build, each failing beyond four times its target) and the
equality of the native and WebAssembly image digests.

## Accepted but not rendered

The format is shared with the Three.js renderer, and the tracer draws a subset
of it. Every authored field that changes the reference image but not the traced
one is named in a report the host can read:

- Rust: `this_3d_optics::unrendered(source)`, `Renderer::unrendered()`,
  `ColorRenderer::unrendered()`, and `gpu::GpuScene::unrendered()` for the
  WebGL path;
- WebAssembly: `optics_unrendered()` / `optics_unrendered_len()`;
- JavaScript: `renderer.unrendered()` on the object `createOpticsRenderer` returns,
  and `unrenderedByGpuOptics(scene)` from `@this-rs/3d/optics/gpu`.

Each entry is one `path: reason` string, for example
`effects[0].text: accepted by the format, not rendered by this path` or
`nodes.pill.label: accepted by the format, not rendered by this path`. An empty
list means the traced image misses nothing the document asked for. A host can
show the list, or keep the Three.js path for a scene whose list is not empty.

| Reported entry | When |
| --- | --- |
| `effects[i].text` | a sign with letters, which are a picture that only a page has |
| `lights[i].shadow.softness` | positive, with `caustics`: the light that clear bodies gather has a sharp edge |
| `nodes.<id>.label` | present |
| `nodes.<id>.mesh` | triangles without area were left out |

## Materials

New fields, in both schemas and in the Three renderer (`web/src/scene-material.js`):

- `clearcoat`, `clearcoatRoughness` (0..1; roughness needs clearcoat > 0).
- `sheen`, `sheenColor`, `sheenRoughness` (colour and roughness need sheen > 0).
- `baseColorTexture`, `emissiveTexture` (sRGB), `normalTexture` (tangent-space
  normals derived from the texture field, `normalScale` 0..8), `roughnessTexture`
  (channel G) and `metallicTexture` (channel B), which multiply `roughness` and
  `metallic`.
- `mapping: "uv" | "triplanar"` and `mappingScale` (0.01..64, default 1, tiles
  per object-space metre). Triplanar projects along the object axes blended by
  |normal|^4, whiteout-blends normals, needs no uvs, and also lets arrows be
  textured. It is a shader patch (`onBeforeCompile`) that refuses to apply if a
  Three chunk it replaces disappears.
- `vertexColors: true` together with `mesh.colors` (RGB 0..1 per vertex); one
  without the other is refused. Primitives have no colours.
- `alphaMode`: `opaque` (opacity 1, no cutoff), `blend` (opacity, no cutoff),
  `mask` (cutoff > 0, opacity 1). Omitted, `opacity` and `alphaCutoff` keep their
  earlier independent meaning (blend below 1, alpha test above 0, both allowed).
  Transmission requires opaque.

## Procedural textures

`kind: "procedural"` with `type` in `solid checker gradient noise voronoi bricks
stripes dots wood marble`. Each is a scalar field on a 128 px tile mixed from
`colorA` (0) to `colorB` (1). `scale` (integer 1..64, default 8) applies to
every type. Other parameters apply to the types listed in the table and are
refused elsewhere:

| Parameter | Range | Types |
| --- | --- | --- |
| `seed` | integer 0..4294967295 | noise, voronoi, dots, wood, marble |
| `octaves` | integer 1..6 | noise, wood, marble |
| `jitter` | 0..1 | voronoi, dots |
| `mortar` | 0.01..0.45 | bricks |
| `radius` | 0.05..0.5 | dots |
| `angle` | -360..360 | stripes |
| `turbulence` | 0..8 | wood, marble |
| `cutout` | boolean | any: alpha 0 where the field is at least 0.5 |

Generators (`web/src/procedural-texture.js`) are deterministic integer-hash
noise on periodic lattices, so noise-like tiles repeat seamlessly (stripes only
at multiples of 90 degrees). Three textures are built per (definition, usage):
colour (sRGB), data (raw channels) and normal; a definition no material
references is built as colour so it stays owned and measured. checker and
gradient keep their pixels.

The texture limit is raised from 16 to 32: a PBR set uses up to five slots per
material and 64 materials may share them. Cost stays bounded: 128 x 128 RGBA is
64 KiB, and at most 32 definitions x 3 usages are built.

## Declarative instancing

`instances: [{position, rotation, scale}]` on a primitive or mesh node (at most
1024 per node, 4096 per scene, not on catalog assets). Rows are relative to the
node: world = node transform x instance (same field ranges as nodes, all
optional). The node becomes one `InstancedMesh` (`web/src/scene-instances.js`)
whose `count` equals the number of rows; the matrices are written directly
because they are known, whereas `instanceScenery` in `web/src/three.js` batches
already built static meshes. `[]` renders nothing. The instance matrix buffer is
counted in the assembled footprint. Picking registries do not index instances.

### Instance detail and shadows

The default is fixed geometry and a fresh shadow map on every frame. For a
static field of repeated objects, the host can enable both optimizations.

```js
import {mountSceneV2} from '@this-rs/3d/scene-v2';

const view = mountSceneV2(canvas, sceneJson, {
  quality: 'high',
  instanceLod: true,
  shadowUpdates: 'manual',
});
view.resize(1920, 1080, 1);
view.render(0);
view.camera.position.x += 1;
view.camera.lookAt(view.target);
view.render(1); // Reuses the shadow map while caster detail stays the same.
view.dispose();
```

**Geometry.** Each group of instanced spheres, cylinders or capsules uses
one geometry. The largest visible placement sets the group's detail. Object
identity, instance order, transforms and materials stay fixed. A close object
can keep its whole group at full detail. For a wide landscape, group nearby
placements together. A shadow caster also budgets for its size on the
directional map, even outside the camera frustum.

| Estimated diameter in drawing buffer pixels or shadow texels | Sphere segments | Cylinder sides | Capsule sides × segments per cap |
| --- | --- | --- | --- |
| Up to 12 | 12 × 8 | 12 | 12 × 4 |
| Up to 48 | 24 × 16 | 24 | 24 × 8 |
| Up to 192 | 48 × 32 | 48 | 48 × 12 |
| Larger | 128 × 80 | 96 | 64 × 16 |

The `standard` ceiling is the second row, `high` the last. Detail drops
only once the estimated diameter falls 20% below a threshold. A change
can affect silhouettes, highlights and picking at a surface edge. All
levels are built once, counted in `geometryBufferBytes` and released on
disposal. The selection step scans up to one matrix per placement per frame.
With `buildSceneV2` or `buildSceneV2WithAssets`, call
`view.updateInstanceLod(width, height)` after updating the camera projection
and before drawing. Use physical pixels. The method reports whether any
batch changed. Both mount functions do this automatically.

**Shadows.** The `manual` option applies to the directional shadow map.
The first render, context restoration, camera layer changes and changes
of caster detail request a fresh map. Call `view.invalidateShadows()` before
the next render after moving the light, editing a caster, changing visibility
or replacing assets. Keep `'auto'` for animated casters. Ray-traced lighting
has its own shadow calculations.

**Reproduce the comparison.** Run `node web/scripts/instance-lod-browser.mjs --field`
from the repository root with Chromium installed. The test counts triangles
in indexed instanced draws for the [4,096-object field](load-budget.md) at
1920 × 1080, including shadows and excluding the two ground triangles.
On Chromium 156 with SwiftShader and Three.js 0.187.0, fixed high detail
submitted 50,880,512 triangles, adaptive detail submitted 3,366,912, and
the next frame with the shadow map cached submitted 1,683,456. Mean absolute
RGB difference from fixed high was 0.296 on a 0–255 scale for this view.
Reusing the map gave identical pixels to recomputing it at the same detail.
These are geometry and image measurements. Frame times depend on the GPU.
