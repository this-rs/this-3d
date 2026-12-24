# Visual picking is an engine query

Use `@this-rs/3d/three` for pointer selection in a game, an inspector or an
interactive 3D diagram. A scene document does not contain event handlers.
The host owns pointer capture, action mapping, keyboard alternatives and UI.

```js
import {pickSceneObject} from '@this-rs/3d/three';

const hit = pickSceneObject(view.camera, view.objects, {
  clientX: event.clientX,
  clientY: event.clientY,
  rect: canvas.getBoundingClientRect(),
});
if (hit) selectInHost(hit.id, hit.instanceId);
```

The rectangle is the rendered viewport in CSS pixels, in the same coordinate
space as the pointer. Device-pixel ratios do not enter the calculation. Use a
borderless, unrotated viewport or supply the actual render rectangle. If a
canvas holds multiple views, use the relevant view's camera and CSS rectangle.

A hit returns the nearest visible registered mesh descendant, its deepest
registered ancestor ID, world point and distance along the ray; an instanced
mesh also reports the instance slot. The host can map that slot to a stable
application ID. Only geometry under registered roots participates; include
occluders in that registration if they should obstruct selection. Hidden
ancestors, hidden materials, camera layers and near/far clipping are respected.

This is Three geometry raycasting, not pixel-perfect composition. Shader
discard, texture alpha, postprocessing, custom camera projections, and
render-order effects are outside the contract. Figures that bones carry are
[found where they are](out-of-sight.md); a host that moves the instances of a batch
has its bounds measured again. The query traverses registered
geometry: measure representative scenes before using it on every pointer move.
A visual hit does not imply a physics collider or change simulation state.
