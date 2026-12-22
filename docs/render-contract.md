# Render contract: perspective first surfaces on both backends

What a pixel sees and how far away it is must mean the same thing in the
Three scene and in the Rust tracer before any image comparison is worth
making. This page covers that first layer for a **perspective camera, a
moving mesh, occlusion and clip planes**: node IDs and depth, judged
separately. The orthographic counterpart is in [scene-camera.md](scene-camera.md).

Colour comes after, on a lit version of the same scene and in a real
browser: see [Colour, in WebGL](#colour-in-webgl).

## The contract

For a viewport of `W × H` pixels and a SceneV2 perspective camera:

| Meaning | Rule |
| --- | --- |
| Field of view | vertical, in degrees; focal length `f = (H / 2) / tan(fov / 2)` pixels at unit depth |
| Pixel sample | the centre: `px = x + 0.5 − W / 2` to the right, `py = H / 2 − (y + 0.5)` up; rows start at the top |
| Axes | `forward = normalize(target − position)`, `right = forward × up`, image up is `right × forward` |
| Depth | distance **along the camera axis** in metres, not along the ray; 0 on the background |
| Clip planes | `near` and `far` are planes across the camera axis: a surface is kept when `near ≤ depth ≤ far` |
| IDs | visible nodes numbered from 1 in lexical order of their IDs; 0 is the background |
| Node rotation | Euler angles in degrees applied as X, then Y, then Z in the node's own frame |
| Closed meshes | counter-clockwise faces seen from outside; faces seen from behind are not drawn |

## The witness

Five frames of one scene (`web/examples/render-contract/reference.mjs`): a
wall, a closed non-convex L prism given as an inline mesh, and a ball.
Over four frames the prism turns about three axes and moves, the ball crosses
in front of it, and the camera leaves the axis and rises. A fifth frame
repeats the first between `near = 5.75` and `far = 9.2`, values that keep
only the wall if both planes are across the axis and something else if either
is measured along the ray. The viewport is 48 × 32 pixels, not square, so
that a field of view applied to the wrong side shows.

- **Reference.** `generate.mjs` casts a ray through each pixel centre of the
  camera Three is given, on the CPU, and writes IDs and depth (in hundredths
  of a millimetre) to `crates/optics/tests/fixtures/perspective-motion.json`.
- **Rust tracer.** `crates/optics/tests/perspective_motion.rs` runs
  `primary_surfaces` on each stored scene and compares.
- **Independent anchors.** Both sides also check values that come from
  neither renderer: the wall face is 8.9 m ahead at every pixel of the axis
  frame and the prism face 5.68 m; the wall's first and last pixels follow
  `f · x / z`; the ball is compared with a closed-form sphere.
- **Picking.** `pickSceneObject` returns the reference node at every pixel of
  every frame (7 680 picks).

A pixel whose ID differs must touch an ID boundary of the reference, and at
most two may differ per frame. Where the IDs agree, the depth must be inside
the band declared for that node.

## Measured

| | Tracer against the Three scene |
| --- | --- |
| Pixels with a different ID | 1 over the five frames, on an edge |
| Depth, wall and prism | at most 5.4 µm (the reference is rounded to 10 µm) |
| Depth, ball at default quality | up to 32.7 mm, near the limb |

The ball is the one declared gap. The tracer intersects a sphere; at default
quality Three draws a 24 × 16 polyhedron. Against a closed-form sphere the
Three surface is off by up to 32.7 mm at default quality and 3.8 mm at high
quality (128 × 80), and it misses one limb pixel over four frames. The band
declared for the ball is 40 mm; flat faces have 20 µm.

## Negative controls

In the tests themselves, on an off-axis frame: field of view +0.1°, field of
view read as horizontal, up vector reversed, camera moved 2 mm, prism turned
0.2° or moved 1 mm, reversed winding, depth along the ray, rows read
bottom-up, and a viewport shape not given to the camera. Each is reported as
a disagreement; depth along the ray keeps the silhouette intact and fails on
depth alone, which is why the two are judged separately.

Injected by hand, 21 defects, each making a test fail:

- in the tracer (10): field of view applied to the width, depth along the
  ray, rows bottom-up, pixel corner instead of centre, IDs from zero,
  mirrored image, Euler angles in the reverse order, near plane along the
  ray, far plane along the ray, clip planes ignored;
- in the scene Three is given (4): Euler order, default field of view, mesh
  winding, box height and depth swapped — the stored reference is then stale
  and `web/test/render-contract.test.mjs` says so;
- in the reference generator, with the file regenerated from the faulty
  generator (7): pixel corner, rows bottom-up, depth along the ray, viewport
  shape, ID order, clip planes, last hit instead of nearest. The closed-form
  anchors, the package picking or the Rust tracer object in every case.

## Colour, in WebGL

Two frames of the scene above (the axis frame, and one where the mesh has
turned, the ball has moved and the camera has left the axis) under an
ambient and a directional light, matte materials, no shadow and no effect
(`web/examples/render-contract/lit.mjs`).

| Meaning | Rule |
| --- | --- |
| Colour values | linear RGB; a colour given as numbers is linear, a `#hex` colour is sRGB |
| Matte surface | `baseColor × (ambient + Σ directional × max(0, n · −direction)) / π`, per channel, light colour times intensity |
| Normal | the face of a box; the sphere itself; for an inline mesh without `normals`, the area-weighted vertex normals interpolated across the triangle |
| Output | sRGB transfer on linear values, no tone mapping unless the document asks for one |

Three things are compared, pairwise, and each measure has its own threshold:

- **Closed form against the tracer** (`web/test/render-colour.test.mjs`).
  The oracle shades with neither renderer: it takes from Three's ray caster
  only which triangle a pixel centre sees, and intersects the ball as an
  exact sphere. The tracer's stored image
  (`crates/optics/tests/fixtures/lit-reference-tracer.json`) agrees within
  the rounding of the file: colour 5 × 10⁻⁵, depth 5.2 µm, one pixel on an
  edge. In Rust, the wall is also checked against the formula worked out by
  hand, at 2 × 10⁻⁵ (`cargo test -p this-3d-optics --test lit_reference`).
- **Real WebGL against the tracer** (`node scripts/render-colour-browser.mjs`).
  The scene is mounted by `mountSceneV2`, drawn by the browser and read back.

| Measure, WebGL against the tracer | Threshold | Measured (Chrome 158, llvmpipe) |
| --- | --- | --- |
| Silhouette: pixels covered differently, all on an edge of the reference | 6 per frame, none inside | 1 and 0 |
| Depth along the camera axis, flat faces and mesh | 0.1 mm, plus what an eighth of a pixel of depth slope explains | 6.6 µm |
| Depth, ball | 20 mm | 6.3 mm |
| Colour, flat faces and mesh, sRGB bytes per channel | 5 | 3.2 |
| Colour, ball | 6 | 2.5 |

The allowance on depth is for the rasteriser, not for the contract: the API
promises four sub-pixel bits, so a vertex may be drawn a sixteenth of a pixel
from where it is, and on a surface seen at a slant the sampled point moves
along the depth slope. At 48 × 32 one pixel is 26 cm wide on the wall. A
face seen head-on has no slope and must be within 0.1 mm. Chrome's
SwiftShader in CI uses that allowance (3.7 mm on the slanted wall); llvmpipe
does not need it.

The colour gap on flat faces is real and one-sided: WebGL is darker by up to
three bytes. Three's standard material is not a pure Lambert surface at
roughness 1; the tracer is, to five decimal places.

Read without the sRGB transfer, the same bytes fail on colour alone, with
depth and silhouette unchanged; the other frame's reference fails on
silhouette. Seven faults are also shown to be caught: in the oracle, a gamma
curve applied to linear values, a missing π, a base colour read as sRGB and
a reversed light; in the tracer, π replaced by 3 (injected by hand); and in
the engine a numeric colour read as sRGB and a field of view widened by two
degrees, both replayed by CI against the browser check together with a
renderer built per mount and a disabled effect that is drawn.

### Context loss and what stays alive

In the same browser run:

- the WebGL context is lost for real (`WEBGL_lose_context`) and restored:
  the next frame is the frame before the loss, byte for byte;
- every WebGL object created and deleted on the context is counted. After
  twelve mounts and disposals on one canvas, and after the lost context,
  nothing is alive: no buffer, vertex array, program, shader, renderbuffer,
  texture or framebuffer;
- the same scene mounted right after a scene with a trail is the same frame.

That run found three defects of `mountSceneV2`, all fixed here:

1. `dispose()` released the renderer before the scene, so the scene's shader
   program was never deleted: one program leaked per mount.
2. Three's own `dispose()` leaves four one-texel textures and three
   framebuffer objects on the context. A canvas that is remounted collected
   them without bound: 52 textures and 39 framebuffer objects after twelve
   mounts.
3. A new renderer assumes a fresh context. On a canvas that had already
   shown a scene it inherited that scene's last WebGL state: the plain scene
   mounted after a scene with a trail differed in 2,646 of 4,608 colour
   values.

A mount now counts every object created on its context from before its
renderer exists, releases the scene first, then the renderer, then deletes
whatever is left; and it starts from a reset WebGL state. The renderer is
still disposed with the scene, and no listener stays on the canvas.

### Effects

Each of the seven effect kinds has its own fixture and its own fallback: see
[scene-effects.md](scene-effects.md#fallback-of-each-kind).

No speed is measured or claimed here.

## Reproduce

```sh
cd web && node --test test/render-contract.test.mjs test/render-colour.test.mjs   # 8 tests
cargo test -p this-3d-optics --test perspective_motion --test lit_reference          # 6 tests
node web/examples/render-contract/generate.mjs --check       # the stored reference is current, byte for byte
node web/examples/render-contract/lit-generate.mjs --check   # so are the lit scenes
cd web && CHROME_PATH=… node scripts/render-colour-browser.mjs   # real browser: colour, context loss, leaks, effects
```

## Limits

- **Colour is compared for matte surfaces under an ambient and a directional
  light.** Point and spot lights, shadows, metals, gloss, transmission,
  textures, tone mapping, environment and post-processing are not compared
  in colour between WebGL and the tracer.
- **One browser, one software rasteriser.** Chrome with llvmpipe or
  SwiftShader. No GPU, no other engine, no named hardware, and so no claim
  about speed.
- The first-surface reference of the first sections is still a CPU ray cast
  of the Three scene; WebGL enters for the two lit frames only.
- The count of live objects sees creations and deletions, not bytes: it
  proves nothing is left, not how much memory a scene takes.
- **Pixel centres only**, at 48 × 32. No antialiasing, no sub-pixel coverage.
- Primitives covered: box, sphere, inline closed mesh. Cylinders, capsules,
  quads, planes, arrows, instancing, assets, parenting and non-uniform scale
  are not in this scene.
- A surface cut open by the near plane is only exercised where both sides
  draw nothing behind it (back faces of a closed mesh). Open or double-sided
  meshes under clipping are not covered.
- No timing and no named hardware.
