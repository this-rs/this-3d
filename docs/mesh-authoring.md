# Static mesh authoring

A scene references approved GLB assets by ID. Keep the editable mesh outside
the scene, and keep the collider independent of visual density and revision.
This is the engine-side implementation of the static path in #209.

## Edit, cook, admit, attach

1. **Edit off the render loop.** Rust hosts use `this-3d-mesh-edit`. Browser
   hosts can build the same implementation to WASM and call `editMesh` with
   UTF-8 bytes from a Worker. Each call accepts a version-1 JSON request with
   `mesh: {positions, faces}` and `operation`. Faces are CCW lists of
   zero-based position indices (triangles for the historical operations,
   any polygon for the stack), with optional per-corner `uv` and numeric
   `material` slot. Coordinates are metres, Y up. The same document also
   carries optional `sharp_edges` (`[a, b, sharpness]`), `colors`, `groups`,
   `shapes` (`{name: [dx, dy, dz] for each point}`), `normals` and per-face
   `marks` (see the stack below). A number is read back as it was written, to
   the last bit. Ops:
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
   - `{"kind":"apply_stack","ops":[...],"dry_run":false}`: up to 64 stack
     operations (below), all or nothing, from `mesh` or from a shape when
     `mesh` is omitted. Answers `{dry_run, mesh, journal, stats}`; with
     `dry_run` the whole stack still runs (so it is validated and measured)
     but `mesh` is not returned. A failure names the operation: `ops[3] — …`.
   - `{"kind":"section","axis":"z","at_m":0.45}`: inspect a closed, consistently
     oriented surface without editing it. Returns contours in `loops_m` (XY
     for Z, YZ for X, ZX for Y; closing point omitted), `signed_areas_m2`,
     `algebraic_area_m2` and `perimeter_m`. Outer and hole orientations
     add and subtract; area is algebraic, not union area for nested overlapping
     shells. The bounded query refuses more than 2048 cut segments or 256
     corners in a source face, open or invalid topology, planes within 1 nm of
     a used vertex, and crossing/touching contours. This does not certify
     intersection-freedom elsewhere on the surface.
   - Any stack operation as a single request: `{"kind":"extrude","select":"all","distance":1}`
     answers the polygon document. `{"kind":"operations"}` lists the
     catalogue (name, family, fields, help). For compact tool discovery,
     use `{"kind":"operations","summary":true}` for family counts and the mechanical queries,
     `{"kind":"operations","family":"forme"}` for one family's descriptions,
     or `{"kind":"operations","name":"box"}` for the one operation, including
     its accepted fields. These exact filters are mutually exclusive.
     Unknown filters are errors, never a fallback to the full catalogue.
     For example, the `box` entry omits `select` and `tool`: use `size` on
     `box` directly, and see the separate `boolean` entry for `tool`.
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

## Strokes: several levels at once, a way back and a journal

`createSculpt` (`@this-rs/3d/sculpt`) keeps a figure that is edited by hand. It asks the
editor, wherever that is, holds what comes back, and shows nothing.

```js
import {createSculpt} from '@this-rs/3d/sculpt';

const figure = await createSculpt({mesh, creases}, {edit, levels: [1, 2]});   // cut in four once, and twice
await figure.stroke({op: 'sculpt', brush: 'grab', center: [.25, .57, .19], radius: .12, direction: [.09, .08, .03]});
const [{bytes, sha256}] = await figure.cook(1);                              // for createAssetCatalog
await figure.undo();                                                          // and redo()
localStorage.figure = JSON.stringify(figure.journal());                       // {version, source, strokes}
```

`edit` takes a request, a string of JSON, and gives the answer: `editMesh` in a Worker, or
the `mesh-edit` binary behind a server. A stroke is one of the `sculpt` brushes of the
stack below. It moves points and makes none, so the faces and what they carry are those
of the source, cut.

- **All levels or none.** Each level is cut from the source and gets the same strokes. One
  that is refused on the finest is made on none of them.
- **Undo gives the bytes of before.** The points of the last eight strokes are held
  (`keep`); before them, those that stay are made again from the source.
- **The journal makes the figure again**, at the same levels or at others: the finest one
  may be made once, at the end. It names its source by the SHA-256 of its points, faces
  and creases, and is refused on another. Seventy strokes are 8 kB.
- One thing at a time: a second stroke while one is under way is refused.

[A detailed figure](detailed-figure.md) goes the whole way with it, from 2,006 triangles to
200,832, in a page whose world does not stop. With `cook: mesh => bytes` a level is made a
file in another way than that of a still mesh: that is how
[a figure that moves](moving-figure.md) keeps its bones, its shapes and its clips.

## One editor: the operation stack

`crates/mesh-edit` is the only mesh editor. Its model is the polygonal mesh
(`poly::Maillage`: n-gon faces, per-corner UVs, material slot, tag bits, sharp
edges with sharpness levels, optional vertex colours, vertex groups and frozen
shading normals). The triangle `Mesh` of the first four operations is the
special case: `poly::tri::{from_mesh, to_mesh}` convert (absent material is 0
and comes back absent). The stack is the `modelage` format of this-game
(`{op, select?, …}`, declarative selectors `box`, `sphere`, `plane`, `normal`,
`tag`, `island`, `loop`, `sharp`, `boundary`, `vertex`, `any`, `not`, `rim`,
`grow`, `shrink`); `modelage` was ported from `this-rs/this-game`
`crates/modelage` (same organisation) with its tests, and its identifiers
stay in French so that this-game can drop its crate by changing a dependency.

