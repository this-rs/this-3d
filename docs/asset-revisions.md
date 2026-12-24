# Asset revisions: replace a mounted visual asset between two ticks

`@this-rs/3d/asset-revisions` moves the static visual assets of a built Three
scene from one approved catalog revision to another, and back. It is the last
step of the mesh chain: edit → cook → approve in a catalog → **show the new
revision in a world that is already running**, then undo.

It is presentation only. The view is never given a `World`: it cannot reach a
collider, a pose, a receipt or a checkpoint.

```js
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';

const built = await buildSceneV2WithAssets(scene, {assetCatalog});
const view = createAssetRevisions(built, scene, {assetCatalog, budget: {triangles: 400_000}});

const preview = await view.stage(nextCatalog);   // decodes off the render path, nothing visible
// preview.changes  [{asset, from, to, nodes: ['statue-a', 'statue-b'], triangles, vertices}]
// preview.unchanged ['marker']      preview.cost {triangles, vertices}
world.step();
view.commit(world.tick);                          // one synchronous swap
view.undo(world.tick);                            // the kept roots come back, nothing is decoded
```

## Contract

- **Identity.** An asset keeps its ID; a revision is the SHA-256 of its
  approved GLB. `stage` compares each asset in use with the mounted hash:
  equal hashes are listed in `unchanged` and are neither decoded nor touched.
- **Preview before commit.** A document that would be refused with the next revision,
  because its material needs coordinates that this one has not or because it holds too
  much, is refused before anything is decoded. The cost is the catalog's declared triangles and
  vertices multiplied by the number of nodes showing the asset. An optional
  budget refuses a stage on that declaration alone, before any decode. The
  staged roots are resident next to the mounted ones.
- **Nothing visible until `commit`.** A stage that fails (missing asset,
  animated asset, budget, decode error, abort, or an `undo` that overtook
  it) frees what it decoded and leaves the scene as it was. One stage at a
  time; a new stage replaces the previous one; `discard()` frees it.
- **One synchronous swap.** `commit(tick)` replaces the root under every node
  of every changed asset in one pass. The node's own object — the one the
  host positions from world poses — is kept, so the pose, the parent and the
  authored shadow flags carry over. So do the
  [material](same-picture.md#bodies-by-reference) that the document gives the node,
  the way it receives shadows, and a rim around it. `tick` is the world tick just
  committed; it is recorded and never goes backwards. A refused commit keeps the stage.
- **One undo.** The roots replaced by the last commit stay resident. `undo`
  puts those very objects back without decoding, frees the undone revision
  and drops a pending stage. A second commit frees the generation that can
  no longer be restored. `release()` gives the undo up early.
- **Ownership.** Whatever is mounted belongs to the built scene and is freed
  by `built.dispose()`. `view.dispose()` frees only staged and kept roots.

## Verified

`cd web && node --test test/asset-revisions.test.mjs` (3 tests), and
`test/asset-alike.test.mjs` for what a revision wears. The assets
are cooked by `cookStaticMeshGlb` from a flat 32-triangle plate and from
edited plates with a relief (512 triangles, 0.4 m; 128 triangles, 0.7 m).

- **Replacement in an advanced world.** Two instances of one asset, one of
  them falling on a declared box proxy, plus an unrelated asset. The stage
  decodes while the world steps five ticks. At tick 35 the commit leaves
  `world.tick` and `world.checkpoint()` unchanged; both instances show 512
  triangles and a 0.4 m relief; the unrelated root is the same object; the
  falling node keeps the pose the world gave it. Twenty-five ticks later the
  journal and checkpoint equal those of a control world that never saw a
  revision, and a ray still meets the proxy face 0.1 m in front of the body.
- **Undo.** At tick 60 the original root objects are back, the decoder was
  not called again, and the two undone roots are freed.
- **Generations.** A second commit frees exactly the two roots that can no
  longer be restored; after `view.dispose()` the mounted roots are intact and
  `built.dispose()` frees them.
- **Refusals.** Triangle and vertex budgets (decoder never called), a failing
  second decode (first root freed), a catalog lacking an asset, an animated
  asset, an aborted signal, a no-op stage, overlapping stages, invalid and
  backward ticks, an undo overtaking a stage, use after dispose.

Twenty-three injected defects each make a test fail, among them: only the
first instance swapped, scene ownership not updated, budget checked after
decoding, unchanged assets decoded again, an undo that decodes, a leaked
generation, a refused commit that consumes the stage, and a view that frees
what the scene owns.

## Limits

- Static meshes only. An asset with clips, on either side, is refused: a
  skinned or morphed revision needs its animator rebound, which is a separate
  lot.
- This view is of Three. The Rust tracer takes a newly prepared host catalogue per
  revision, which decodes what changed (`PreparedStaticAssets::revised`), and a Leptos
  `SceneView` one for its three backends: see
  [bodies by reference](same-picture.md#bodies-by-reference).
- A node whose material lets light through is refused: the light that is followed through a
  body goes by the sides that it had at the mount. Mount its scene again.
- The view does not own a tick: the host calls `commit` between two steps
  and passes the tick. Nothing prevents a host from calling it mid-frame.
- `built.footprint` and a residency admission taken at build time are not
  updated; the preview cost is the only accounting this view does.
- One level of undo, no redo. During the undo window two revisions are
  resident.
- No pixels: verified on geometry, object identity and disposal in Node, not
  in a browser. No frame-time or GPU-memory measurement.
- Editing is not part of this module, and the edited plates of the test are
  built by formula, not by the Rust/WASM editor.
