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
validator used by this-game), with these exceptions, each tracked in the corpus
with a `gap` entry:

| Web accepts | Optics |
| --- | --- |
| `camera.kind: "orthographic"` | refused: no orthographic projection in the tracer |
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

The tracer is analytic; it samples no image. Fields are validated exactly like
the web schema, then approximated:

| Field | Tracer |
| --- | --- |
| `capsule` | cylinder with the same volume (height `2*halfHeight + 4*radius/3`) |
| `arrow` | its shaft: cylinder of `radius` and `length` (no head) |
| inline `mesh` | its local axis-aligned bounding box |
| `instances` | one object per instance (total at most 4096 objects, 256 nodes + instances) |
| any `*Texture` | mean of the texture (`solid`: `colorA`; others: mid-mix of `colorA`/`colorB`) multiplied into base colour, emission, roughness (G) or metallic (B). `normalTexture` is ignored |
| `clearcoat`, `sheen*`, `mapping`, `vertexColors`, `normalScale` | ignored |
| `opacity`, `alphaCutoff`, `alphaMode`, `cutout` | ignored; surfaces stay opaque |

The WebGL optics path still accepts at most 24 visible objects and refuses
larger scenes with an explicit error. `captureOpticsScene` refuses textures,
parents and instanced meshes, as before.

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