Errors keep the engine model: `Error` (budget, empty, non-manifold edge or
vertex, …, plus `Parameter`, `Selection`, `NotClosed`, `Boolean`); a stack
error is an `Erreur {code, motif}` whose `kind()` is the matching `Error`. The
stack refuses non-manifold edges **and pinched vertices**, uses the engine
`Limits` (triangles count against `max_faces`) and stops at 64 operations.

What points carry (colours, groups, shapes) follows three kinds of operation.
Those that keep the vertex/face indexing leave it as it was (`pile::CONSERVENT`:
transform, deformations, sculpt, paint, normals, shrinkwrap, uv, tag, material,
crease, symmetrize…); a transform turns the shapes with it. `subdivide` makes it
for each new point by the rule that makes its place, whatever the scheme. Any
other drops it and says so in the journal; `transfer`, after one that did
(`decimate`, `remesh`, `boolean`…), gives each point what the nearest place of
the surface before had, among the faces that look the same way, and says how far
the furthest was. `max_distance` refuses one that is further than that. Frozen
normals are kept by the first kind only: paint and freeze normals last.

### Audit, operation by operation

“(a)” is the engine editor before this change, “(b)” the `modelage` crate.

| Operation | (a) | (b) | Notes (semantics / parameters) |
|---|---|---|---|
| inspect | yes | – | wire only; now also `stats` on `apply_stack` |
| box, grid, cylinder, sphere, torus, lathe, sweep, loft, prism | – | yes | ported as is; quads, y up, CCW from outside |
| transform, extrude, inset, bevel, bevel_vertices, loop_cut, cut, bridge, fill, solidify, mirror, array, delete | – | yes | ported as is |
| subdivide | midpoint 1→4 (`levels`) | Catmull-Clark (`levels`, `smooth`) | **unified**: one `subdivide` with `scheme` = `catmull_clark` (default, b), `midpoint` or `loop` (a, same code); wire `kind:"subdivide"` with only `levels` keeps the historical midpoint meaning |
| subdivide_loop | yes (`creases` list) | – | = `subdivide scheme:"loop"`; creases come from `vives` (sharpness 255) and come back as such; wire kind kept |
| crease | explicit list on `subdivide_loop` | `vives` with sharpness 1–254 or 255 | one model: `vives`; (a)'s list is the 255 case |
| sculpt | one radial displacement, smooth falloff, **refuses folded faces** | – | legacy wire shape kept (`displacement`); same falloff curve (`Falloff::Smooth`). The stack `sculpt` is the brush family below and does not run the fold check (the final validation still refuses zero-area faces) |
| smooth, inflate, flatten | – | yes (global, `select`) | ported; the new `sculpt` brushes are the local, falloff-driven versions |
| weld, merge, dissolve, triangulate, quads, flip, orient, decimate | – | yes | ported; `decimate` gains protected sharp edges through `retopo` |
| boolean | – | yes | union/difference/intersection, closed volumes, tool = sub-stack |
| uv | – | box, planar, cylindrical, spherical, unwrap | ported; `unwrap` gains `seams` (edges islands cannot cross, besides `vives`) |
| twist, bend, taper, spherify, lattice, noise | – | yes | ported |
| tag, material | – (material slot on faces) | yes | ported; material is 16 bits in the stack |
| **sculpt** brushes | radial only | – | new: `smooth inflate pinch flatten grab crease clay`; `falloff` (`smooth linear sharp root sphere constant`) + `falloff_power`; `strength` is a fraction for smooth/pinch/flatten and metres for inflate/crease/clay; `symmetry`, `iterations`, `select` mask, `normal`, `direction` |
| **symmetry**, **symmetrize** | – | – | new: global mirror planes shared by sculpt/paint; `symmetrize` snaps the mirror vertices of one side onto the other without changing topology |
| **paint** | – | – | new: vertex colour + named groups (≤16), `blend add subtract multiply`, by selection or brush with falloff and symmetry |
| **normals** | – | – | new: `smooth` (angle, default 30°), `recalc` (180°), `flat`, `custom` (`normal`, `from`, `toward`, `blend`), `clear`; area/angle/uniform weighting; creases always cut |
| **knife** | – | `cut` (plane through everything) | new: free polyline swept along `direction`; cuts faces crossed end to end, shares split vertices with neighbours, interpolates UVs |
| **shrinkwrap** | – | – | new: onto a sub-stack mesh, a plane or a sphere; `nearest` or `project`; `offset`, `factor` |
| **remesh** | – | – | new: `voxel` (closed volume → quads, exact edge crossings, Taubin smoothing) and `isotropic` (split/collapse/flip/relax/reproject, borders and sharp edges kept) |
| **retopo** | – | `decimate` + `quads` | new: decimation that protects creases and angle > `angle`, then quad pairing |

