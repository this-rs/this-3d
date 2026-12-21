# Scene editor core

For a whole world document (entities with their bodies and actors, materials
and textures) edited by validate / preview / commit, see the
[world editor](world-tools.md). This page is the scene-only editor.

This is a renderer-neutral in-memory authoring document, not a viewport,
content database, World/live collider edit, scene merge, or file format.
Use `@this-rs/3d/scene-editor` from the web package or the root package.
There is no Three.js, DOM, or Rapier initialization.

```js
import {createSceneEditor} from '@this-rs/3d/scene-editor';

const editor = createSceneEditor({
  version: '2',
  nodes: [{id: 'marker', primitive: {kind: 'sphere'}}],
});
editor.apply(0, [{id: 'marker', position: [2, 1, 0], scale: .5}]);
editor.undo(1);
editor.redo(2);
const scene = editor.snapshot(); // Save or render the detached document in the host.
```

- Apply one to 256 patches, at most one patch per existing node. Transforms
  are parent-local and use SceneV2 units and bounds. Omission leaves a field
  untouched, null removes it. Setting Euler rotation replaces quaternion
  and vice versa; never provide both. This API never changes IDs,
  materials, geometry, animation or physics.
- `applyTopology(revision, operations)` validates one batch of up to 256
  distinct node IDs. Add a box or sphere with a caller-supplied unused ID,
  optional parent-local position, and optional existing parent/material IDs;
  or remove an existing box or sphere. No mesh/asset import, automatic
  reparenting, or cascade. A parent with surviving children is refused;
  when supported, list every removed child explicitly in the same batch.
  Final references are validated regardless of operation order. The
  remaining document must still satisfy all SceneV2 admission bounds.
  Topology edits and transform edits use the same undo/redo history.
- The complete candidate passes the existing SceneV2 validator, with the
  same host-owned catalog if supplied. Any rejected batch keeps the document,
  revision, undo and redo unchanged. One accepted batch creates one history
  entry; a no-op changes nothing. Undo/redo increment the revision when they
  move, and a distinct edit after undo clears redo. Always submit the revision
  you read; stale edits reject.
- Pass plain data (for example parsed and size-bounded JSON from the host),
  not callbacks or proxies. Snapshots and the initial document are detached.
  History shares unchanged geometry within the editor and is bounded to
  `historyLimit` transitions (1–64, default 32). This is not a byte ceiling
  or a continuous-drag performance guarantee; commit a completed gesture as
  a single batch rather than committing each pointer event.

Try `node web/examples/scene-editor.mjs` or the [browser workbench](scene-workbench.md).
The source/export is authored JSON, not a physical checkpoint. When embedding
a changed scene into a World, the host must revalidate body, actor, path and
joint bindings before using it. This editor neither retargets nor removes them.
The existing producer seal is regenerated for changes under `web/src`; old
physical snapshots with another producer remain incompatible, with no migration.

Materials, textures, parent hierarchy limits and instancing: see [scene-materials.md](scene-materials.md).
