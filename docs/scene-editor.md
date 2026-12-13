# Scene editor core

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
  and vice versa; never provide both. This version cannot change topology,
  asset IDs, materials, geometry, animation or physics.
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

Try `node web/examples/scene-editor.mjs` from the checkout.
