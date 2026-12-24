# Render contract: perspective first surfaces on both backends

What a pixel sees and how far away it is must mean the same thing in the
Three scene and in the Rust tracer before any image comparison is worth
making. This page covers that first layer for a **perspective camera, a
moving mesh, occlusion and clip planes**: node IDs and depth, judged
separately. The orthographic counterpart is in [scene-camera.md](scene-camera.md).

Colour comes after, on lit versions of the same scene and of a second one, and
in real browsers: see [Matter and light](#matter-and-light).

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

## Matter and light

Both renderers follow one law, so that a document looks the same in both.

| Meaning | Rule |
| --- | --- |
| Colour values | linear RGB; a colour given as numbers is linear, a `#hex` colour is sRGB |
| Surface | a rough interface over a body that scatters what the interface lets through |
| Interface | GGX facets with `α = roughness²` (roughness at least 0.045), Smith's height-correlated shadowing, Schlick's Fresnel from `f0` to 1; `f0 = ((ior−1)/(ior+1))²`, mixed with `baseColor` by `metallic` |
| Between facets | what one bounce loses comes out in the end: the lobe is multiplied by `1 + f0·(1/E − 1)`, `E` being what white facets send back once. A white metal gives back all the light it gets |
| Body | `(1−metallic)·(1−transmission)·baseColor/π`, times what the Fresnel term of the clear interface leaves |
| Lamps | `directional`: `color × intensity`. `point`: divided by `max(0.01, d^decay)`, and by `(1−(d/distance)⁴)²` when it has a reach. `spot`: a smooth step from the edge of its cone to `1−penumbra` of its angle. `ambient`: even light, which the body gets less what the interface reflects of it |
| Shadow | of the directional lamp that casts one, from nodes that cast on nodes that receive |
| Normal | the face of a box; the sphere itself; for an inline mesh without `normals`, the area-weighted vertex normals interpolated across the triangle |
| Output | sRGB transfer on linear values, no tone mapping unless the document asks for one |

It is the law of Three's physical material (r187), written down apart from it.
The tracer had another one before: Lambert's for the body and a highlight of its
own, so that the same metal was not the same in both, and even a matte wall
differed by 3 bytes. It has it twice, on the processor
(`crates/optics/src/interface.rs`) and in its shader
(`web/src/rays-shader.js`). Both read the integrals that `E` needs in a table of 16
steps of roughness by 16 of the cosine of the view, as Three does; it stops half a
step short of its ends, so that a rough metal seen head-on lacks a hundredth.

Like glTF's, the law gives too much light at a slant: a glossy white body lit
from all around sends back up to a quarter more than it gets when seen at 84°,
and 1 % at most within 53°.

### Who is compared with whom

- **An oracle** (`web/examples/render-contract/law.mjs`, `lit.mjs`) works out
  each pixel with neither renderer: it takes from Three's ray caster only which
  triangle of a box or mesh a ray meets, meets spheres as spheres, and sums the
  integrals of the law. `web/test/render-colour.test.mjs`
  holds it to what can be worked out by hand: a white furnace, the peak of a
  highlight, no interface at all, lamps that fall off.
- **The tracer against the oracle** (`cargo test -p this-3d-optics --test
  matter_reference --test lit_reference`): ten scenes, a few hundred pixels of
  each, 1 % and a thousandth allowed; the worst takes 0.07 of it. On the two matte
  frames of the reference scene, colour within 5·10⁻⁵ and depth within 5.2 µm.
- **Real WebGL against both** (`node scripts/render-colour-browser.mjs`): scenes
  mounted by `mountSceneV2`, drawn by the browser and read back.

| First surfaces and matte colour, WebGL against the tracer | Threshold | Measured (Chrome 158, llvmpipe) |
| --- | --- | --- |
| Silhouette over the five frames above, two lit ones and [one of every primitive](#every-primitive-instances-and-picking): pixels on another surface, all on an edge | 6 per frame, none inside | 1 in two frames, 0 in six |
| Depth along the camera axis, flat faces and mesh | 0.1 mm, plus what an eighth of a pixel of depth slope explains | 7.1 µm |
| Depth, ball; cylinder, capsule, arrow, small spheres | 20 mm | 6.3 mm; 5.0 mm |
| Colour, sRGB bytes per channel: flat faces; mesh; ball and round solids | 3.5 | 0.5; 2.8; 2.3 |

The allowance on depth is for the rasteriser, not for the contract: the API
promises four sub-pixel bits, so a vertex may be drawn a sixteenth of a pixel
from where it is, and on a surface seen at a slant the sampled point moves
along the depth slope. At 48 × 32 one pixel is 26 cm wide on the wall. A
face seen head-on has no slope and must be within 0.1 mm. Chrome's
SwiftShader in CI uses that allowance (3.7 mm on the slanted wall); llvmpipe
does not need it. A pixel on the edge between two faces of one box is a blend of
both, and counted apart (3 in the frame of every primitive).

### Lamps, gloss, metal and glass

A wall, a slab that is turned and a ball, 48 × 32 pixels, under a point lamp, a
spot, a lamp that casts shadows, then one material after another under all three
kinds of light. In sRGB bytes, the largest and the mean difference:

| | WebGL against the law: slab | ball | WebGL against the tracer: slab | ball |
| --- | --- | --- | --- | --- |
| point lamp; spot; shadow | 0.5 | 2.0; 2.7; 1.7 | the law | the law |
| satin (roughness 0.5) | 0.5, 0.4 | 1.9, 0.5 | the law | the law |
| gloss (0.25) | 0.9, 0.4 | 1.8, 0.6 | the law | the law |
| dense (ior 2.2, 0.4) | 0.6, 0.4 | 1.8, 0.6 | the law | the law |
| metal, 0.3 | 0.5, 0.3 | 9.7, 1.2 | 155, 4.1 | 167, 6.4 |
| metal, 0.6 | 0.5, 0.4 | 3.4, 0.9 | 45, 1.4 | 34, 1.8 |
| metal, 1 | 0.5, 0.4 | 2.3, 0.5 | the law | the law |
| half metal, 0.45 | 0.5, 0.4 | 2.3, 0.7 | 27, 0.9 | 23, 1.3 |

The wall is at 0.5 everywhere: half a byte is the rounding of a byte. The first
two columns have a threshold of 2 on the slab and 4 on the ball (12 and 6 for the
metals of roughness 0.3 and 0.6); the last two are declared, in the same
script, and drift fails it. One thing separates the renderers, and nothing else:
**a metal of the tracer mirrors the scene**, dimmed by `(1 − roughness)²`; by the
materials of Three a metal mirrors only an environment the scene gives it.

A curved surface is made rougher by what its normal turns within a pixel, so that a
highlight smaller than a pixel does not flicker. Three does it, by comparing the
pixels that a graphics processor shades together, two by two; the oracle and the
tracer compare the same ones, on the plane of the face that is drawn. At 48 × 32,
where a pixel is an eighth of the ball's radius, a highlight of roughness 0.25 is
more than twice as wide with it.

Next to the edge of the shadow, which WebGL blurs over the texels of its map, 3
pixels of 90 are off by more than 8 bytes; everywhere else the shadow is in its
place. Point and spot lamps cast no shadow in this format.

**Clear glass** has no short formula once it is a ball, so the renderers are
compared with each other: the wall behind is at 0.3 byte, a pane 3.3 (mean 3.2),
a ball 7.2 (mean 4.1). WebGL bends what was drawn behind by a thickness, the
tracer follows the ray through both faces.

That is Three's own way with clear bodies, and still the default. Mounted with
`{light: 'followed'}`, WebGL follows the light through each pixel of them,
and is held to the tracer and to the laws in its own run:
[clear-bodies.md](clear-bodies.md). With `{light: 'traced'}` it draws every surface by
the law of the tracer, what metals mirror included:
[same-picture.md](same-picture.md#by-the-law-of-rays).

### Every primitive, instances and picking

One frame holds a plane, a quad, a cylinder, a capsule, an arrow, and two nodes
of six boxes and four spheres drawn as instances, that hide one another. WebGL
draws each surface with its number, the tracer's: one pixel of 1,536 differs, on
an edge. In the same page `pickSceneObject` is asked what is under the centre of
each pixel, and names the node and the instance that WebGL drew there: 1,534
times, and twice the floor on the very edge of it.

### What a scene adds

Each effect kind has its own fixture and its own fallback: see
[scene-effects.md](scene-effects.md#fallback-of-each-kind); what it looks like is held to the
tracer in [same-picture.md](same-picture.md#effects). So has each field of
`environment` and `post` (`web/examples/render-contract/finishes.mjs`), against
its formula where there is one, 3 bytes allowed at each pixel:

| Finish | Held to | Worst |
| --- | --- | --- |
| exposure; Reinhard; ACES; neutral | their published formulas, on what is empty too | 1.0; 1.0; 1.4; 0.9 |
| fog, linear and dense; with a pass after it | mixed with light by the distance along the camera axis | 0.9, 0.6; 0.9 |
| sky, one colour; gradient | the background from the direction one looks in | 1.1; 1.1 |
| light from a sky of one colour | the body's share and the interface's | 0.5 |
| grading; vignette | their formulas, on display colours | 1.1; 0.8 |
| a pass that does nothing | the same picture within a byte, its edges still smooth | |
| AgX | brighter stays brighter, nothing is burnt out | |
| grain | mean −0.2, spread 14.8 bytes for 14.7; the same at the same moment only | |
| outline; bloom; occlusion | on the edges; adds light and takes none; −9 bytes beside the ball, 0 away from it | |
| depth of field; motion blur | as bright as before, a far edge five times softer; nothing at rest, a ghost of what moved | |

The tracer draws `environment`, held to the same formulas in
`crates/optics/tests/lit_reference.rs` and to the page in
[same-picture.md](same-picture.md#air). It draws `post` too, by the same law as the page:
[same-picture.md](same-picture.md#what-comes-after). What the format does not have —
global illumination, probes, virtual shadows, clusters, area lamps, a material
graph — is refused by both validators, never drawn without a word.

That run found two defects, fixed here. With any pass after the picture, the
empty background was encoded for the screen twice, #101827 becoming #47566d; and
edges lost their antialiasing. They have four samples a pixel again, blended in
light where the canvas blends display colours: up to 33 bytes brighter.

### Engines and machines

`node scripts/render-colour-browser.mjs blink gecko webkit` runs all of it in
each engine. The pictures of Chrome 158, Firefox 162 and WebKitGTK 2.52.6 over
the same software rasteriser are within the same thresholds, and the largest
differences are the same to the third digit.

Three itself matters more than the engine. The law above is the one of its
physical material since r186. The package also accepts Three from 0.183.2 on,
and until r185 the body gets all the light, whatever the interface keeps, and a
rough metal gets back the light between its facets by another formula. The same
scenes were drawn with 0.183.2, 0.185.1, 0.186.0 and 0.187.0; the last two are
within the thresholds above, the first two have thresholds of their own in the
same script, and CI runs both ends of the range:

| Against the law, largest distance | 0.183.2, slab and ball | 0.187.0, slab and ball |
| --- | --- | --- |
| the matte wall | 3.3 | 0.5 |
| under a lamp or a spot; satin; gloss | 4.0, 5.5 | 0.9, 2.7 |
| dense glaze (index 2.2) | 10.5, 12.7 | 0.6, 1.8 |
| metal, 0.6; 1 | 10.7, 24.8; 28.5, 30.4 | 0.7, 7.4; 1.1, 2.3 |

Silhouettes, depth, picking and what is left alive do not depend on it.

**A graphics processor.** With `--gpu` the witness refuses a software
rasteriser. On 2026-12-22 all of it passed, with the same thresholds, on the
processor of an Apple M1 through Metal, in three engines: Chrome 159.0.8154.59,
Safari 27.2 and Firefox 162.0 on macOS 26.7.3. The machine is one of GitHub's
hosted Macs (`macos-26`, VirtualMac2,1): a virtual machine that hands its
drawing to the chip of its host.

| Largest distance to the law, sRGB bytes | Apple M1, the three engines | Software |
| --- | --- | --- |
| wall; slab | 0.5; 1.1 | 0.5; 1.1 |
| ball: lamps and no metal; metal 0.3, 0.6, 1; half metal | 2.7; 16, 7.4, 1.7; 3.7 | 2.7; 16, 7.4, 2.3; 3.7 |
| finishes against their formulas | 1.2 | 1.4 |
| silhouettes: pixels per frame, all on an edge | 3 at most | 4 at most |
| picking, of 1,536 | 1,536, 1,534 in Safari | 1,534 |

The hosted Macs with an Intel processor do not pass: on macOS 15.8 their
paravirtual device gives Chrome and Safari a WebGL context that cannot say its
own precision, and in Firefox the wall under the spot is 1.8 bytes off the law
where 1 is allowed. That device is not a graphics card one meets, and nothing
was changed for it.

These Macs are few and a job may wait in vain for one, so this one is started by
hand (`.github/workflows/graphics-processor.yml`). The page
`web/examples/render-contract/index.html` runs the same witness in whatever
browser opens it, and shows the report. No speed is measured or claimed, on any
machine.

### Context loss and what stays alive

In the same browser run:

- the WebGL context is lost for real (`WEBGL_lose_context`) and restored:
  the next frame is the frame before the loss, byte for byte;
- every WebGL object created and deleted on the context is counted. After
  twelve mounts and disposals on one canvas, and after the lost context,
  nothing is alive: no buffer, vertex array, program, shader, renderbuffer,
  texture or framebuffer;
- the same scene mounted right after a scene with a trail is the same frame, and so
  is one mounted on a context that another renderer left blending, writing no depth
  and showing the far sides.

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

No speed is measured or claimed here.

## Reproduce

```sh
cd web && node --test test/render-contract.test.mjs test/render-colour.test.mjs   # 11 tests
cargo test -p this-3d-optics --test perspective_motion --test lit_reference --test matter_reference --lib   # 47 tests
node web/examples/render-contract/generate.mjs --check       # the stored reference is current, byte for byte
node web/examples/render-contract/lit-generate.mjs --check   # so are the lit scenes and what the law says of them
cd web && CHROME_PATH=… node scripts/render-colour-browser.mjs   # a real browser, all of it
node scripts/render-colour-browser.mjs gecko webkit --only=matter:spot,finishes   # others, and parts of it
```

29 controlled defects under #318 (`scripts/check-controlled-defects.mjs --issue
318`), five more under #172: a term of the law left out, a material or a lamp
handed over wrong, a finish that ignores what it is asked, instances and picking.

## Limits

- **Metals differ between the renderers** by what the table says. Textures, reliefs,
  varnish, cloth, holes and veils are compared in scenes of their own:
  [same-picture.md](same-picture.md).
- A metal of the tracer mirrors as a perfect mirror, dimmed; it does not blur.
  A clear interface does not mirror the scene at all, only lamps.
- Point and spot lamps cast no shadow. One directional lamp may, from one map:
  `cascades` above 1 is admitted and drawn as 1.
- The fogs `exp` and `height` are drawn as `exp2`.
- The count of live objects sees creations and deletions, not bytes: it
  proves nothing is left, not how much memory a scene takes.
- **Before Three r186 WebGL draws another law**, by what the second table of
  [Engines and machines](#engines-and-machines) says.
- **Pixel centres only**, at 48 × 32, but for the finishes without a formula
  (192 × 128). No sub-pixel coverage.
- Assets, parenting and non-uniform scale are not in these scenes.
- A surface cut open by the near plane is only exercised where both sides
  draw nothing behind it (back faces of a closed mesh). Open or double-sided
  meshes under clipping are not covered.
- No timing.
