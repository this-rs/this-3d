# World and client CSS coordinates

The optional Three.js adapter exports `projectScenePoint` and
`rayFromClientPoint` beside `pickSceneObject`.

```js
import {projectScenePoint, rayFromClientPoint, pickSceneObject} from '@this-rs/3d/three';

const rect = canvas.getBoundingClientRect();
const anchor = projectScenePoint(view.camera, [1, 0.5, 0], rect);
if (anchor) {
  // Position a viewport-relative label at anchor.clientX / anchor.clientY.
  const pointer = {...anchor, rect};
  const ray = rayFromClientPoint(view.camera, pointer);
  const frontmostPick = pickSceneObject(view.camera, view.objects, pointer);
}
```

Supply the current axis-aligned rectangle of the entire drawing area in
**client CSS pixels**; no DPR scaling, canvas backing dimensions, or page
scroll offsets are needed. For a borderless canvas using its entire draw area,
`getBoundingClientRect()` provides that rectangle. Match the camera's
projection matrix to your renderer (including resize) before calling.
The adapter updates camera world transforms, including parents; it does not
modify projection parameters. CSS rotation/skew, padding/borders included
in the drawing rect, split viewports, scissor clipping, WebGPU and reversed
depth are outside this contract.

Projection returns `null` for a point behind the perspective camera or
outside the viewport/near/far frustum; `ndcDepth` runs from −1 at the near
plane to +1 at the far plane, not in metres. A clipped anchor and an
occluded anchor are different: projection does not inspect the scene.
An occluded anchor still projects, and a pick at its projected position
can hit a nearer registered mesh. Picking is a geometric query, not
pixel-perfect occlusion across arbitrary transparent/custom materials.
The inverse helper returns an unclipped world ray with a unit direction,
or `null` outside the CSS rectangle. Its origin is the camera origin
(perspective) or the corresponding point on the camera plane
(orthographic). Malformed arguments throw rather than returning a miss.

Run `node web/scripts/css-projection.cjs` with Playwright Chromium (or
set `CHROME_PATH`) for the real framebuffer/picking witness. It checks both
cameras, two sizes, scroll offsets and DPR 1/2. To exercise installed files,
point `PROJECTION_SOURCE_ROOT` at the package's `web/src` directory and
`PROJECTION_THREE_ROOT` at the consumer's Three.js directory.
