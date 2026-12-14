# Static mesh authoring

A scene references approved GLB assets by ID. Keep the editable mesh outside
the scene, and keep the collider independent of visual density and revision.
This is the engine-side implementation of the static path in #209.

## Edit, cook, admit, attach

1. **Edit off the render loop.** Rust hosts use `this-3d-mesh-edit`. Browser
   hosts can build the same implementation to WASM and call `editMesh` with
   UTF-8 bytes from a Worker. Each call accepts a version-1 JSON request with
   `mesh: {positions, faces}` and `operation`. Faces are CCW triples of
   zero-based position indices, with optional per-corner `uv` and numeric
   `material` slot. Coordinates are metres, Y up. Ops:
   - `{"kind":"inspect"}`: validate and return vertex/triangle counts.
   - `{"kind":"subdivide","levels":1}`: four triangles per source triangle,
     preserving geometry and winding with one midpoint per topological edge.
   - `{"kind":"subdivide_loop","levels":1,"creases":[[0,1]]}`: smooth
     triangle geometry using [Loop’s subdivision stencils](https://www.microsoft.com/en-us/research/publication/smooth-subdivision-surfaces-based-on-triangles/).
     Open boundaries and declared creases use sharp geometric stencils; a
     vertex incident to three or more sharp edges stays in place. UVs remain
     linearly refined per face corner, including across UV seams. Returns
     `{mesh, creases}` with the refined **explicit** edges so a second edit
     can retain their constraints. This does not assign hard shading normals.
   - `{"kind":"sculpt","center":[0,0,0],"radius":1,"displacement":[0,.5,0]}`:
     local displacement with smooth falloff. It preserves topology and refuses
     locally collapsed or flipped faces. It is not a self-intersection solver.
2. **Preview before commit.** Commands return a separate candidate, not an
   in-place edit. Keep the previously accepted revision for undo. The wire
   interface refuses requests above 32 MiB and edits above 240,000 triangles
   or vertices; optional `limits` can only lower those ceilings. Native
   callers may use their own limits subject to hard caps on the Rust side.
3. **Cook in the host.** Use `cookStaticMeshGlb(mesh)` or, for meshes beyond
   a single GLB's limit, `cookStaticMeshGlbParts(mesh)` from the web package.
   The latter makes deterministic face-order partitions, computing face-weighted
   vertex normals before partitioning. The parts share the input's coordinates
   at boundaries. These are GLBs with neutral mapped material slots, not
   recovered source materials. The cook does not publish to the catalog.
4. **Admit bytes explicitly.** Use `createAssetCatalog` with the host's IDs
   for the revision, SHA-256, license and provenance on every part. The same
   function can admit externally authored GLB bytes selected by the host;
   it does not fetch files or URLs. A scene stores only the resulting IDs
   and transforms. Validate the entire candidate (including aggregate
   residency) before attaching. When there are multiple LODs, the host
   supplies separate edited/cooked meshes and uses `createAssetLod` to
   select visibility. Face-order partitions do not imply streaming. Discard
   rejected candidates; keep the existing world and collider.

```sh
cargo run --locked -p this-3d-mesh-edit --bin mesh-edit < request.json > candidate.json
```

```js
import { cookStaticMeshGlbParts } from '@this-rs/3d/mesh-authoring';
import { createAssetCatalog } from '@this-rs/3d/assets';

// For a Loop result, use cookStaticMeshGlbParts(result.mesh, { creases: result.creases }).
const parts = cookStaticMeshGlbParts(candidate);
const records = await Promise.all(parts.map(async (bytes, i) => {
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  return { id: `panel-${revision}-${i}`, bytes, sha256, license, provenance };
}));
const assetCatalog = await createAssetCatalog(records);
const nodes = records.map(({ id }) => ({ id, asset: id }));
```

Use a host-selected `revision` compatible with the catalog ID grammar. For
repeat placement and LODs, use a stable visual parent in the scene consumer;
the geometry may be replaced without recreating the world.

## Reproduce

```sh
cargo test --locked -p this-3d-mesh-edit
npm ci --prefix web --ignore-scripts
node --test web/test/mesh-asset.test.mjs
# Requires the wasm32-unknown-unknown target and wasm-bindgen-cli 0.2.130.
bash scripts/build-mesh-authoring.sh
cargo build --locked -p this-3d-mesh-edit --bin mesh-edit
node scripts/check-mesh-loop-parity.mjs
CHROME_PATH=/path/to/chrome node web/scripts/mesh-authoring-browser.cjs
```

The browser witness refines 3,200 triangles into 204,800, applies a 0.95 m
relief, cooks six GLBs and displays 204,800, 51,200 and 3,200 triangles as
three visual detail levels. A dynamic probe is checked against an unedited
world; it must still rest on the declared collider, not the sculpted mesh.
The test uses WebGL pixel readback, not a GPU throughput benchmark.

## Deliberate limits

The optional cook crease list splits render-normal fans along the specified edges
before UV/material packing and partitioning. It uses the indices of the mesh
being cooked; use Loop’s refined crease list after subdivision. A terminating
crease does not split a vertex if its fan remains connected around the other
side. The authored mesh, colliders and runtime remain unchanged.

No angle-based crease detection, topology-changing brush, arbitrary model-to-editable mesh
conversion, skinned/morphed retopology, runtime streaming, or Leptos render
parity is implied. The Rust kernel and WASM binding share code, and Three.js
is the exercised renderer. The host (e.g. this-game) owns the persistent
asset registry, camera-driven policy, permission to read source files, and
any this-harness tools or approval UI. This does not install those tools in
an application.
