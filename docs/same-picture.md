# The same picture from both engines

A document of the scene format can be drawn by Three in a page and by
the Rust tracer, natively or in WebAssembly. This page says where the two pictures
are the same, by how much, and where they are not yet. What the tracer leaves out of
a document it names, field by field: see
[Accepted but not rendered](scene-materials.md#accepted-but-not-rendered).

## Where it stands

| What a document says | The two pictures |
| --- | --- |
| Camera, place, solids, meshes, instances, hierarchy | the same surfaces at the same depth: [render-contract.md](render-contract.md) |
| `baseColor`, `roughness`, `emissive`, `ior`, `metallic`, and every lamp | the same within a byte: [below](#surfaces) and [the law](render-contract.md#matter-and-light). A metal of the tracer mirrors the scene besides, which Three's does not |
| Light from an emissive surface falling on a matte neighbour | [optional, counted on the processor](#direct-light-from-emissive-surfaces), natively or in WebAssembly. The default renderer and Three's screen materials show the emitter without this extra light |
| Textures, reliefs, projections, colours of a mesh, varnish, cloth, holes, veils | the same within a byte: [below](#surfaces) |
| `environment`: exposure and tones, fogs, skies, the light of a sky | the same within a byte: [below](#air) |
| What a metal mirrors of the scene; clear bodies, whatever stands around them, one behind another or one in another; the edge of a shadow where it is sharp | the same within a byte where the page follows rays (`light: 'traced'`, `mountGpuOptics`, `Backend::RustGpu`): [below](#by-the-law-of-rays). Not by the materials of Three |
| A clear box, ball, cylinder or capsule, smooth or rough, with its light followed (`light: 'followed'`) | the same within a byte as far as the sky is what stands around it: [below](#clear-solids) |
| Caustics | the same within a few bytes: [clear-bodies.md](clear-bodies.md#what-is-verified). `Backend::RustGpu` refuses them |
| `post`: occlusion, focus, bloom, trails, outline, grading, vignette, grain | the same within a byte: [below](#what-comes-after) |
| `effects`: particles, decals, trails, signs, water, mist, rims | the same within a byte, 8 on the rim of something round by the materials of Three: [below](#effects). The letters of a sign are drawn by a page with Three alone; the others name them |
| `asset` | [Cooked meshes](#bodies-by-reference) and a [bounded profile of static textured GLBs](bitmap-optics-pbr.md#same-glb-in-rust-and-threejs). Assets with joints or morphs still require Three. |
| `castsShadow`, `shadowExtent`, `shadow.softness`, `shadow.mapSize` | the same within a byte, 4 on what is hollow and leans by the materials of Three: [below](#the-shadow-of-the-lamp) |

A page has four ways to draw a document with its graphics processor:

| | What draws | What it cannot show |
| --- | --- | --- |
| `mountSceneV2(canvas, scene)` | the materials of Three, a shadow map, what a rasteriser sees: the way that costs the least | the scene in a metal; a clear body otherwise than by one thickness; what stands behind two of them; an effect in a mirror or behind glass |
| `{light: 'followed'}` | the same, and each pixel of a clear body followed through pictures of the scene | what those pictures do not show: [clear-bodies.md](clear-bodies.md#limits) |
| `{light: 'traced'}` | the law of the tracer, in a shader, on the surfaces that Three rasterises | letters, what a host adds, and an asset that moves by itself or has pictures and wears no material of the document are drawn by Three over it: no ray sees them |
| `mountGpuOptics(canvas)`; `Backend::RustGpu` from Rust | the same shader over the whole picture, without Three | the light that clear bodies gather, which it refuses |

The first two hold from Three r186 on: before, Three drew by [another law](render-contract.md#engines-and-machines).
The last two do not depend on it.

## Direct light from emissive surfaces

A red panel can illuminate a nearby receiver even in a scene with no lamps.
The tracer offers two ways to compute this direct light, natively and in
WebAssembly.
`render_with_direct_emissive` samples the hemisphere at the receiver and
reads the emission of the first surface each ray reaches. Small emitters can
fall between samples. `render_with_direct_emissive_area` instead samples each
emitting rectangle and checks visibility. It refuses other emitter shapes.
Both preserve the existing lighting when quality is zero.

The last three arguments are colour samples per pixel (1 or 4), quality
(32, 64, 128, 256 or 512 when enabled) and the maximum number of secondary
rays. Budget for width × height × colour samples × quality. For the area
method multiply that by the number of emitting rectangles. For example,
at 320 × 180 with one colour sample, quality 64 and two panels, the area
method needs a budget of 7,372,800 rays. The limit is 16,777,216 per frame.

The enabled paths require opaque, uncoated, nonmetallic materials of
roughness at least 0.25. They permit colour and emission textures and
refuse relief, roughness and metallic maps, fog, effects and postprocessing.
They add no indirect bounces. Neighbouring pixels use the same sampling
pattern, so partial shadows can show bands or steps. Three's screen
materials and the WebGL path omit this extra lighting, and the latter
refuses the option that asks for it.

Run `cargo test --locked -p this-3d-optics --lib trace::emissive` to
compare both estimators with dense numerical integration and check
occlusion, replay, rejection and the ray budget for multiple panels.

### In a page

```js
const rgba = optics.render(scene, 320, 180, {emissive: {quality: 64, maxSecondaryRays: 7_372_800, area: true}});
```

The option takes no `historyWeight`, and without it the picture is the one of
before. `mountThreeOptics` passes it on and shows the bytes as they are.

The two targets are held to each other on a hall that only four glowing panels
light, among forty things, at 96 × 54 and quality 64: the native tracer stores
its two pictures in `crates/optics/tests/fixtures`, and
`web/test/optics-emissive-wasm.test.mjs` draws them again in WebAssembly. The
panel pictures are the same byte for byte. The hemisphere has sines and
cosines, which two libraries may not round alike: there a value may be one
level off, at most one in a thousand.

### What it costs and how far off it is

`cargo run --release --locked -p this-3d-optics --example emissive_cost`
draws a room with forty things that stand between each other and four panels,
at 96 × 54 with one colour sample, and holds each quality to the densest
count, 512 cells of each panel. "Off" is the root mean square, over the
pixels, of the largest difference of a colour in linear light, as a share of
the mean light of the picture. Times are of one run on two cores of a
2.1 GHz Xeon.

| Sampled | Each | Secondary rays | Time | Off | Worst pixel |
| --- | --- | --- | --- | --- | --- |
| Panels | 32 | 663,552 | 116 ms | 2.7 % | 0.009 |
| Panels | 64 | 1,327,104 | 230 ms | 2.0 % | 0.006 |
| Panels | 128 | 2,654,208 | 455 ms | 1.5 % | 0.005 |
| Panels | 256 | 5,308,416 | 0.92 s | 1.1 % | 0.004 |
| Panels | 512 | 10,616,832 | 1.8 s | reference | reference |
| Hemisphere | 32 | 165,888 | 32 ms | 273 % | 0.290 |
| Hemisphere | 64 | 331,776 | 61 ms | 168 % | 0.209 |
| Hemisphere | 128 | 663,552 | 118 ms | 97 % | 0.103 |
| Hemisphere | 256 | 1,327,104 | 235 ms | 60 % | 0.062 |
| Hemisphere | 512 | 2,654,208 | 459 ms | 36 % | 0.037 |

Panels are sampled where they are: what is left of the error is at the
edges of shadows, and it goes down slowly with the number of cells. The
hemisphere misses emitters that are small as seen from the receiver, and
is still far off at 512 rays. Time grows with the rays and there is
nothing that keeps this mode at the pace of a screen. The whole run,
every row of the table, peaks at 14 MiB of resident memory: the rays are
not kept, and what one frame may cost is bounded by the budget that is
told with it. This is the native CPU path only: there is no such mode to
ask for in a browser or on a graphics processor.

The frames of the [real-time renderer](virtual-geometry.md), which work light
out by another way altogether, say the same of a glowing panel before a white
wall where nothing else is lit: at 688 places of the wall they give 101 % of
what is counted apart from both, this mode 97 %, and place by place each is
off by 3 % (`what_a_glowing_panel_throws_on_a_wall_is_what_the_tracer_says`).
That is one panel and one wall: it says nothing of what goes a second time
from one surface to another, which this mode leaves out.

## Surfaces

Everything that a document can say of a surface, in fifteen small scenes
(`web/examples/same-picture/scenes.mjs`); a field added to the format without a
place in them fails a test.

| Scenes | What shows |
| --- | --- |
| `patterns` | the ten procedural patterns and one with holes, at one texel a pixel, beyond the edge of the tile too |
| `matters` | textures of roughness, metal, emission and relief, each by itself and with a colour; which channel each reads; colours of a mesh; a varnish over a relief; a cloth |
| `wrapped`, `embossed` | the six solids that wear one texture, ahead and from above: which way it goes round each, where it starts, which way its relief leans |
| `projected` | `mapping: 'triplanar'` with a colour, a relief and a roughness, on solids that are turned and stretched, on instances and on a mesh without coordinates |
| `layered` | varnish smooth and rough, over a relief or not, cloth, and one over the other, on balls and sheets, under three kinds of lamp |
| `painted` | colours at the corners of a sheet, with a texture and a relief, from both sides |
| `cut`, `cut-shade` | holes that let the light of a lamp through, by coordinates and by projection, their shadows seen from above, and a veil that hides half of what is behind it |
| `placed` | every kind of lamp over solids that are in one another, turned by angles or by a quaternion, stretched, repeated, hidden, wound the other way |
| `arrows` | the one solid with edges all around it, from its point, from its side and from behind |

Each is drawn at 48 × 36 pixels by the tracer
(`crates/optics/tests/same_picture.rs`), and by real browsers through
`mountSceneV2` (`node web/scripts/same-picture-browser.mjs blink gecko webkit`). **No
pixel is set aside.** Where a small step to the side shows something else, the edge
of a texel or of a shadow, the tracer says how far that goes within an eighth of a
pixel, half a pixel for a shadow, and WebGL has to be within it. Where two faces meet,
a browser blends what each of them is at the centre of the pixel: there it has 24
bytes, for all but one edge in a hundred, or two in a small scene.

| sRGB bytes, of 255 | Pixels | Held to | Measured, Chrome, Firefox and WebKit over llvmpipe | SwiftShader |
| --- | --- | --- | --- | --- |
| Inside a face | 20,294 | 2 | 1.5 at most | 1.5 at most |
| the middle one, on the surfaces | | 0.5 | 0.38 to 0.44 | 0.38 to 0.44 |
| Where faces meet | 5,626 | 24, one in 100 or two beyond | 8 at most, and one of an arrow 46 | 10, and a few of them more |

Half a byte is the rounding of a byte.

**The textures are the same bytes.** The Rust tracer makes the 128 × 128 texels that
the page hands to its graphics processor by its own code: 21 patterns read as colours,
as numbers and as slopes have the same sums over their 65,536 bytes.

## Air

What is between the surfaces and the eye, and behind them, in nineteen scenes of the
same size, held the same way:

| Scenes | What shows | At most, all three browsers |
| --- | --- | --- |
| `tones-*` | light from a hundredth to eight times white through each of the six curves, `exposure: 1.3`, and an empty background beside it | 0.5 |
| `fog-between`, `fog-dense` | posts further and further away on a floor, a veil before the nearest; a fog that starts and ends, one that is everywhere, under a sky | 0.6 |
| `sky-slope*`, `sky-straight` | a sky of three colours, over the horizon and under it; seen by parallel rays it is of one | 0.5 |
| `sky-day*`, `sky-evening` | the sky of the sun and the air, its disc, its clouds | 1.6 |
| `lit-by-*`, `lit-metal*` | six surfaces, then a metal, with no lamp but the sky: of three colours, of one, by day | 1.3 |

Nine of them are drawn again with a finish that changes nothing (`post: {grading:
{}}`): a picture does not depend on the passes that come after it. One loses its WebGL
context, and the light of its sky with it: restored, it is the same to the byte.

By day the page's sky is Three's own (`three/addons`, r187) within a byte, held to it
in the same run; the tracer's is worked out apart from both, and its clouds are the
same. What a page works out by itself, for an empty background or a lamp, is held to
the tracer's in 1e-7 (`crates/optics/tests/fixtures/air-reference.json`).

SwiftShader rounds the noise of the clouds another way: up to 2.7 bytes at the edge of
a bright one, where 4 are allowed.

## Clear solids

Ten scenes with one clear body and nothing but a sky around it: a box, a ball, a
cylinder, a capsule, a thin sheet that lets three fifths of the light through, two of
them rough, one in a fog. Light goes in, turns from side to side up to twelve times,
and comes out somewhere: the two pictures are 0.6 byte apart at most, on 15,463
pixels, and the grain of a rough body is the same grain, facet for facet.

That is what following light through a body is worth when its sides are known. What it
meets outside is another matter: [clear-bodies.md](clear-bodies.md#limits).

## By the law of rays

The tracer is written twice: in Rust for a processor (`crates/optics`), and in GLSL for
a graphics one (`web/src/rays-shader.js`). One text of the second is drawn with by a
page on Three's surfaces (`web/src/rays-three.js`), by a page without Three
(`web/src/optics-gpu.js`) and by Rust in a page (`crates/leptos/src/gpu.rs`). What the
document says is written where that text reads it by JavaScript, from what Three has of
it at that moment, and by Rust, from the document: the two say the same numbers
(`crates/optics/tests/fixtures/rays-reference.json`), and what a host moves, paints,
hides or lights otherwise is so for a ray too.

All the scenes above are drawn both ways as well, and thirteen more that only a ray can
draw: metals smooth and rough, with a texture, facing each other, under a sky, in a fog;
clear bodies in a row, one in another, of every shape, between veils and a mirror, seen
from inside, and their shades; the shade of each solid; highlights narrower than a pixel.

| sRGB bytes, of 255 | Held to | Measured in Chrome, Firefox and WebKit over llvmpipe, and with SwiftShader |
| --- | --- | --- |
| Inside a face: 57 scenes, every pixel | 1 | 0.6 at most |
| the same under a sky with clouds, three scenes | 4 | 1.6 at most |
| Where faces meet, on Three's surfaces | 24, one in 100 or two beyond | a pixel or two at 20 to 44 where a flat piece stops before the round side that it stands for |
| Where faces meet, over a whole picture | 1 | 0.6 at most |

The same run passes with the same limits on an Apple M1, a hosted machine, through Metal,
in Chrome 159, Firefox 162 and Safari 27.2 (`--gpu`), and on Windows in Chrome 159 through
Direct3D 11, in software there. The first had shown what no software
rasteriser did: a graphics processor that multiplies and adds at once finds less than
nothing under a root that is of nothing, and what is quite rough was black under a sky.

At 600 × 400 with four rays a pixel, a glass solid over a striped wall differs from the
Rust tracer's bytes on 173 to 369 of 240,000 pixels, nearly all by one
(`web/scripts/optics.cjs`).

It costs what following every ray costs, and is asked for, not the default:

| ms a frame | Materials of Three | `followed` | `traced` |
| --- | --- | --- | --- |
| Apple M1, hosted, 1280 × 720: a room of plain things | 1.6 to 2.4 | | 60 to 75 |
| the same in metal | 1.8 to 2.2 | | 57 to 70 |
| a room of clear bodies | 5 to 6 | 8 to 14 | 154 to 190 |
| 1,200 solids and 14,000 triangles | 4 to 6 | | 156 to 168 |
| A software rasteriser, 320 × 180: the first room | 15 | | 108 |
| in metal | 18 | | 114 |
| of clear bodies | 28 | 83 | 453 |
| the 1,200 solids | 444 | | 1,310 |

**A crowd of effects.** What a ray goes through is found one after the other, from the
nearest on, under a tree. Behind each other in one pixel, the hundred puffs of a smoke had
the tree searched a hundred times. The rays that go as the eye sent them find particles and
signs in lists instead: one for each of 32 × 18 parts of the picture, in order from the
nearest on, written again for each picture. Only a ray that was turned searches the tree for
them. A mist is cut once for each ray, whatever stands in it. At 320 × 180, a software
rasteriser took 4,790 ms for a thousand sparks and puffs in two mists over a pool, and takes
133.

**What its compiler makes of it.** Chrome and Firefox hand their shaders to Direct3D on
Windows, whose compiler puts every call in line and is lost in a loop that stands in
another: with one loop too many it was still at it after ten minutes. So each search is
written once, is one loop, and is called from one place. On a hosted Windows machine,
through Direct3D 11, a view of plain solids then takes 3.4 s to compile, 5.1 with clear
bodies, 6.3 with textures, 10.4 with clear meshes and 18.6 with all that at once; the
shader that it replaces, which had neither, took 5.7. A page on Three's surfaces takes
5.0 to 7.9, and 13 to 21 with particles, mists and water. Where Direct3D is not in the
way it takes less than a tenth of a second. That is once for each set of features, when
a first picture is asked for.

267 controlled defects are kept with this page (`node
scripts/check-controlled-defects.mjs --issue 364`): a relief that leans the other way,
a hole that stops the light, a varnish that takes nothing, a veil or a fog mixed as the
screen shows it, a sun that is lit twice, a mirror that ends too soon, light lost between
one clear body and another, a tree of triangles deeper than a ray can remember, a host
that is not heard, a spark over the smoke before it, a sign that does not turn in a mirror.

## The shadow of the lamp

One lamp of a scene may cast shadows. Where it does, and how soft their edge is, is one
law, which the tracer has in Rust (`crates/optics/src/shade.rs`), the rays of a page in
`web/src/rays-shader.js`, and the materials of Three in `web/src/shade.js`:

- **It casts in a box** around the origin, turned to it: `shadowExtent` metres each way
  across its light (8 where that is not said), and four times that and 10 along it, up and
  down. For a sharp shadow, a point outside the box gets all of its light. For a wider edge, each of the 64 places outside the box gets all of it.
- **Without `softness` the edge is sharp.** The tracer has it where it is; the map of a
  page has it in parts of `2 × shadowExtent / mapSize` metres, and the materials of Three
  mix it over one of them each way.
- **With one, the share of its light** that comes to a point is the mean of what 64 places
  around it see: hidden or not, or through what is clear. They fill a disc across the
  light, `softness` parts of a map of `mapSize` a side each way (1,024 where the document
  asks for none), whatever the page draws: at 16 parts of 512 over 8 metres, a quarter of
  a metre. The edge is as wide under something near as under something high, unlike that
  of a real lamp.
- **These places are in the plane of the surface**, each nearer to the lamp by a sixteenth
  of how far aside it is. A floor that leans does not shade itself.
- **A face that looks away from the lamp is not in its own shade**, unless its solid is
  seen from both sides. A relief lights it by how it leans, and the smooth normals of a
  mesh by how round they say it is: the light fades out there, and does not stop at the
  edge of a face.
- **With `caustics` it is sharp**, and the tracer names the `softness` that it leaves.

Ten scenes: a block, a post, a ball and a wall under a wide edge and under a narrow one;
a ball, a capsule, a sheet with hollows, an arrow and a bar under a lamp that slants; a
lamp overhead, above a sheet that leans; a floor wider than the box, under what is in it
and what is too high; balls of few sides and a block with a relief, whose faces look away
from the lamp by a little, sharp, soft, and from so near that a part of the map is wider than
a pixel, beside a sheet with hollows; and all that in a mirror and under a clear ball.

| sRGB bytes, of 255 | Held to | Measured in Chrome, Firefox and WebKit over llvmpipe, and with SwiftShader |
| --- | --- | --- |
| Where rays are followed | 1 | 0.5 |
| By the materials of Three | 2 | 1.4 |
| the sheet with hollows | 4 | 3.1 |

The tracer is also held to the formulas (`crates/optics/tests/shadows.rs`): the part of a
disc that is past a line, at every angle, within three places of the 64; the same under
a roof at one metre and at nine, and on a floor that leans by 60 degrees; a bar that is a
fifth as wide as the disc; the four sides of the box, and its top.

A page that follows rays asks once whether anything stands within the width of the edge,
and follows 64 where something does. From the call to the pixels, for the room of plain
things with a sharp edge, then with one 19 centimetres wide each way:

| ms a frame, sharp, then soft | Materials of Three | `traced` |
| --- | --- | --- |
| Apple M1, hosted, 1280 × 720, Chrome 159 | 5, 7 | 85, 200 |
| Firefox 162 | 10, 11 | 132, 199 |
| Safari 27.2 | 6, 7 | 63, 202 |
| Windows, Direct3D 11 in software, 320 × 180 | 8, 19 | 21, 180 |
| A software rasteriser, 320 × 180 | 15, 41 | 108, 379 |

## What comes after

`post` is a list of finishes over a picture that is drawn. Each is a pass of ours
(`web/src/finish-shader.js`), run by Three (`scene-post.js`), by the view that has no
Three (`optics-gpu.js`) and by Rust in a page (`crates/leptos/src/gpu.rs`), and worked
out by the tracer with a processor (`crates/optics/src/finish.rs`). All of them know the
light that a pixel sends and how far what it shows is, and nothing else.

Twelve scenes, one for each finish or two, one with all of them at once, one on a hill whose
triangles are a hand's breadth under it:

| sRGB bytes, of 255 | Held to | Measured in Chrome, Firefox and WebKit over llvmpipe, and with SwiftShader |
| --- | --- | --- |
| grading and vignette, under the curve of ACES | 1, 2 by the materials of Three | 0.6; 0.9 |
| grain | the same | 0.6; 0.8 |
| outline | the same | 0.7; 1.4 |
| bloom | the same | 0.6; 0.9 |
| occlusion, seen in perspective, by level rays and on the hill | the same | 0.9; 0.9 |
| focus, the same two ways | the same | 0.6; 0.8 |
| what a thing that moves leaves behind | the same | 0.6; 0.8 |
| all of them | 2 | 1.3; 1.1 |

The page looks at one place of each pixel there (`samples: 1`), as the tracer does. With
the four that it has otherwise, edges are as smooth as four make them. The view and the
tracer have four rays a pixel for the asking: how far things are stays that of the middle.

Each is also held to its formula by itself (`crates/optics/tests/finishes.rs`): a picture
of one colour through a grade, a step of brightness under an outline, what the bells of a
bloom keep, a spot that loses no light out of focus, a trail picture by picture, the
corner of a wall and a floor, darker than what is open and never by more than the wall
hides.

## Effects

What is light and nothing else, by the law that [scene-effects.md](scene-effects.md#what-an-effect-is)
tells, in thirty-six scenes:

| Scenes | What shows |
| --- | --- |
| `effect-sparks`, `-puffs`, `-beads`, `-budget` | particles of each emitter and mark, on a node that is turned and stretched, that hide or add, among things that stand before them and behind; four that share a budget |
| `effect-laid`, `-signs`, `-trail` | decals of four patterns, on a floor, a wall and a node; the five icons; a ribbon behind a ball that has been in five places |
| `effect-water`, `-water-along`, `-water-from-below`, `-mist`, `-mist-around` | waves, foam and what is under them, from above, across the crests from just over them, and from under; a box of mist with its noise and shafts, with things in it, and with the eye in it |
| `effect-rims`, `-shells`, `-shell-of-an-arrow` | rims of a ball, a box, a capsule, a cylinder, an arrow, a card and a mesh, turned, stretched, two on one |
| `effect-mirrored*`, `-through-glass`, `-through-rough-glass`, `-in-glass`, `-past-a-veil` | all that where a ray was turned: in a mirror, behind clear bodies and in one, with the eye in one, past a veil and a hole |
| `effect-in-fog`, `-by-day`, `-finished` | under a fog, a sky and tones, and before occlusion, focus and bloom |
| `effect-one-smoke-in-another`, `-in-mist`, `-under-water`, `-together`, `-about-a-pane`, `-as-far` | one in another and one through another: sparks of three emitters, a pool, two mists, a mark, a sign, a rim, and a veil; a sign and a mark in one plane, whichever comes first |

Five of them are seen by level rays as well, each at a moment, and each is drawn the three
ways like all the others, but for eight that only a ray can draw.

| sRGB bytes, of 255 | Held to | Measured in Chrome, Firefox and WebKit over llvmpipe | SwiftShader |
| --- | --- | --- | --- |
| Where rays are followed, inside a face: 51,455 pixels | 1 | 0.6 at most | 0.6 |
| where faces meet, over a whole picture: 9,025 pixels | 1 | 0.5 | 0.5 |
| the same on Three's surfaces | 24, one in 100 or two beyond | 0.8 | 0.8, and one pixel in each of four scenes at 71 to 136 |
| By the materials of Three, inside a face | 2 | 0.8, and 1.3 by day | 1.9 |
| the rims of round solids | 8 | 7.3 | 6.3 |
| where faces meet | 24, one in 100 or two beyond | 21 | the same four pixels |

Where a surface, a wave or the sheet of a pool ends is an edge like another, as above. What
is under water is seen in a light that is another one a little further: the tracer looks two
ninths of a pixel aside there, and not one, for what a texel may show.

Each is also held to its formula by itself (`crates/optics/tests/effects.rs`): a mark and one
that adds; two signs whichever comes first; a mist by its metres, to a wall, from inside, with
a sign half way through it, and its shafts; still water at a third of a right angle from the
sky and the deep; a rim by the slant of its shell; all that in a mirror, in a body that takes
light and past a veil; a trail as wide and as seen as it is young.

What they cost, from the call to the pixels: a few things, then the same with a thousand
sparks and puffs, two mists and a pool.

| ms a frame, without them, then with them | Materials of Three | `traced` |
| --- | --- | --- |
| Apple M1, hosted, 1280 × 720, Chrome 159 | 5, 62 | 37, 100 |
| Firefox 162 | 7, 87 | 74, 178 |
| Safari 27.2 | 4, 65 | 32, 95 |
| A software rasteriser, 320 × 180 | 4, 402 | 21, 133 |

On the materials of Three a smoke in a mist costs more than both do: 12 ms for the smoke
alone in Chrome, 8 for the mist, 31 for the two, since each puff is told how much of the mist
stands before it and is drawn over the others.

## Bodies by reference

A node that shows an `asset` has none of its points in the document: a catalogue has them,
approved by the digest of their bytes. A page decodes them with Three's own loader, and the
tracer with a reader of its own (`crates/optics/src/static_assets.rs`), which takes what the
[cooker](mesh-authoring.md) writes and refuses the rest by name.

The [bitmap comparison](bitmap-optics-pbr.md#same-glb-in-rust-and-threejs)
also checks the opaque PBR material of the GLB itself. In the Three screen
path a textured metal can reflect a uniform background. A nearby object
visible in that metal still requires rays.

| What a node says | What is drawn |
| --- | --- |
| `asset` alone | the asset in the material of its file: for a cooked one white, as rough as may be, under the colours of its corners if it has any |
| `asset` and `material` | all of it in that material of the document, whatever slots it is made of, varnish, cloth and glass included. One with textures needs an asset that has coordinates, or `mapping: 'triplanar'`; `vertexColors` one that has colours |
| `instances` | refused: several nodes show one asset |

| Path | Where it is given the catalogue |
| --- | --- |
| Three, waiting for the models | `mountSceneV2WithAssets(canvas, scene, {assetCatalog})` |
| Three, at once | `mountSceneV2(canvas, scene, {assets})`, with `assets = await prepareSceneAssets(assetCatalog)`: decoded once, whatever is built of it |
| The tracer's shader | `mountGpuOptics(canvas).render(scene, w, h, {assets})` |
| The tracer in WebAssembly | `renderer.render(scene, w, h, {assetCatalog})` |
| The tracer in Rust | `Renderer::set_assets`, `ColorRenderer::render_with_assets`, `GpuScene::with_assets` |
| [Leptos](../crates/leptos/README.md#bodies-by-reference) | `<SceneView assets=…>`, for its three backends |

Six scenes hold them to one picture: `asset-several` (as it comes, in colours, in a material
and stretched), `asset-worn` (by coordinates, projected, varnished over its colours),
`asset-seen` (in a mirror, and as one), `asset-clear` (as clear bodies, one of two slots),
`asset-parented` and `asset-rims`. Their three bodies are what an editor would have made of a
ball, 520 triangles each, and a box whose edges are sharp.

| sRGB bytes, of 255 | Held to | Measured in Chrome, Firefox and WebKit over llvmpipe |
| --- | --- | --- |
| Where rays are followed, inside a face: 8,459 pixels | 1 | 0.6 at most |
| where faces meet, over a whole picture: 1,909 pixels | 1 | 0.5 |
| By the materials of Three, inside a face | 2, and 8 on a rim | 0.8; 2.7 on a rim over SwiftShader |
| The same body with its points in the document, by each way of a page | 2 | 0 |

The same documents are accepted and refused by both, to the thirty-third node that shows
one: `crates/optics/tests/fixtures/scene-parity.json`. A [revision](asset-revisions.md) of
an asset wears what its node does, under the same shadows, in the same light that glass
gathers, and with its rim around it.

## What had to change

- **The tracer samples textures.** It took each for its mean, and left reliefs,
  projections, varnish, cloth, colours of a mesh and holes out. A surface is now seen
  through its skin at the point that a ray meets, in shadows and mirrors too.
- **A highlight is as wide as the pixel that shows it.** Three makes a curved surface
  rougher by what it turns from a pixel to the one that a graphics processor shades
  with it. The tracer does the same, for the surfaces that the eye sees first.
- **What a bounce loses** is read in the same table by both: the tracer had fits, half
  a hundredth off on rough metals.
- **Veils are mixed in light.** On a canvas, WebGL mixes a half-hidden colour as the
  screen shows it, and with a finish as light: two pictures of one document. While
  something that lets through shows, `mountSceneV2` goes through light, with a finish
  or without. A scene of opaque things is drawn straight on the canvas, as before.
- **A projected material casts the shadow of its holes.** Three looked them up by
  texture coordinates, where they are not.
- **The tracer has an air.** It drew every scene on one dark colour. It now has the
  fogs, the skies, the curves of tones and the light of the sky, which it gathers from
  the same maps, as coarse as those that the page has its graphics processor make.
- **A sky is worked out for the way one looks**, by our own shader, and no longer
  painted on a box or in a picture of 64 rows. It is the same with every version of
  Three, has no size that a camera could leave, and is of one colour to a camera of
  parallel rays.
- **The disc of the sun is a lamp** where a sky lights: it was baked in a map that is
  too coarse for it, as a white blur around it. It casts no shadow.
- **Fog is light.** It was mixed with colours ready for the screen, unless a finish
  followed: two pictures of one document. It is mixed in light in every scene, which
  shows more of it over dark things.
- **An empty background takes the exposure and the tones** of the scene, which it did
  only with a finish.
- **Light turns longer in a clear body.** The tracer let go of it after six faces, and
  Three after five sides: a glass block lacked up to 4 bytes of what it sends. Both
  follow it for twelve. A body that lets a part of the light in takes that part once,
  where light comes in, and not again where it leaves.
- **The light of a sky is the tracer's whatever draws.** Before its version 187 Three
  lays it out on a sheet that is coarser: up to 2.5 bytes on what is rough. Where rays are
  followed the page draws its own maps then, by the shader that a view has for them.
- **Finishes are ours.** They were those of `three/addons`, another one with each version,
  and the tracer had none. On a picture of 480 × 320, grading, vignette, outline, bloom and
  trails are what they were within a byte. Occlusion is another on 0.8 % of the pixels, by
  31 bytes at most, and focus on 0.2 %, by 28: at the edges of things, where the depth of
  the pixel itself is now looked at. A grain is another draw, by whole numbers.
- **An outline has the colour it was given.** It was drawn with that colour as light on a
  screen, darker for every grey.
- **An arrow has edges.** On a page its shaft, the back of its head and its point were
  shaded as one round thing: up to 105 bytes away from what they are, on 45 of the 1,376
  pixels of a scene of three. Each of its sides now has corners of its own.
- **The shader of the tracer is the tracer.** It drew 24 solids at most, one clear body,
  no mesh, no texture, no sky and no veil, and said so. It draws what the tracer draws.
- **An effect has the colour it was given**, and is mixed as light. The light of a decal, a
  sign, a trail, water, mist or a rim was taken for a colour of the screen, darker for every
  grey, and under a finish that of a particle was brighter: two pictures of one document,
  and none of them the colour it says.
- **What is nearer is over what is further, for effects too.** A page drew each kind whole,
  by where its middle was, and the sparks of one emitter in the order they were sent in: a
  spark over the smoke before it, a pool over what stands before it. Every square is now
  in its place, and all of them know what of a mist and of the water is before them.
- **A mist is before what stands in it.** Where a surface was in it, there was none of it
  at all. It now goes as far as that surface does.
- **One sees the nearest wave.** Those behind it were seen through it.
- **Particles are squares.** They were points, which a graphics processor makes no larger
  than it likes, by the height of a picture that a host had to tell. The noise of a smoke, of
  foam and of a mist is made of whole numbers now, the same on every machine.
- **Shadows are where the map of a page has them.** The tracer cast them everywhere, and a
  page none of what stands higher than its lamp was held to be, `shadowExtent` metres or
  five. Both have the same box now, as deep above the origin as below.
- **The edge of a shadow has no grain**, and is where it is. Three asks five places of its
  map, turned from a pixel to the next, at one depth for all: a surface that leans would
  shade itself, and was looked up 1.8 centimetres beside where it is. Our own search is in
  every material of a scene that receives shadows. The tracer had no soft edge; on a page of
  `quality: 'high'`, whose map is finer, it was half as wide.
- **Light fades out round a ball of few sides, for the tracer too.** It stopped at the edge
  of the faces that look away from the lamp: up to 35 bytes from the page, on a mesh with
  smooth normals and under a relief.
- **An asset is a body like another.** The tracer drew one in the colour of a scene that says
  nothing, a pale blue, and a page in the white of its file; a page refused it a material,
  which the tracer took; no ray of a page met one; and only native Rust had them at all. A
  model of 200,000 triangles was too much for the tracer: it now admits what a page does.
- **A scene that looks at one place of a pixel does so on any canvas.** A canvas keeps what
  it was first asked for: `samples: 1` was not heard on one that had served with four.

## Limits

- With the materials of Three, a veil and an effect that go through one another are in the
  order of their middles; so are two mists, or two waters:
  [scene-effects.md](scene-effects.md#what-an-effect-is). By rays they are where they are.
- What is behind letters, in a page that follows rays, is all that the rays brought back,
  effects that stand before them included.
- A finish knows one distance for a pixel: that of what shows first there, a veil or a clear
  body included. What is behind those is shaded and focused as if it were where they are.
- A trail belongs to a renderer: it starts again when the size of the picture changes.
- Of an asset, the tracer reads what the cooker writes: one mesh, slots that all wear the same,
  no picture, joint, morph or node of its own. A page shows such models by Three, unless they
  wear a material of the document; and one that moves by itself is still for every ray.
- `quality: 'standard'`, whose textures are read at the nearest texel. `high` filters
  them, and draws rounder solids; the tracer does not filter.
- Round solids are polyhedra in Three. Patterns on them are wide here: a fine one is
  up to a hundredth of the radius aside.
- The widening of highlights is for what is seen first. In a mirror or through glass a
  highlight is as narrow as the surface makes it.
- The fogs `exp` and `height` are drawn as `exp2`, by both.
- A sharp edge of a shadow is mixed over a part of its map each way on a page: at the
  default, 1.6 centimetres. What is nearer to a surface than half of that casts nothing on
  it. A finer `mapSize`, a smaller `shadowExtent` or rays make it sharper.
- A line of light, a pixel wide and broken, may run along the foot of a wall that keeps the
  lamp from the floor before it. A browser that smooths its edges takes the colour of a pixel
  at its middle: where the wall already covers that middle, it is that of the floor *under*
  the wall, and what is inside a solid is not in its shade. Rays do the same there, and so do
  the plain shadows of Three. A darker floor, or a lamp on the other side, and it is gone.
- The 64 places of a soft edge are the same for every pixel: at some angle three of them
  come at once, a step of a twentieth of the light.
- What a sky lights is not shaded by what stands around: no occlusion, in both.
- In a mirror, or through a clear body, a fog is as thick as the whole way is long; where
  the light is `followed`, what a clear body shows from around it, and not from behind or
  in a flat face, is in the fog as seen from its middle.
- A shader compares in single precision: what is less than two millionths of its distance
  from the face that a ray leaves is that face.
- A ray that is worth less than 5e-5 of what the eye sees is let go of, where the tracer
  goes on to 1e-5; both follow light through thirteen faces, a mirror counting for two.
