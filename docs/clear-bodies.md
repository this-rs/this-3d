# Clear bodies, and the light they gather

Light that goes through a liquid or a piece of glass is bent where it comes in,
fades along the way it really goes, is bent again where it leaves, and is
gathered here and missing there on what lies behind. Both renderers follow it:
the [Rust tracer](hybrid-optics.md) for each ray, and Three for each pixel of the
body, from pictures, or by the law of the tracer itself. This is the rendering part of
[#336](https://github.com/this-rs/this-3d/issues/336).

```js
const scene = {version: '2', nodes: [floor, {...film, castsShadow: true}], materials: [stone, liquid],
  lights: [{kind: 'directional', direction: [.3, -1, 0], castsShadow: true, shadow: {caustics: true}}]};
const view = mountSceneV2(canvas, scene, {light: 'followed'});
```

- **`light: 'followed'`**, a choice of the mount, draws every clear node of
  the document this way. Left out, Three draws them its own way: one `thickness`
  for the whole of a body, and nothing of the scene in its faces.
- **`light: 'traced'`** follows each ray through the document instead, from every
  surface: a body shows what no picture does, another body behind it or in its face, and
  its shadow is tinted. It is [the tracer's law](same-picture.md#by-the-law-of-rays), and
  costs more. Catalogue assets, letters and objects of your own are not seen by those
  rays; for these, and for speed, there is `followed`.
- **`shadow.caustics: true`**, in the document, tells the lamp that casts shadows
  to go through the clear nodes that cast one, in both renderers. Left out, they
  cast the black shadow of anything else in Three, and a tinted one in the tracer.
- **Roughness** above 0.045 makes a clear body rough: it is looked through facet by
  facet, sixteen of them for each pixel. `{facets: 64}` for the mount and
  `Renderer::set_facets(64)` for the tracer ask for more: a power of two, the same
  facets in both.

In a scene that you made yourself with Three:

```js
import {createClearBodies} from '@this-rs/3d/clear-bodies';
import {createCaustics} from '@this-rs/3d/caustics';

const caustics = createCaustics(renderer, scene, lamp, meshes), bodies = createClearBodies(renderer, scene, camera, meshes);
// Before each frame, in this order:
caustics.update(); bodies.update(); renderer.render(scene, camera);
```

The meshes are closed, with one `MeshPhysicalMaterial` that has some
`transmission`. Both put everything back on `dispose()`.

## How Three does it

A rasteriser can only look at pictures. Before a frame, some are taken without the
clear bodies: the scene from the eye, with its depth; the same from behind the
mirror that a flat face makes; all around a body that is not a flat sheet; and of
the bodies alone, the sides that look at the eye and those that look away. Each
pixel of a body then follows its own ray:

1. Fresnel's share is sent back, and looked for in the mirror's picture or around.
2. The rest is bent (Snell) and led to the side it leaves by. For a box, a sphere, a
   cylinder or a capsule that Three made, and for the primitives of a document, that
   is worked out from their shape (`web/src/clear-solids.js`). For any other body it
   is the nearest of the planes that the pictures of the sides hold along the way.
   Beer and Lambert's law takes what the liquid keeps over that distance. Something
   that stands in the liquid, or lies against it, is met first.
3. There it is split and bent again, and goes on to what the picture of the scene
   shows, taken for flat there: exact on flat things after one look, looked at again
   up to eight times. Where the picture shows the sky, the sky is worked out for the
   way of the ray. What is turned back goes on inside, twelve times at most.

A rasteriser puts the corners of a triangle on a grid a little finer than its
pixels, some on a sixteenth of one, and the depths it draws are off by as much: a
tenth of the thickness of a film that is seen at a slant in a small picture. So the
pictures of the sides hold, beside the way each looks, how far its plane is from
that depth, and what lies within a tenth of a pixel of a side is against it. Two
faces of your own scene that lie closer than that are still told apart by nobody:
lay plates side by side, not one on another by a hair.

A rough face shows a pixel its facets by the distribution of those that it can see
(GGX; Dupuy and Benyoub, 2023), spread evenly over the pixel's own (Sobol, 1967)
and moved from one pixel to the next. The tracer takes the same facets in the same
pixels, so the grain itself is one.

Caustics: the lamp's light is cut into thin beams, a grid of up to 512 × 512 for
each body, and each corner is followed the same way to what it falls on: through a
box, a ball, a rod or a capsule where its sides are, through any other body by two
pictures of its sides. A beam is drawn where it falls, with the light it holds over the
surface it covers there, and all of them are added up. Each texel takes the part of a
beam that falls in it, to the thousandth: a beam is about as wide as a texel, and one
that was only drawn where it held the middle of one left a tenth of them more than 10 %
off, some a hundred times too bright, and others from one graphics processor to the
next. Where the four corners of a beam came by different faces, each answers for the
quarter that is next to it, and so where two of them fall on two floors, one above the
other. A lit material asks that picture what comes from the lamp, and a coarser one, four
times as wide, what falls far from the bodies. Both are made again only when the lamp, a
body or what they light has moved.

What a beam can fall on is what the lamp sees, in a picture around the bodies and in one
four times as wide. The beam is followed to the plane of what it is over at first, in 64
steps for what stands in that way or ends before it; from there on, if it met nothing, as
far as the lamp sees. So a floor that is higher or lower, near the body or far, has its own
light, and a gap between two lets it through.

In the tracer (`crates/optics/src/caustics.rs`) the beams, 256 along the longer side of
a body, are kept with how wide they are where they fall; a point that is lit asks which
of them pass through it.

## What is verified

```sh
node web/examples/liquid-light/generate.mjs --check          # fourteen frames, and what the laws say of them
cargo test --locked -p this-3d-optics --test liquid_light    # the tracer against the laws, on finer ones too
cd web && node --test test/clear-bodies.test.mjs             # the laws against closed forms
cd web && node --test test/film-optics-wasm.test.mjs         # the tracer in WebAssembly against the native one
cd web && node scripts/liquid-light-browser.mjs blink gecko webkit   # three browsers against both
```

**The laws** (`web/examples/liquid-light/laws.mjs`) are written apart from both
renderers, for films. `roughFace` sums over the facets of a face what light comes
through it from each side of an edge. `gathered` follows rays down through a wave
and works out how much closer they are where they land than where they came in.

| The tracer | Against | Measured |
| --- | --- | --- |
| Light under a wavy film: 10 cm over the floor; 30 cm; at 25°; on the floor | the map of the rays, at every pixel | 0.1; 0.4; 0.2; 0.01 % on average; 0.3; 1.5; 0.5; 0.06 % at most, on peaks of up to twice the light |
| Past the focus, where the light folds | the same, where it is less than three times as strong | 0.8 % on average, 2.7 % at most |
| A ball of glass over a floor | as much light around its foot as came in, less what its two faces send back | within 1 % of its disc |
| The shadow of a plate over a film, and under it | Snell's law | its edge within 3 mm |
| Rough faces, 16 facets | the sum over the facets, down a column of the picture | 0.011 at most, of a light side of 0.9; 0.003 with 128 |
| Even light all around a rough body that keeps nothing | nothing is lost, nothing is made | 99.5 % at least |

**Three against the tracer**, in sRGB bytes, on the pixels of one surface that have
only it around them. `beyond` counts those further off than 2, and than what the
tracer's picture changes by from a pixel to the next. The figures are the same to
the third digit in Chrome 158, Firefox 162 and WebKitGTK 2.52.6 over one software
rasteriser (llvmpipe). SwiftShader, whose grid is sixteen times coarser, keeps them
but for the film, 3.5 at most, the block, 98 beyond, and the rod, 8.

| | Pixels | Middle | Beyond | With one thickness: middle, beyond |
| --- | --- | --- | --- | --- |
| The film of the [reference](film-scene.md), 0°; 50°; 75° | 4,324; 4,002; 1,564 | 0.14; 0.11; 0.31 | none, 2.5 at most | 10.7; 17.1; 24.3, nearly all |
| Ripples of 1 mm over stripes, a panel in their face | 5,452 | 0.36 | 27 | 27.9; 3,289 |
| A rough film on two plates, or held over them | 1,316 each | 0.24 to 0.32 | 2 at most | |
| Glass: a ball; a block; a rod | 657; 821; 869 | 0.4; 0.4; 0.3 | 16; 92; 5 | 2.8; 14.4; 11.8 and 376; 580; 683 |
| The floor they stand on, with the light they gather | 8,296 | 0.35 | 1 | |
| The floor beside the same three, held high under a lamp at 45°, by a map of 256 texels | 13,906 | 0.35 | 20 | |
| The same over three floors: one 30 cm higher, and beyond a gap one 40 cm lower | 5,056; 2,596; 2,950 | 0.31; 0.38; 0.29 | 13; 4; none | |

On these floors all the light is there: what the pixels hold is what those of the tracer
do, within 0.08 % on the first and 0.3 % on the last.

**Weighed, against rays followed one by one** (`throughBall`): what a ball of glass sends to
each of a few places, summed in the two pictures of 1024 and 256 texels.

| | By the pictures, next to the rays |
| --- | --- |
| Under a lamp at 45°: the first floor; one 30 cm higher; the side of that one; one 40 cm lower, beyond a gap | + 0.3; − 1.5; − 0.9; − 2.3 % |
| Straight down, on a floor at the focus of the ball, where thousands of beams are added up in one texel | − 0.3 %; − 1.1 where a device rounds each sum of half floats down (llvmpipe) |

Until 24 December 2026 the floor around the bodies was taken for what lies beyond it too: that
last floor had four and a half times its light, and 653 of its pixels were beyond.

With nothing around such a body but a sky, none is beyond and the worst is 0.6 byte
off, for a box, a ball, a cylinder and a capsule, smooth or rough: see
[same-picture.md](same-picture.md#clear-solids).

The same run asks for `traced` (`--light=traced` for that alone): then none is beyond on
the ripples, the rough films, the ball, the block nor the rod, the film is within 0.6
byte, and the gathered light within the same figures as above, for it is looked up in the
same picture.

**Three against the map of the rays**, the light on the floor under a wavy film:

| The film | Middle | At most |
| --- | --- | --- |
| 10 cm over the floor; 30 cm | 0.4 %; 0.5 % | 1.3 %; 2.1 % |
| 10 cm over it, the lamp at 25° | 0.5 % | 2.5 % |
| Twice as steep: the floor is past the focus | 0.8 % | 2.3 % |
| On the floor, which is in the liquid | 0.4 % | 1.2 % |

In the same run a context is lost and restored, a body moves and comes back, and
scenes are mounted and taken down: the picture is the same, and nothing is left
alive.

**On a graphics processor**, that of an Apple M1 through Metal, all of it passed on
2026-12-24 with the same thresholds in Chrome 159, Firefox 162 and Safari 27.2, and in
Chrome through Direct3D 11 on Windows, by its software device (WARP). One engine's
figures are the next one's: the film 0.14, 0.11 and 0.31 in the middle and 2.9 at most;
26 or 27 pixels of the ripples beyond; 17 of the ball, 92 to 98 of the block and 6 to 11
of the rod; one of their floor, and 19 of the other; the gathered light 0.4 to 0.8 % in
the middle, 2.5 % at most. Firefox on that Mac does not draw a view twice to the last
byte, whether its context was lost meanwhile or not: a few pixels are out by one or two.
[What a frame costs](liquid-costs.md#to-draw-it) there: 10 ms of graphics for ripples
that fill 1080 × 720, where one thickness takes 5.5; 12 for three bodies of glass and the
light that they gather, for 6.4; 57 while one of them moves.

106 controlled defects are kept with this page
(`node scripts/check-controlled-defects.mjs --issue 336`): a face that bends
nothing, a grain upside down, a beam as bright however wide it falls, a light that
stays behind when its body moves.

**In a Leptos page**, a film that Rust [runs down its tray](native-liquids.md) is
handed to a [`SceneView`](../crates/leptos/README.md#a-film-as-it-runs) as a
document, which the tracer draws in WebAssembly, then Three.

## Limits

- **Followed, Three only knows what it has seen.** What stands behind a thick body and is
  hidden from the eye, or outside the picture, is looked for in the picture taken
  around the body, which is coarser and seen from its middle: a ninth of the
  pixels of a block are off the tracer's. A sheet of liquid has no such pixels.
- The sides of a clear mesh of your own, or of instances, are found in pictures of
  them: a side that is seen aslant in a few pixels may be missed.
- One clear body is not seen through another, nor in its face, unless rays are `traced`.
  Each casts its own light: none is bent twice.
- Caustics are those of smooth faces: a rough body gathers light as if it were
  polished. A ray leaves a body after three turns inside at most. The light that a
  face sends back falls nowhere.
- `Backend::RustGpu` and `mountGpuOptics`, the tracer's shader without Three, gather no
  light: they refuse `shadow.caustics`.
- One lamp gathers: the directional one that casts the shadows.
- What hides a floor from that lamp is taken for solid down to it: the light that a body sends
  in under a table is lost, where the tracer lights the floor there. What stands in the way of a
  beam and is narrower than a sixty-fourth of its way may be missed.
- A place far from the bodies is told in texels sixteen times as wide as beside them.
- A graphics processor that draws no half floats (`EXT_color_buffer_float` or
  `EXT_color_buffer_half_float`) is refused by name, before anything of the scene is touched.
- No light that is scattered in the liquid, no foam, no colours split by a prism,
  no interference.
- With Three before r186, a lit floor is about 3 bytes brighter: see the
  [render contract](render-contract.md#engines-and-machines).
