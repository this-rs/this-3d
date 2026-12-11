# Stable visual picking when sectors are packed or replaced

```js
import {createScenePickRegistry, instanceScenery, pickSceneObject} from '@this-rs/3d/three';

const registry = createScenePickRegistry(scene);
const release = registry.register('stable-tree-id', mesh); // already attached under scene
const batches = instanceScenery(sector, sectorMeshes, 24, {pickRegistry: registry});
const hit = pickSceneObject(camera, registry, {
  clientX: event.clientX, clientY: event.clientY, rect: canvas.getBoundingClientRect(),
});
```

Register one unique ID per root. With the opt-in registry,
`instanceScenery` transfers registered mesh IDs to the corresponding batch
slots. Consumers should use `hit.id`, not the optional `instanceId`, for
selection; the slot changes when the host reorders meshes. The registry does
not infer later slot reordering performed outside this helper.

Removing the sector from the registry anchor makes it immediately
unpickable, even before its registrations are released. On a permanent
unload, call each registration's returned `release()` before
reusing that ID. A stale release cannot remove a newer registration for
the same ID. Releasing an entry does not remove visible geometry or dispose
the batch; the host still owns those operations. If an instance has no
per-slot ID, the nearest explicitly registered ancestor may still own
the hit. Existing Map-based callers, including trusted detached subtrees,
retain their original behavior. This is render geometry picking, not
physics hit detection or a decision about which sector to stream.

Run from the root with web dependencies installed:

```sh
CHROME_PATH=/path/to/chrome node web/scripts/instance-picking.cjs
```

The witness draws two boxed sectors in an offset CSS canvas, sends
browser-trusted pointer clicks and samples actual framebuffer colors.
It compares unbatched, opposite packing orders, detached, reloaded and
unregistered states. The older batch-ID/slot and trusted detached-map
outputs are included as explicit controls. Use the optional
`PICK_SOURCE_ROOT` and `PICK_THREE_ROOT` paths to serve the modules from
an isolated npm installation instead of the checkout.
