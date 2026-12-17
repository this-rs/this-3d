# Scene camera: perspective and orthographic

`camera` is optional in a SceneV2 document. One contract is validated by the
web schema (`web/src/scene-schema.js`) and by `this-3d-optics`
(`crates/optics/src/scene.rs`); the shared corpus
`crates/optics/tests/fixtures/scene-parity.json` holds the accepted and refused
forms for both.

## Contract

| Field | Bounds | Default | Applies to |
| --- | --- | --- | --- |
| `kind` | `"perspective"`, `"orthographic"` | `"perspective"` | both |
| `position`, `target`, `up` | three numbers, -1000..1000; `up` not parallel to the view direction | `[4,3,6]`, `[0,0,0]`, `[0,1,0]` | both |
| `near`, `far` | 0.001..10000, 0.002..100000, `far > near` | 0.1, 100 | both |
| `fov` | vertical, degrees, 1..120 | 45 | perspective only |
| `left`, `right`, `bottom`, `top` | metres in the camera plane, -1000..1000, `left < right`, `bottom < top` | -3, 3, -3, 3 | orthographic only |
| `zoom` | 0.01..1000 | 1 | orthographic only |

A perspective camera refuses `left`, `right`, `bottom`, `top` and `zoom`; an
orthographic camera refuses `fov`. A document without `camera.kind` is a
perspective document and renders exactly as before.

```json
{"version":"2",
 "camera":{"kind":"orthographic","position":[12,9.8,12],"target":[0,0,0],
           "left":-5,"right":5,"bottom":-4,"top":4,"zoom":1.25,"near":0.1,"far":60},
 "nodes":[{"id":"tile","primitive":{"kind":"box","width":1,"height":0.2,"depth":1}}]}
```

## What the orthographic rectangle means

* The rectangle is measured in the plane through `position` perpendicular to
  the view direction: X along the camera's right, Y along its up. It need not
  be centred on `position`.
* `zoom` magnifies about the centre of the rectangle: the visible half extents
  are the authored ones divided by `zoom`.
* **Viewport shape.** The rectangle is never cropped and never stretched. In a
  viewport of another aspect it grows about its centre along one axis until it
  has the viewport's shape ("contain"). `orthographicFrustum(camera,width,height)`
  from `@this-rs/3d/scene-v2` returns that frustum; `this-3d-optics` applies
  the same rule for the width and height it is asked to render.
* All primary rays are parallel to the view direction and start in the camera
  plane. `near` and `far` are distances along that direction. Two equal objects
  at different depths have the same size on screen.

## What each path renders

| Path | Orthographic |
| --- | --- |
| Three/WebGL raster (`buildSceneV2`, `mountSceneV2`) | rendered; resize keeps the contain fit; shadows, `projectScenePoint`, `rayFromClientPoint` and `pickSceneObject` take the camera as it is |
| CPU tracer (`this-3d-optics`: `render_json`, `Renderer`, `ColorRenderer`, `primary_surfaces`, the WebAssembly renderer) | rendered: colour, depth (distance along the view direction), IDs, motion and previous depth; retained redraws stay exact |
| WebGL optics shader (`mountGpuOptics`, `gpu::GpuScene`) | rendered: `uView.w` carries world units per pixel (0 selects the perspective path) and `uEye` the origin of the central ray; dirty rectangles follow the parallel projection |
| Live capture (`captureOpticsScene`) | the live frustum and zoom are captured as they stand |

Auto-framing (`mountSceneV2(..., {autoFrame:true})`) and the orbit control
already handled an orthographic camera and are unchanged.

## Measured (17 December 2026)

* Web against Rust: a 5 × 3 grid of spheres at fifteen depths, four cameras
  (front, off-centre and zoomed, top-down, dimetric), three viewport shapes
  each (`crates/optics/tests/fixtures/orthographic-grid.json`). The centroid of
  each traced silhouette is within **0.14 pixel** of Three's projection of the
  sphere centre (worst of 180; asserted below 0.25), and `pickSceneObject` at
  that centroid returns the node the tracer drew there, 180 times out of 180
  (`web/test/orthographic-parity.test.mjs`, `crates/optics/tests/orthographic.rs`).
* No perspective leak: two equal spheres 10 m apart in depth cover the same
  1264 pixels in the CPU tracer and in the WebGL shader run in headless
  Chromium (`web/scripts/optics-orthographic.mjs`); in perspective the same
  pair covers 2020 and 276.

Not verified here: a visual check in a windowed browser on a real GPU, and the
Leptos canvas (`crates/leptos`), which shares the shader and the Rust uniforms
but has no orthographic test of its own.
