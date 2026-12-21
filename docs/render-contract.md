# Render contract: perspective first surfaces on both backends

What a pixel sees and how far away it is must mean the same thing in the
Three scene and in the Rust tracer before any image comparison is worth
making. This page covers that first layer for a **perspective camera, a
moving mesh, occlusion and clip planes**: node IDs and depth, judged
separately. The orthographic counterpart is in [scene-camera.md](scene-camera.md).

It does not cover colour: no RGB, no lighting, no WebGL pixel is compared.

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

## Reproduce

```sh
cd web && node --test test/render-contract.test.mjs          # 4 tests
cargo test -p this-3d-optics --test perspective_motion       # 3 tests
node web/examples/render-contract/generate.mjs --check       # the stored reference is current, byte for byte
```

## Limits

- **No colour.** Linear RGB, sRGB encoding, lights, shadows, transmission and
  post-processing are not compared here. A mutated gamma is not detected by
  this witness.
- **Not WebGL.** The Three side is the scene and camera handed to Three,
  sampled by a CPU ray cast. Rasterisation rules, depth-buffer precision,
  context loss and real browsers are outside.
- **Pixel centres only**, at 48 × 32. No antialiasing, no sub-pixel coverage.
- Primitives covered: box, sphere, inline closed mesh. Cylinders, capsules,
  quads, planes, arrows, instancing, assets, parenting and non-uniform scale
  are not in this scene.
- A surface cut open by the near plane is only exercised where both sides
  draw nothing behind it (back faces of a closed mesh). Open or double-sided
  meshes under clipping are not covered.
- No timing and no named hardware.