## Deduplication decisions

| Duplicated | Decision |
|---|---|
| two mesh models (triangle `Mesh` vs polygon `Maillage`) | polygon model is the editing model; `Mesh` kept as the exchange/API type with `poly::tri` conversions |
| two budgets (`Limits` vs `Plafonds`) | `Plafonds` is now an alias of `Limits` |
| two error types | both kept, linked by `Erreur::kind()` / `From<Error>` |
| subdivision (midpoint, Loop, Catmull-Clark) | one `subdivide` operation with `scheme`; no second implementation of midpoint/Loop |
| creases (list vs sharpness map) | `vives` map; the list is derived |
| radial sculpt vs brush falloff | one falloff function; legacy shape kept for compatibility |
| non-manifold vertex rule (only in (a)) | now enforced by the polygon validator too |
| vector helpers (`delta`, `dot`, midpoint) | (a) uses `poly::geo` |

## Reproduce

```sh
cargo test --locked -p this-3d-mesh-edit
cargo run --release -p this-3d-mesh-edit --example bench   # cost of each operation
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

To show a newly cooked revision in a world that is already running, and undo
it, see [asset revisions](asset-revisions.md).

## Deliberate limits

The optional cook crease list splits render-normal fans along the specified edges
before UV/material packing and partitioning. It uses the indices of the mesh
being cooked; use Loop’s refined crease list after subdivision. A terminating
crease does not split a vertex if its fan remains connected around the other
side. The authored mesh, colliders and runtime remain unchanged.

The stack does not run a global self-intersection solver, and `knife` leaves faces it
crosses only partly (or concave faces cut several times). Voxel remesh needs a closed
volume and rounds sharp features (no feature snapping); isotropic remesh drops UVs and
reprojects by brute force (skipped above 80 million tests); `retopo` is decimation plus
greedy quad pairing, not a field-aligned quad remesher. Shrinkwrap refuses above 60 million
vertex×triangle tests. No arbitrary model-to-editable mesh conversion, skinned/morphed
retopology or runtime streaming is implied. The Rust kernel and WASM binding share code;
Three and the Rust renderers, in a Leptos view too, draw one picture of what is cooked
([bodies by reference](same-picture.md#bodies-by-reference)). The host (e.g. this-game) owns the persistent
asset registry, camera-driven policy, permission to read source files, and
any this-harness tools or approval UI. This does not install those tools in
an application.

## Measure a mechanical candidate before accepting it

Use `{"version":1,"mesh":{…},"operation":{"kind":"measure"}}` with the
same native command or WASM entry point as editing. This operation publishes
nothing and is distinct from legacy triangle `inspect` (whose response is
unchanged). It reports the bounds and sizes in metres of referenced vertices,
surface area in m², triangle and connected-component counts, open edges,
unreferenced vertex count and a signed enclosed volume in m³ if all
components are closed and consistently wound. Polygon faces have at most
256 corners per face for this query and are triangulated for measurement.

Check the measured size against the brief, not against the shape parameters
you requested. Null volume means there are open edges. Signed volumes can
cancel with reversed winding and do not compute union volume of overlapping
shells. Closure does not establish freedom from self-intersections, adequate
wall thickness, strength or fit. For those claims, collect separate evidence.

For a reproducible native/WASM example, run (using the same `CARGO_TARGET_DIR`
throughout):

```sh
bash scripts/build-mesh-authoring.sh
cargo build --locked -p this-3d-mesh-edit --bin mesh-edit
node scripts/check-mechanical-authoring.mjs
```

The example keeps a plate with one accepted bore, refuses a malformed second
cut, previews a corrected diameter, then measures the resulting piece. It
checks opposing edge incidence and Euler characteristic, compares with the
analytic volume of two regular polygonal bores, and uses geometric probes to
distinguish solid material from holes. It demonstrates the geometry workflow,
not persistent publication or agent performance.

For a nominal **parallel pin in a cylindrical envelope**, call the read-only
`measure_parallel_pin` operation (no mesh). It requires acceptance thresholds
in metres, so contact only passes when explicitly allowed by a zero threshold:

```json
{"version":1,"operation":{"kind":"measure_parallel_pin",
  "spec":{"bore_radius_m":0.0105,"depth_m":0.025,"pin_radius_m":0.010,
          "pin_length_m":0.020,"offset_xz_m":[0,0],"lower_cap_y_m":0.002},
  "radial_min_m":0.0003,"axial_min_m":0.001}}
```

The report contains separate signed radial and lower/upper axial margins and
a Boolean `meets`. Use the bore's local Y-up frame. A radial margin below zero
means radial interference in the ideal fit; axial protrusion is a failure of
the specified envelope, not necessarily a collision in an open bore. Tilt,
tessellated surfaces, manufacturing uncertainty and the path of insertion
are outside this query. The same calculation is available to native Rust as
`this_3d_mesh_edit::mechanical_fit::measure_parallel_pin`.

See [agent-driven modeling qualification](agent-modeling-qualification.md)
for the capability inventory and paired correctness/token evaluation protocol.
