# Surfaces of any number of triangles

`@this-rs/3d/virtual-geometry` draws surfaces that have more triangles than a screen has pixels, or
a thousand times more. A surface is cut into clusters beforehand, each told again and again with
half the triangles. A frame then draws, wherever one looks, the lightest clusters that nobody can
tell from the surface as it was given: how many triangles that is goes by the screen, and no longer
by the scene.

It is optional, needs WebGPU, and is a renderer of its own: nothing of it goes through Three. The
crate `this-3d-clusters-gpu` draws the very same frame natively, through Metal, Vulkan or Direct3D.

```sh
cargo run --release -p this-3d-clusters --bin clusters -- cliff.glb cliff.clus     # tells what its parts are made of; and `cliff.pics`, its pictures
```

```js
import {createVirtualGeometry, openPictures, virtualView} from '@this-rs/3d/virtual-geometry';

const adapter = await navigator.gpu.requestAdapter(), {maxStorageBufferBindingSize, maxBufferSize} = adapter.limits;
const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize},
  requiredFeatures: ['texture-compression-bc'].filter(name => adapter.features.has(name))});          // with it pictures take a third of the room
const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
context.configure({device, format});
const cliff = await (await fetch('cliff.clus')).arrayBuffer();
const pictures = await openPictures('cliff.pics');                                     // of which only the parts are read that are looked at
const drawing = createVirtualGeometry(device, {surfaces: [cliff], pictures, format, rooms: {near: 8192}});      // `near`: for the light that goes on
await drawing.ready();
drawing.resize(canvas.width, canvas.height);
drawing.make([{picture: 0}, {baseColor: [0.42, 0.38, 0.34], roughness: 0.9}]);          // as the command told of it
drawing.stand([{surface: 0, rows: [1, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, -40]}]);         // the first three rows of a matrix
drawing.shine([{position: [0, 3, -4], color: [1, 0.7, 0.4], intensity: 20, distance: 12, radius: 0.05, castsShadow: true}]);   // all the lamps

const lights = {sun: [0.48, 0.64, 0.6, 0], sunlight: [2.4, 2.2, 1.9, 0], above: [0.5, 0.62, 0.85, 0], below: [0.25, 0.22, 0.18, 0]};
const view = virtualView({eye: [0, 2, 8], at: [0, 1, 0]}, canvas.width, canvas.height);
const encoder = device.createCommandEncoder();
const environment = {sky: {mode: 'procedural', sunDirection: [0.48, 0.64, 0.6]}, fog: {mode: 'exp2', color: [0.6, 0.7, 0.85], density: 0.004}, toneMapping: 'photograph'};
drawing.draw(encoder, {...lights, ...view, environment, steady: true, bounced: true}, context.getCurrentTexture().createView());
device.queue.submit([encoder.finish()]);                                                // and so for each frame
```

`web/examples/billion` walks through a billion triangles in place, ten million of them unlike one
another: `cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field`
writes them, and any server of files shows the page.

For a smaller terrain with rounded fracture edges and loose stones, run
`cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field 0.75 --weathered`.
The optional profile keeps the trail and the placement of the boulders.
It samples the triangulated ground under each fragment. The original
command above still produces the benchmark geometry.

In the interactive walk, press `n` to switch between sunlight and 256
shadow-casting lamps. Press `b` to toggle bounced light. The demo uses a
procedural daytime sky and AgX with exposure 1.65 by day and 0.57 at night.
The benchmark retains its original materials, lighting and fixed atlas.

For WebGPU, set `rooms.sunPages` to use a smaller shadow atlas while the
lamp list is empty. The default is `rooms.pages`. The demo starts with
1,024 pages and uses up to 2,048 with lamps, subject to device limits.
The two atlas copies occupy 128 MiB and 256 MiB in total respectively.
Submit previous frames before switching. The demo waits for the queue
to finish before replacing the atlas so both sizes need not coexist.
Switching invalidates page ownership and temporal history. The first
frames may lack shadows while the adaptive resolution settles. The page
reports capacity overruns.

### Mineral detail

The optional `stone` field uses the same WGSL in WebGPU and native wgpu.
For example, use `drawing.make([{baseColor: [0.31, 0.29, 0.26], roughness: 0.79,
stone: {size: 0.1, relief: 0.82}}])` on a page. In Rust, pass a pair of the
base `Matter` and `Some(Stone::new(0.1, 0.82, false)?)` to
`Drawing::make_with_stone`. Each GPU material takes 64 bytes. The first 48 bytes
retain the base material and its picture. The last 16 encode the mineral
parameters and padding. Stone can be layered over a streamed picture.

`size` sets the base cell size from 0.001 to 1,000 in local units.
The grain follows the object. Set `world: true` to sample in metres across
static terrain tiles. `relief` scales the slope from 0 to 1, default 0.5.
A value of zero retains colour and roughness variation. The shader estimates
the pixel footprint on the visible triangle and fades finer scales first.
The underlying triangle still determines visibility and shadow casting.
Indirect light uses the mean colour of the material. To compare both hosts,
run `node web/scripts/virtual-geometry-browser.mjs blink --few --stone`.

## Contract

- **From wherever it is seen a surface is closed.** No crack and no overlap, whatever the levels
  that meet: two groups of clusters always meet along a line that neither has moved.
- **How far a level is off is a bound.** It is the furthest that any vertex of the source is from
  it, measured to the triangles themselves and carried from level to level, with what the grid
  took. Nothing is drawn whose error is more than `error` pixels, one by default. How far its
  light is off counts as well, as a distance.
- **What is hidden is left out, and nothing else.** With and without, the same triangle at the
  same depth at each pixel, in the frame itself: what comes into sight is found in it.
- **One frame, two hosts.** What happens in a frame is told once, as data and as WGSL, in
  `crates/clusters/gpu`. A page and the native host carry it out: the same clusters, to the last
  one, and the same picture of each triangle to 2 of 255. What is hidden is known by the depths
  that were drawn, and two rasterisers put an edge a hair apart: at the limit one draws a cluster
  that the other leaves out, and nobody sees it.
- **The light is that of the [tracer](hybrid-optics.md)**, which is that of [Three](same-picture.md).
- **The shadow of the sun is where the [tracer](hybrid-optics.md) has it**, a texel for each pixel from
  the nearest grain to the horizon, and its edge is as soft as the sun is wide and as what casts it
  is far. Over a country of a hundred metres, three pixels in a thousand that no edge is near are otherwise than 36 rays each say
  of them, all on faces that look away from the sun and are lit as if they were round. It is drawn once: a frame draws again what comes
  into sight, and where something moved. What was kept is, to the last bit, what would be drawn anew.
- **No light gets in where walls meet.** Through walls of ten centimetres, wherever the sun or a lamp
  stands outside, not one pixel of a closed corridor is lit at 1280 × 720.
- **So is that of each of up to 576 lamps**, points and cones as a scene has them, 256 unless `rooms`
  says otherwise. No lamp that reaches a place is left out there, and each may cast a shadow whose
  edge is as soft as the lamp is wide. A lamp is known by its place in the list: one that does not move keeps
  its shadow, and one that does has it drawn again, with what stands in its light and nothing else.
- **What is too much for a frame waits for the next ones.** Half as many pages of the shadows are drawn
  at once as the frame had no room for, and a quarter more each time it has. Until its own is there a pixel looks at
  a coarser one. After some frames it is, to the last bit, what one with room for all draws at once;
  `tell().shadow.waiting` says how many are still to come.
- **The sky, the fog and the tones are those of a scene** ([environment](scene-environment.md)): a slope of colours or the light of
  a sun in the air, a fog by how far or by the square of it, exposure and five curves, as the
  [tracer](hybrid-optics.md) has them.
- **Whoever says nothing gets a photograph.** Without an `environment`, or with the curve `photograph`, the lens is opened by what there is to
  be seen, what is in the middle first and black nights not at all; the colour of the light is taken for white by two thirds, along
  the colours of what glows by its heat, so that a fire is warm and not orange; and one part in fifteen of the light goes astray in
  the lens, near and far, so that what is too bright looks so. It does so by the light of the frame itself: at once
  at first sight and after a `cut`, and then as an eye does, some frames long. `exposure` is how much brighter than that it is to be. `environment: {}` is light as it is, for whoever measures it.
  Opt in to `toneMapping: "photograph-hdr"` (native `Tone::PhotographHdr`) for an extended AgX display range: above unit diffuse white,
  the stops of the largest inset channel approach the existing high stop smoothly, while all three channels retain their linear ratios.
  The eye, physical light and lens scatter do not change; the default remains `photograph`. This is not a calibrated HDR display transfer or new light transport.
- **A thing whose light lamps tell** is told so by an `emissive` less than nothing: a flame is seen to burn, and lights nothing twice. (Small
  and bright as it is, it would besides be met by chance, and leave stains on the walls.)
- **A picture told from many frames**, if `steady` is asked for. Each frame looks at another place within
  its pixels and goes on from what was seen before, looked for where it was. Edges are smooth, what is
  smaller than a pixel stays where it is, and what goes by leaves nothing behind: neither of itself nor
  of its shadow. `resize(width, height, 0.5)` draws a quarter of the pixels, and the others are told by
  the frames before. `cut: true` says that a frame looks at another place altogether.
- **Light goes on from what it falls on**, if a view is `bounced` and `rooms.near` has room for the world around the
  eye. What the sun, the lamps, the sky and what shines by itself light, lights what is around it in its turn, as many
  times as it goes on. Nothing is made beforehand: things, lamps and walls may come and go. What falls on a place from all around is within ten
  percent of what many ways from there bring, in a room, in a corridor that has no light but that of the next room through a door ajar,
  and among stones; and again sixteen frames after a lamp was lit or a wall went aside. Into a closed room with walls
  of ten centimetres nothing gets, at any of its pixels.
- **It does not matter who comes first.** Thousands of ways are followed at once, in an order that is never the same: the light that comes of
  it is, to the last bit. That holds as long as all that they note finds room: what is known of 131,072 places and, of 16,384
  parts of the world, from where light came to them. A walk of two hundred frames among stones takes a fifth of the first and
  a third of the second, and none is refused; a world that asks for more than there is room for tells some of them nothing,
  and which they are may change from one run to the next. The two tables, and what is summed up in them, take 14 MiB.
- **Smooth surfaces show what is around them**, in sight or not, if a view is `bounced` and also `reflections`: a polished floor, a metal,
  anything with a roughness below 0.25. Below 0.1 the reflection is as sharp as the picture allows; towards 0.25 it goes over into the
  blurred light that rough surfaces show. Where two polished faces meet, each shows what it sends the eye to, up to the line between
  them, be they turned a quarter of a turn from one another or a degree: a pixel takes what came back along the ways that go as its own does, and
  nothing of what the face beside it shows, however near that is and however far from the eye. How near that must be, the ways around
  the pixel say themselves: on a flat face one of them goes just as it does, and so must the others; on a ball they turn evenly, and
  all count; on a face that is smaller than two pixels, which may have none of its own, the nearest stand in, if they go within
  eleven degrees of it; farther than that they are of a face that is turned elsewhere, and it shows what is known for its tile. It is
  off unless asked for.
- **Pictures lie on surfaces, of any size and as many as one likes**: what colour a place has, which way it leans, how rough it is, how
  much of a metal, and how much of the light from all around gets there. They are told by pages of 128 × 128 texels, and only those are
  read, and held, that some pixel looks at: 64 pictures of 8192 × 8192 texels take 157 MB of the graphics processor, as one
  does. A pixel shows the mean of what lies on it, near and far and from the side, and so bumps that are too small for it: they make
  it as rough as they are, and what shines in the sun shines as much.
- **The graphics processor opens them itself.** What is read of a file goes to it as it is, 5 to 18 KB for a page of three things that were
  photographed, a third less than as JPEGs that are as near to them; there it is opened, and pressed into blocks of 4 × 4 texels that
  its textures are made of. No picture is opened on the thread that draws, nor on any other.
- **There is no hole, and no wrong picture.** A page that has not come yet is shown more coarsely, from what there is of that picture; from the
  first frame on its mean is known. Once all has come that one looks at, the picture is, to the last bit, what it would be if
  all had always been there. Where there is no room for all that is looked at, all of it is looked at more coarsely, and `tell()` says so.
- **What bends is where its bones have it.** A surface that hangs on bones is bent in the frame itself, to any pose: as it is seen, in its
  shadows, and in the light that goes on. Whatever the pose and whatever levels meet, it is closed. How far a level is off is measured at
  rest and in poses of its clips, and in two hundred others that it was not given an arm was no further off than it says. Bones that all go
  one way are, to the last bit, a thing that goes that way. What was made without normals is seen in facets, as glTF has it, and each of
  them faces where it does in that pose; `clusters --smooth` takes it as round instead.
- **What there is no room for is named.** Buffers have the size that `rooms` says. What goes over
  one is not drawn, and `tell()` says which `rooms` is too small.
- **A file is whole or refused**, and so is a GLB that says what clusters cannot: other
  shapes to take, compression that was not undone (`./glb-expand` undoes it), lines, points.

## How it goes

**The cut** (`crates/clusters`). Every place goes to a grid, a thirty-second of the mean edge, or one part in 8,192 of
the whole where that is less, unless `step` says otherwise; vertices that are the same are told once. Triangles are put together by the
edges that they share, as one cuts a graph in parts of 128 with as few edges between them as
possible. Then, level after level: eight clusters that share the most border make a group; the
group is told with half its triangles, its border staying where it is; and what comes of it is
cut into clusters again. Two vertices become one at the best place of a quadric (Garland and
Heckbert 1997), and what that really moves is measured before it is done: every vertex of the
source hangs on as a witness, from the first level to the last. The outcome does not depend on
how many threads work on it.

**What lies over it**. Dirt, soot, water and paint are told at the vertices (`COLOR_0` of a GLB, `Source::tints`): how much is left there of the red, the green
and the blue of what the surface is made of. Where the extras of a material have `"alpha": "roughness"`, the fourth part is how much is left of its roughness, and of
its bumps as well, for water stands in them: a wet floor shines, and is a mirror where it is wet enough. A stain counts as a shape does: each witness knows how dark it is,
and a flat floor keeps the triangles that its stains need. A surface that is told which way its pictures go has no room for a tint.

**The choice**, on the graphics processor. A tree over the groups is gone down where its error
could be seen; of the clusters found there, those are drawn whose own error does not show, and
whose parents' does. All clusters of a group are judged by the same numbers, so that they change at once.
What the frame before hid is put off; the rest is drawn; a pyramid of its depths tells what of
the rest is hidden, and what is not is drawn too. The triangles of a cluster are looked at one by
one, and those that no pixel can show are left out before the rasteriser has them.

**What bends**. A vertex hangs on four bones at the most, each of which carries some 255ths of it. No two vertices become one in the grid that
hang otherwise, and where a level tells two of them as one, that hangs on what carried both; what it moves is measured with each witness carried
along, at rest and in 24 poses at once: the 12 of its clips that differ the most, and 12 in which each part is as it is at some
moment of any of them. Where a surface is seen in facets no vertex belongs to two of them, and a level that is not the surface itself is lit as round: there
the facets are smaller than a pixel. In a frame the vertices of each cluster that is drawn are carried once, where its triangles are looked at one by one: as the bones
are now, and, for the way that a pixel has gone, as they were in the frame before; a normal goes with the planes that it is across. Whoever draws them, lights them
or looks up their pictures reads what came of that (`borne.wgsl`), 32 bytes for each, of which `rooms.borne` has room for so many. A cluster says of each of its bones in which box lies what
it carries at rest: the cluster is within what these boxes become. And one ball around all of the thing says how fine it is told, so
that all that meets in it is judged alike. Where nothing bends the programs are made without a word of it, and take no longer.

**The picture**. The rasteriser writes who is seen, a cluster and a triangle in 32 bits, and how
far. Then each pixel is lit once, from the triangle itself. A normal is the mean of those that
a vertex stands for, as long as it is: where it is short, there are bumps too small to be drawn,
and they are lit as the mean of what they are. What a program could have to do takes its time on some graphics processors whether
it has to or not: so it is made without what a frame has nothing of, and where only some surfaces have a picture the pixels are sorted by that, in tiles of
64 × 64, and those with one are lit by a program that knows of pictures and the others by one that does not.

**The shadow**. From the sun the world is told in twelve levels, each with texels twice as large as
the one before, from half a millimetre on, each around the eye. A level is cut into pages of 128
× 128 texels, and only those that a pixel looks at are there, in an atlas. Which these are is asked of
the depths of the frame; each takes the level whose texels are as large as it is there. The pages
that are not there yet are drawn by a program of its own, not by the rasteriser: the same tree
is gone down for the sun, the triangles are filled in by hand, and of each texel the highest is kept, in
steps of 2⁻¹⁷ m. Once they are drawn they go to a texture, where a pixel reads four texels at once. It looks at
4 × 4 of them, each held to the plane of the face that is seen there: as tightly as numbers allow where the surface is
told exactly, and as loosely as its clusters may be off where it is not. Where a triangle is wider than eight texels, some
of the sixteen may lie beyond it. If none of its own is in the light, they count only as far as they are a piece of the
same surface: next to a wall that covers it, the plane of a face goes on through the wall and comes out in the light, and
the face does not. For a sun that is no point it first looks three levels coarser at how far above it is what stands
in the way, and then at the level where the edge is four texels wide. Where the atlas is too small
for all pages that pixels look at, or did in the last sixteen frames, the shadows get coarser by parts of a level, until these fill four fifths of
it: those of the lamps, and that of the sun only once it takes half of the atlas by itself. Where half of it is left over they
get finer again, a twentieth of a level in a frame. `tell()` says how much coarser each of the two is.

What moves, and what did in the last thirty frames, has its shadow apart from that of what stands: the pages hold the shadow of what stands, and stay. Each frame
only what moves is drawn again, on a page of its own for each that it is over or was (`rooms.moving`), and laid over that one where it is and where it was a frame
ago, in squares of 16 texels: of the two, whatever is higher. So a figure that walks among a hundred million triangles has only its own drawn again. Which pages of the
sun a cluster of what bends is drawn into is told from the boxes of what its bones carry, each laid across the light as the pose turns it, and a triangle of it that lies
wholly beside a page is left out before its texels are looked for. What stands is drawn again
where something begins to move, once without it, and where it has come to rest, once with it.
A frame that is cut short, for whoever measures what its passes take (`only`), comes to no shadow: what has moved meanwhile, things and lamps, is left to the
next whole frame to see.

**The lamps**. The view is cut in 16 × 9 × 24 parts, that get longer the further they are, and each has a bit
for each lamp that may light something in it: a pixel only looks at those of its own part. Around a
lamp the world is told on the six faces of a cube, each in nine levels, from 3,840 texels across to 15, and their pages lie
in the same atlas as those of the sun, are asked for in the same way and drawn by the same programs. Of
each texel what is kept is how near to the lamp the nearest thing is, as one over that. A triangle that begins behind a lamp is cut where it
passes it. What reaches a place is looked up at the level whose texels are as large as a pixel is there,
and, for a lamp that is no point, first four texels wide how far off what stands in the way is, and then as wide
as its edge is there.

**Pictures**. The command cuts each picture into levels, each half as fine as the one before, and these into pages, each with a rim of
eight texels. A texel of a level is the mean of four: of colours as light, of the ways that they lean, whose sum is the shorter the less they
agree, and of roughness as what the slopes of its facets scatter by. A page is told by waves, block by block, as a JPEG is, but each row of its
blocks on its own and without a table ([below](#the-file-of-pictures)): so a graphics processor reads all 153 rows of it at once. Another program makes
textures of them in which 4 × 4 texels take 50 bytes and not 132 (BC7, BC5 and BC4), and each goes to a square that is free, 49 to a layer.
A frame says which pages it looks at, for one pixel out of sixteen; those are read beside it, the coarser first, and stay as long as somebody looks
at them. What lies within 128 KB of one another in a file is read at once, and thirty-two such parts at a time, by a thread of its own; where one suddenly sees another place, what nobody
has begun to read of the one before is called back, and a part on its way of which nothing is of use there is broken off. A browser keeps nothing of what is read so: whoever wants it to gives the parts himself, as a function. The last page of each picture, that has all its levels of 64 texels and less, never goes. So many are looked at as go on three quarters of the
squares: where that is too few, all is looked at as much more coarsely. A frame that is told alone looks at a place of the picture for each texel that its
pixel shows, or nearly; of a picture that is told from many frames each one looks at one, or at two where the patch is long. Bumps lie by the tangents of the
file, where it has any, and else by the triangles. Light that goes on takes the colour of a picture where it meets it, from that last page.

To look up the shadow of each lamp at each pixel is what takes the time where there are many. In a picture that is told from many frames a pixel looks
for one of its lamps in a frame, by chance: the likelier the more light that lamp would bring there, and the less sure it is whether it does. Of
the others it takes what the frames before found out around it (`guess.wgsl`): a byte for each lamp and block, a block being 8 pixels wide or more,
so that there are at most 8,192 of them. What it finds of the one lamp is put right by as much as it was unlikely, so that over some
frames all of them have been looked for; and where a lamp is either all there or not at all, as it is nearly everywhere, each single frame is right.
One pixel of sixteen says in such a frame which pages it looks at, another one each time: there are far more pixels that look at a page than that. The first frame at another place looks for all lamps at each pixel, and so does one that is told alone.

**The light that goes on**. Ways are followed through a world of its own (`near`): the clusters around the eye, seen or not, no more than
two pixels off, or more where there is no room, as triangles in seven grids, each with cells twice as large as the one before. It is told
anew when the eye has gone a metre, while something moves, and now and then: 1,024 clusters in a frame, and light meets the one before until
the new one is whole. The screen is cut in some 46,000 tiles, 4 pixels wide at
1280 × 720 and 7 at 1920 × 1080; every other one sends a way out in a frame, from another pixel each time. What a way meets is lit by the sun and the lamps, past what stands in their light, and by all else as far as that is known:
for that, the light on places that nobody has to see is kept in cells of the world, by where they are and which way they look. Eight
walkers for each 32 tiles go on from what the ways of the tiles met, up to eight stretches further, and tell it to the cells. Half of all ways go
where light came from of late, as each part of the world has found out, and count by as much less as they are likelier; that finds the gap of
a door. A tile takes what is known from the frames before from where its place was, and then from the tiles around that lie in its plane, as far as
half of the way to what lights it. Where two surfaces share it, a post and what is behind it, it shows now one and now the other, and keeps
what it knows of each. Where a way that is gone again brings another light than a frame ago, what is known around there counts for less by
as much. A pixel takes the light of the tiles beside it that lie on the same surface.

**Reflections**. For one pixel of each two by two of a smooth surface, another one each frame of four where a picture is `steady`, the eye's
way is mirrored and followed through `near` to what it meets first (`glance.wgsl`). That is lit by the sun and the lamps, past what stands
in their light, and by what the cells know of the light around it; where it meets nothing it shows what is behind all things
(`shine.wgsl`). A pixel takes those of the four ways around it that left from about as far as it is and go as it does: no farther from its own way
than half a degree and three times what the nearest of them is, five degrees at the most; twice as far they count for nothing
(`stands_for`). A second mirror shows no reflection of its
own. Where a picture is `steady`, every other block of two by two follows its way in a frame; the others take what came back to a
block that did so in the frame before, from where their surface was then, told with the way that it came back along and not with their
own, so that each pixel judges it as any other; and where there is none, as on a surface that moves or
bends, those beside them that followed their ways in this frame stand for them. A graphics processor follows many ways side by side,
which wait for one another: so those that follow one are told apart from the ground up, and not chosen as they go.

**The air**. What is behind all things is looked up by the way that a pixel looks; a fog is mixed in by how far
the thing is, before the picture is smoothed; and exposure and curve come last, as the picture is shown.

**Over time**. A frame is put aside by up to half a pixel, another way each of sixteen times. For each
pixel of the screen, what was seen before is looked up where it was: by the way that the point has
gone, of the thing that is seen or, along an edge, of the nearest beside it. It is believed as far
as it lies among the nine pixels that are seen there now, and weighs up to thirty-two frames, or five where
something passes. A shadow goes over what stands still, and no way that anything has gone tells of
that: where something moved in the light of a page, how much of the sun gets there is held to what it was
in the frame before, and an edge that has gone on begins anew.

It was made after Nanite (Karis, Stubbe and Wihlidal 2021), whose ideas these are: clusters, groups
with a locked border, an error for each, two passes against what is hidden, a buffer of who is seen;
and after the virtual shadow maps that go with it.

## What was measured

**A field of a billion triangles** (`web/examples/billion`: 501 things, 1,001,157,120 triangles in
place, 9,998,272 of them unlike one another, 185 MB), in the shadow of its sun, on an Apple M1 of GitHub (a virtual
machine; macOS 15.8.3 under Chrome, and 26.7.3 under Firefox), along a walk of six seconds:

| | 1280 × 720 | 1920 × 1080 | 3840 × 2160 |
| --- | --- | --- | --- |
| Chrome 159: pictures a second on the screen | 58 | 60 | 35 |
| Firefox 162: pictures a second on the screen | 60 | 53 | 26 |
| Chrome: ms a frame, with two on the way | 5.3 to 5.9 | 7.4 to 7.5 | 22.1 to 22.5 |
| Chrome: ms from asking for a frame until it is done, one at a time | 9.0 to 9.3 | 11.2 to 12.3 | 26.9 to 27.2 |
| Triangles that are drawn, on the average | 215,000 | 330,000 | 652,000 |

The same as one walks, a tenth of that way in as many seconds, and what else a frame may have to do, in Chrome:

| | pictures a second | ms a frame, with two on the way |
| --- | --- | --- |
| 1280 × 720, no shadow | 60 | 5.1 to 5.2 |
| 1280 × 720, the shadow of the sun | 60 | 5.1 to 5.3 |
| 1280 × 720, and the picture told from many frames | 60 | 5.2 to 6.2 |
| 1280 × 720, at night, by 256 lamps that each cast a shadow, each picture told alone | 34 | 22.5 to 22.7 |
| 1280 × 720, the same, told from many frames | 57 | 8.9 to 9.1 |
| 1280 × 720, the same, and 32 of them move | 60 | 8.9 to 9.0 |
| 1920 × 1080, the shadow of the sun | 60 | 6.6 to 6.7 |
| 1920 × 1080, and the picture told from many frames | 60 | 7.9 to 8.0 |
| 1920 × 1080, the same, a quarter of the pixels drawn | 60 | 5.3 to 6.4 |
| 1920 × 1080, told from many frames, and light that goes on | 60 | 12.0 to 12.5 |
| 1920 × 1080, the same, and eight of the things move | 60 | 13.1 to 13.3 |
| 1920 × 1080, by those 256 lamps, told from many frames | 48 | 17.7 to 18.0 |
| 1920 × 1080, the same, a quarter of the pixels drawn | 59 | 6.7 to 7.8 |
| 3840 × 2160, told from many frames, a quarter of the pixels drawn | 57 | 11.9 to 12.0 |

What each part of it takes, in ms, by drawing with it and without:

| | what is chosen and drawn | the shadows | the light that goes on | each pixel lit | over time | shown |
| --- | --- | --- | --- | --- | --- | --- |
| 1280 × 720, as one walks | 2.7 | 1.4 | | 0.7 | | 0.2 |
| 1280 × 720, by 256 lamps, from many frames | 2.8 | 1.4 | | 3.6 | 0.7 | |
| 1920 × 1080, from many frames | 2.9 | 1.4 | | 1.8 | 1.8 | |
| 1920 × 1080, the same, and light that goes on | 2.9 | 1.6 | 1.3 | 4.2 | 1.8 | |
| 3840 × 2160, a quarter of the pixels drawn | 3.0 | 1.3 | | 2.3 | 5.6 | |

**Lamps are what is dear** where each pixel looks up the shadow of every one that reaches it: that takes 18 ms of a frame at 1280 × 720. Told from many
frames a pixel looks for one of them, and all of it takes 3.6 ms. Natively, through Metal, the same frames take up to twice as long: 7.4 to
15.6 ms at 1280 × 720, and 14.3 to 18.6 by the lamps.

With an error of a quarter of a pixel, 575,000 triangles are drawn at 1280 × 720, in 5.6 ms, and the walk
keeps 60 pictures a second in Chrome. Loading and making ready took 4.2 s in Chrome from this
machine's own disk, and 8.6 s in Firefox. Safari 27.2 has WebGPU, and gives no graphics processor to
a page on this virtual machine: no number is known for it.

**The same frame on that graphics processor**: Chrome, Firefox and the native host chose the same
clusters in twenty views, to the last one, those that are hidden too; the same triangle is seen at every
pixel. After ten frames of a walk, each of which goes on from the one before, the picture of a page and that of the native
host are 0.001 of 255 apart on the average.

**The same field in other engines**, in Chrome at 1280 × 720, all by one clock
(`experiments/engines`, the middle of three rounds, and the least and the most of them). They have
nothing that cuts surfaces, so each thing was given to them as seven whole meshes, the levels of
the same cut, 266 MB, and for each the coarsest is taken that is no more than a pixel off. The shadow is what each of them has
for a sun: four maps of 2048 × 2048 texels, over 200 m ahead of the eye.

| ms a frame, with two on the way | no shadow | the shadow of the sun |
| --- | --- | --- |
| this-3d | 5.8 (5.8 to 7.5) | **7.0** (6.4 to 8.8) |
| Three 188, WebGL | 4.8 (4.8 to 7.8) | 24.9 (22.7 to 25.4) |
| Three 188, WebGPU | 5.7 (5.5 to 6.2) | 14.4 (13.1 to 14.6) |
| Babylon 9.40, WebGL | 4.2 (4.0 to 4.6) | 26.2 (25.7 to 28.5) |
| Babylon 9.40, WebGPU | 4.8 (4.6 to 5.8) | 24.6 (23.9 to 25.4) |
| PlayCanvas 2.25, WebGL | 3.8 (3.5 to 4.0) | 21.6 (21.6 to 22.3) |
| PlayCanvas 2.25, WebGPU | 5.0 (4.8 to 5.1) | 20.4 (19.9 to 21.0) |
| A screen with nothing on it | 1.0 to 1.7 | |

Without a shadow the three of them are as quick as this engine, or quicker: an M1 draws the four and a half million triangles of
the levels that were made for them in the time that choosing 187,000 takes. With one it is two to four times as quick as
they are, for it draws again only what comes into sight, and they draw all of it, each time and for each map. Given every
triangle, they take 139 to 182 ms and show 6 to 8 pictures a second, without a shadow.

**Whether that shadow is right**: how much of the sun gets to each pixel, in six views, against this engine drawn four
times as finely (which the tests hold to the tracer). Where all three of the others say something else than that, away
from their edges, the measure says that it is wrong itself.

| | otherwise there, of 1,000 pixels away from edges | off at an edge, on the average, as a share of the sun |
| --- | --- | --- |
| this-3d | 0.01 | 0.014 |
| Three 188 | 0.5 | 0.077 |
| Babylon 9.40 | 0.07 | 0.076 |
| PlayCanvas 2.25 | 0.09 | 0.063 |

**The picture**, against 36 rays of the tracer to a pixel through every triangle of a stone of
145,000. What a pixel is off by on the average, of 255:

| How far, in its own size | 2.6 | 5 | 10 | 20 | 40 |
| --- | --- | --- | --- | --- | --- |
| Every triangle drawn, one ray to a pixel | 0.6 | 1.7 | 3.6 | 6.3 | 8.4 |
| An error of half a pixel | 0.6 | 2.0 | 3.2 | 4.3 | 4.7 |
| An error of one pixel | 1.4 | 2.9 | 3.8 | 4.6 | 3.9 |

From afar fewer triangles are nearer to the truth than all of them: what is smaller than a pixel is
lit as its mean, where a single ray meets one bump or another. The outline is nowhere further
than one pixel from that of the whole surface. On a walk towards the stone, of 0.4 % a step, no patch of
8 × 8 pixels changes at once by more than the walk changes some patch where every triangle is
drawn: 5.6 and 4.9 of 255 at the most.

**From many frames**, against 36 rays to a pixel: how far a pixel is off on the average, of 255, and how
many are off by a tenth or more.

| | one look | from many | from many, a quarter of the pixels drawn |
| --- | --- | --- | --- |
| A stone that fills the picture, 16 frames | 2.6, 1.3 % | 1.7, 0.08 % | 2.8, 1.2 % |
| The same from further away, 32 frames | 5.4, 3.0 % | 3.6, 0.2 % | 5.5, 2.6 % |

On a walk around it, what is wrong with a picture changes from one frame to the next by 1.06 of 255 and not by
1.74. Where a stone and its shadow go over a ground, at 0.3, 1 and 4 pixels a frame, the places that they
leave or come to are within 10 of 255 of what they would be if it had always stood there.

**One lamp looked for at each pixel**, against the same frames in which each pixel looks for all of 96, among stones and walls: how far a pixel is off on the
average, of 255, and how many of 1,000 are off by more than eight.

| | off by | more than eight |
| --- | --- | --- |
| The first frame at a place | nothing | none |
| Nothing moves, after 64 frames | 0.37 | 5.8 |
| As one walks, at two metres a second | 0.61 | 14 |
| 8 frames after stones and lamps went elsewhere, and 32 after | 0.65, 0.41 | 15, 5.9 |
| While stones go about | 0.61 | 14 |

Where nothing moves a pixel changes by 0.09 of 255 from a frame to the next, and by 0.05 where all are looked for.

**The light that goes on**, against 1,600 ways from each place that is asked, every one gone to its end: what is off in each place,
added up, as a share of all that comes there from around, and what is off in all of it together.

| | in each place | in all |
| --- | --- | --- |
| A room that the sun shines into by a window, a second after it is first seen | 3.1 % | −0.4 % |
| A corridor that has no light but that of the next room, through a door ajar | 8.9 % | +1.3 % |
| Stones on the ground, under the sky and in the sun | 2.2 % | −0.7 % |
| The room, 16 frames after a lamp was lit | 6.8 % | −5.9 % |
| 16 frames after that lamp went elsewhere | 4.7 % | −0.9 % |
| 16 frames after a wall went aside | 7.0 % | +0.9 % |
| At the end of a walk of half a second, past a block and in by the door | 5.1 %, 3.4 % | −0.5 %, 0.0 % |

This is at 1280 × 720. The corridor is the hardest of them: from one run to another, that differ by nothing but chance, it is 8.9 to 9.3 %
off after a second and 7.4 to 8.1 % after two; and at 1920 × 1080, where a tile is larger as well, 10.6 to 11.8 % and 9.2 to 9.7 %.

How soon it follows, in the same room, and how that is spread over it. The first columns are what is off in each place added up, as above,
so many frames after the change; the last ones by how much most of the places are off in the end, as a share of what falls on a place on
the average.

| | 1 frame | 2 | 4 | 8 | 16 | half of them | nine of ten | all |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| First seen (64 frames: 3.1 %) | 45 % | 39 % | 13 % | 7.4 % | 5.4 % | 2.1 % | 5.7 % | 73 % |
| A lamp is lit | 26 % | 18 % | 14 % | 10 % | 6.8 % | 6.0 % | 13 % | 58 % |
| That lamp is elsewhere | 12 % | 9.3 % | 8.2 % | 6.1 % | 4.7 % | 3.7 % | 8.5 % | 76 % |
| A wall has gone aside | 13 % | 12 % | 10 % | 8.8 % | 7.0 % | 6.0 % | 14 % | 27 % |

Of these 400 places one is off by the most in the first three rows: on a wall, 18 millimetres over the floor that the sun shines on
there, where four times as much falls as on the average, and a fifth of it is missing. No other is off by more than 28 %.

Where nothing changes it goes up and down by 0.15 % from a frame to the next. The truth itself is known to 1.3 to 1.7 %.

**The same room in other engines**, in Chrome at 1920 × 1080 on that M1 (`experiments/engines/room.mjs`), each with what it has for that
light when nothing is made beforehand. How strong it is and how far it looks is for others to choose, and no rule says how: of 27 and of 18
ways to have it, the one is told here that comes nearest. What is off is that of the places where no light falls straight.

| | with | off by, with that light | without it | ms a frame, with it | without it |
| --- | --- | --- | --- | --- | --- |
| this-3d | ways through the world around the eye | **4.8 %** | 49.7 % | 11.8 | 13.0 |
| Three 188, WebGPU | what the screen shows, looked at again (SSGI) | 28.9 % | 50.2 % | 37.7 | 2.0 |
| Babylon 9.40, WebGPU | what the sun sees, once (RSM) | 25.5 % | 49.4 % | 202.4 | 3.7 |

PlayCanvas 2.25 has nothing of the kind without baking. A room of a hundred triangles is little to do, and an M1 that has little to do goes
slowly: that this engine took no longer with that light than without says nothing but that, and what it costs is in the tables above.

**Pictures on surfaces**, against 256 rays through each pixel of the ground, on which a picture of 2048 × 2048 texels lies. It has patches of
all sizes, each size as strong as the others, and as strong as in the strongest of what was photographed for three objects of
Khronos (AntiqueCamera, Avocado, Corset); its colours are a tenth as far apart from one another as what is bright is from what is dark, where in those
that is a twentieth to a fifth. What a pixel is off by on the average, of 255:

| | a frame that is told alone | after 40 frames, one look each |
| --- | --- | --- |
| A texel to a pixel | 1.59 | 1.59 |
| A texel and a half | 1.32 | 1.55 |
| Twenty times as far away as the first | 1.34 | 2.20 |
| From the side, at 80 degrees | 1.32 | 1.57 |

Of the first, 1.1 is there without blocks in the textures. They do not suit a picture in which each of the three colours goes its own way: that is off by 5.6 with them
and by 1.2 without. The light of a ground whose bumps are told by a picture is off by 1.03 of 255 close by and 1.47 where the bumps are smaller than a pixel, with
2.1 % less light in all; and where that shines, 4.8 % of the light of the sun is missing.

| A page, on the average | as it is told here, of quality 90 | as a JPEG of quality 95 |
| --- | --- | --- |
| AntiqueCamera | 18.3 KB | 26.9 KB |
| Corset | 14.8 KB | 23.4 KB |
| Avocado | 4.7 KB | 9.0 KB |
| What a texel of all of them is off by, of 255: its colour, its way, how rough it is, how much of a metal | 1.0, 1.0, 1.3, 1.0 | 1.0, 1.3, 1.9, 1.3 |

**The same ground in other engines**, in Chrome at 1920 × 1080 on that M1 (`experiments/engines/plots.mjs`): sixty-four plots, each with pictures
of its own of its colour, its bumps and how rough it is, and somebody who walks over them. The others are given a JPEG for each, which they hold whole.

| | each picture | held by the graphics processor | until all is there | ms a frame, with two on the way | the same ground without a picture | pictures a second |
| --- | --- | --- | --- | --- | --- | --- |
| this-3d | 8192 × 8192 | **298 MB** | 6.5 s | 13.5 | 7.0 | 60 |
| Three 188, WebGPU | 1024 × 1024 | 789 MB | 2.9 s | 3.3 | 2.3 | 59 |
| | 2048 × 2048 | 3,155 MB | 14 s | 6.5 | | 29 |
| Three 188, WebGL | 1024 × 1024 | 1,051 MB | 2.5 s | 3.2 | 1.1 | 60 |
| | 2048 × 2048 | 4,116 MB | 12.8 s | 6.9 | | 23 |
| Babylon 9.40, WebGPU | 1024 × 1024 | 1,107 MB | 2.3 s | 4.2 | 2.4 | 60 |
| | 2048 × 2048 | 4,329 MB | 41.9 s | 9.0 | | 0 |
| Babylon 9.40, WebGL | 1024 × 1024 | 805 MB | 5.0 s | 3.0 | 1.4 | 60 |
| | 2048 × 2048 | 3,221 MB | 27.4 s | 5.1 | | 40 |
| PlayCanvas 2.25, WebGPU | 1024 × 1024 | 1,075 MB | 4.2 s | 3.4 | 2.1 | 59 |
| | 2048 × 2048 | 4,296 MB | 33.8 s | 4.9 | | 27 |
| PlayCanvas 2.25, WebGL | 1024 × 1024 | 1,074 MB | 3.4 s | **2.8** | 1.2 | 60 |
| | 2048 × 2048 | the browser goes down | | | | |

Of 4096 × 4096 sixty-four would take 17 GB, and the machine has 8. What it takes is lost to all of them where the pictures are small: 6.5 ms of a frame go to pictures
here, and 1 to 2 there. What is seen here is looked at 1.9 times as coarsely as a pixel would have it, for want of room. A step brings some twelve pages in every frame, that are opened in it. The thread that draws has 2.2 ms to do in 95 of 100 frames, and a view of which
nothing is there takes up to 1.75 s until it is whole.

**What bends**: an arm two metres long, of 24,886 triangles that hang on five bones, cooked with sixteen poses. How far its surface is from where the source has it,
at the most, in millimetres:

| Triangles | as it says | in the poses that it was given | in two hundred others |
| --- | --- | --- | --- |
| 17,212 | 0.97 | 0.72 | 0.58 |
| 8,030 | 2.50 | 2.05 | 1.81 |
| 3,306 | 5.99 | 5.21 | 4.99 |
| 1,542 | 11.3 | 7.9 | 8.8 |
| 384 | 39.2 | 28.4 | 31.3 |

And two files of Khronos, the walking man (CesiumMan) and the fox, in three poses of their clips each, beside Three 0.188 that looks sixteen times at each pixel (`web/scripts/glb-pictures-browser.mjs`).
What a pixel of them is off by on the average, of 255, and that of Three where it looks once:

| | here | Three, one look |
| --- | --- | --- |
| The man | 2.04, 2.01, 1.85 | 3.75, 3.40, 2.86 |
| The fox | 2.27, 1.50, 1.92 | 2.42, 1.54, 1.72 |

What goes by among sixty stones, in the sun and beside two lamps, has 23 pages of shadow and 203 clusters drawn again in a frame, at the most, where all that stands there
took 165 and 5,915 at first; and each picture is, to the last bit, what it is where all is drawn anew.

**A hundred figures that walk, in other engines**, in Chrome at 1920 × 1080 on that M1 (`experiments/engines/crowd.mjs`), in the shadow of the sun: 50,000 triangles each, on nineteen
bones, each at a moment of its own. The others are given what is of most use to them: the levels that were cut here as whole meshes, and for each figure the coarsest one that is no more than a pixel off.
Twice each; how long the machine took meanwhile for what is always the same says that it went as fast for all of them, 17.8 to 19.4 ms:

| | pictures a second | ms of the thread that draws, in 95 % of the frames | ms a frame, with two on the way | with none of them | what they cost |
| --- | --- | --- | --- | --- | --- |
| this engine | 59 to 60 | 1.3 to 1.5 | 14.4 to 14.9 | 7.7 to 8.2 | 6.7 |
| Three 0.188, WebGPU | 60 | 3.3 to 3.5 | 2.6 to 2.7 | 1.5 to 1.6 | 1.1 |
| Three 0.188, WebGL | 60 | 1.7 to 2.9 | 7.6 to 9.3 | 2.0 to 2.3 | 5.7 to 7.0 |
| Babylon 9.40, WebGPU | 60 | 2.7 to 4.2 | 5.5 to 6.2 | 1.6 to 2.3 | 3.9 to 4.0 |
| Babylon 9.40, WebGL | 60 | 3.9 to 4.8 | 7.9 to 9.3 | 1.0 to 1.3 | 6.9 to 8.0 |
| PlayCanvas 2.25, WebGPU | 60 | 1.4 | 3.2 | 1.0 to 1.1 | 2.1 to 2.2 |
| PlayCanvas 2.25, WebGL | 60 | 0.7 | 6.3 | 0.6 to 0.7 | 5.6 |

So a hundred figures alone are drawn faster by all of them through WebGPU: here a frame looks at what each pixel shows, and what is hidden, before it lights anything, which pays where there is
much more than a hundred of them, and costs 8 ms where there is a floor. The thread that draws has the least to do here but for PlayCanvas.

**The cut**, on four processors of a Xeon 6975P-C:

| Triangles | Time | Memory at the most, the source with it | File |
| --- | --- | --- | --- |
| 1,002,252 | 6.2 s | 179 MB | 18.7 MB |
| 10,002,828 | 66 s | 1.4 GB | 183 MB |
| 49,988,172 | 331 s | 6.6 GB | 916 MB |

## Limits

- **WebGPU only**, with eight storage buffers to a program. Where there is none, a scene of Three
  stays what there is.
- **No leaves.** Leaves with holes in them, glass, and what is seen from both sides are not drawn here: from its back a triangle is not there.
- **What bends hangs on bones**, four to a vertex. A face that goes from one shape to another, cloth and hair are not told. All of one thing is told
  as finely as its nearest place has to be.
- **Of a picture what shines by itself is not told**, nor what lets light through: the command says of a GLB what it leaves out. All maps of
  a matter lie by the same places, and as finely as the finest of them.
- **From the side what shines in many small bumps is somewhat too dull**: five percent less light of it at sixty degrees. Which
  bumps are turned to the eye is not known of a pixel that has many. And where metal and cloth lie within a pixel, it is lit as what is
  half of each, and not as half of it is metal: up to a tenth brighter, on the hooks of a corset from three metres away.
- **Without `reflections`, what shines is no mirror.** It shows the sun and the lamps as they are, and of all else around it how bright
  and of which colour that is on the side that it mirrors, as if it were as rough as can be; and it sends light on all around. Under a sky
  that is as bright everywhere it sends back all that it should. Without `bounced` nothing lights its neighbour, the sky is in nobody's
  shade, and a metal is black where neither the sun nor a lamp shows in it.
- **Reflections have their own limits.** What moves shows in them some frames late, as long as `near` takes to be told anew. A surface
  that a picture lies on has none yet. One way stands for two by two pixels: what is thinner than that may flicker in them, and a line in what they show is in steps of
  two pixels. Two flat faces that are turned less than a degree from one another show a little of one another along their line; turned
  less than six, they still do at the few pixels of that line that have no way of their own face around them. A face that is one
  pixel thin, or the very rim of a ball, where the eye is sent more than eleven degrees elsewhere from one pixel to the next, shows
  what is known for its tile: a blur of what it should, not the mirror that it is. They are
  sharp up to a roughness of 0.1, and not blurred as a rough surface would blur them.
- **The light that goes on takes its time.** At first sight of a place it is told from few ways, and smooth rather than right; the
  numbers above are for a second of it. What is smaller than two pixels does not stand in its way.
- **What moves is drawn again** in the light, itself and nothing of what is around it; but with the sun or a lamp that goes all that it lights is.
- **Where hundreds of lamps meet, a picture told from many frames is somewhat restless**: each pixel looks for the shadow of one of them in a frame. `whole`
  has it look for all, for whoever takes a picture of it.
- **Lamps are points and cones.** `radius` makes the edge of a shadow soft, and not the light itself: nothing is
  lit from the side by a long tube. What is nearer to a lamp than a centimetre casts no shadow.
- **What changes without moving** is only known for the shadows. A lamp that goes out, or a
  matter that becomes another, is seen to fade for some frames where a picture is `steady`.
- **One thing in the way is known, not two.** The edge of a shadow is as soft as the highest thing that casts it says.
  Where another one stands right beside the place, and would make it sharp, some light may get past it: up to
  a quarter of a thousandth of the pixels in the corridor above.
- **All in memory.** A file is loaded whole; nothing comes by parts from the network.
- **All one scale.** `rows` turns, moves and grows alike all ways.

## The file

Numbers of 32 bits, little end first, loaded as they stand. Offsets are in such words, from the
start of the file. Whatever is read together lies on a line of four: a graphics processor reads
four in the time of one, and most of what a pixel costs is reading.

| Words | |
| --- | --- |
| 0, 1 | `CLUS`, edition 3 |
| 2, 3 | nodes: where, how many |
| 4, 5 | clusters: where, how many |
| 6, 7 | geometry: where, how many words |
| 8, 9 | the step of the grid; how far a place was moved at most to be on it |
| 10 | the step of places in a picture, or 0 |
| 11, 12 | how deep the tree is, how many levels of detail there are |
| 13, 14, 15 | triangles of the source, of all clusters; matters |
| 16–19, 20–22 | the ball that holds all: centre, radius; half its box |
| 23 | 1 where it is closed: each edge is gone along as often one way as the other |
| 24, 25 | how many bones it hangs on; where what each of them carries at rest is told: six words, the middle of a box and half of it |

A **node** has eight children of twelve words: the centre of its box, its errors, half the box, what
it is, and the ball that its errors are judged from. What it is: a node by its number, or, with the
highest bit, 1 to 16 clusters (4 bits, less one) from a first one on (27 bits).

A **cluster** has twenty words, on five lines: the centre of its box, and its errors; half the box,
and where its geometry is; the ball; then how many triangles and vertices it has (7 bits each, less
one), in how many bits each axis is told (5 each), whether there is more to tell of a vertex than two
words hold (bit 29), whether it is told which way its pictures go (bit 30), and whether it bends
(bit 31), with a cone that holds what its triangles face (three axes and a cut, in eighths of a word,
127 for none), its matter (16 bits), level (5), by how much its picture places are coarser (4), and
how many vertices begin no triangle (7), and where in the nodes it is said what takes its place; and
on the last its lowest place in a picture (two words), on how many bones it hangs, with the
highest bit where its triangles are facets, so that each faces where its corners have it in the pose,
and between which two tints those of its vertices lie, or 0 where nothing lies over it: the roots of what is left
of red, green, blue and roughness, 4 bits each, of the lower one and then of the higher one.

**Errors** are two halves of a word: how far places are off, and how far light is off as a distance.
Each is a number of 32 bits in steps of the grid, less its lowest twelve bits, rounded up, less
256,000. 0 is none and 65,535 is more than any.

**Geometry** of a cluster begins on a line, and has first of all its vertices. Two words tell a
place in steps of the grid from the corner of the box, x first, in up to 34 bits, how it is lit there,
a normal on an unfolded diamond, in 22, and how far those that it stands for agree in the last 8.
Where a picture lies on it, or a place takes more than 34 bits, they are four: 48 bits of the place;
which way its pictures go there from their left to their right, turned around the normal *n* by so
many 65,536ths of a whole turn, from (0, −*n*z, *n*y), or from (−*n*y, *n*x, 0) where *n*x is a half or
more, or, where that is not told and something lies over the surface, how far each part of its tint is from the lower to the higher
of the two of its cluster, 4 bits each; the normal in 22, the place in a picture (17 and 17), and how far they agree in 8. And where a
place takes more than 48 bits, four more, of which the first has the rest of it. On the next line
begin its triangles, a word for each, that names its corners in a byte each, the triangle `k`
beginning with the vertex `k` as long as there is one; and in the highest byte which triangle comes
`k`-th in an order where eight that follow one another lie close together, as light looks for them.
And on the next one again, of what bends, a line
for each vertex: the numbers of four bones in 16 bits, and how many 255ths each carries in 8; and for
each bone that the cluster hangs on two lines with the box of what it carries at rest: the middle and
the number of the bone, and half of it.

## The file of pictures

Numbers of 32 bits, little end first; the pages after them, each from a whole number on.

| Words | |
| --- | --- |
| 0, 1 | `PICS`, edition 1 |
| 2, 3 | how many pictures, how many pages of all of them |
| 4 | where the table of pages is |
| 8 on | five for each picture: how wide and how high it is, both powers of two up to 32,768; which page is its first; what there is beyond its sides (across, and four times that down: 0 the same again, 1 as in a mirror, 2 the last texel); and its mean: red, green and blue as a screen is told of them, and how much of a metal, a byte each |
| the table | two for each page: at which word it begins, and how many bytes it has |

The **pages** of a picture go from its finest level to the one that is 128 texels long, each row after row; and then comes the one that has
all smaller levels, each with its rim: that of 64 texels begins at (0, 0), and those of 32, 16, 8, 4, 2 and 1 at (80, 0), (80, 48), (112, 48), (112, 72), (80, 80)
and (98, 92). Where each of them lies the table says: the command lays those of a level by blocks of 4 × 4, one block after the other, and in each of them those of a
square of two side by side, so that whoever looks at a part of a picture has few parts of the file to ask for.

A **page** has 144 × 144 texels, 128 × 128 of its own with eight more of what is beside them on each side. Of each it tells nine numbers from 0 to 255:
red, green and blue, as a screen is told of them; how much of a metal it is; which way it leans, along the picture and up it, as a normal map has
it; how rough it is; how far the ways spread that its texels lean, as the root of what their mean is short of one; and how much of the light from all around
gets there. They make nine planes: how much light there is, (red + 2 green + blue) / 4; how much redder it is than blue; how much greener than half of both; the
others as they are, and the last one half as fine.

| Halves of a word | |
| --- | --- |
| 0 | a bit for each plane that is told by waves; the others are the same all over |
| 1 | the step, in 64ths |
| 2 to 10 | what each of those others is: 64 times what it is and 512 |
| 12 on | for each of the planes that are told by waves, for each of its 18 rows of blocks, or 9, at which half of the page it begins |

Blocks are of 8 × 8 texels, and told by how high their waves are: those of a JPEG, so that the sum of their squares is that of the texels. Before
that 128 is taken off, but for the two planes of a difference. The waves come by how fast they go, across and down together, and of those that go as fast that first which goes
down only. A number stands for as many steps, times 1, 2, 1.5, 1.5, 1, 1, 1.5, 1.5 or 1 by its plane, and times 1 and an eighth of how fast its wave
goes.

A **row** is bits, the lowest of each half first. Each block tells how far its first number is from that of the block before (0, 1, −1, 2, −2 … as 0, 1, 2, 3, 4 …);
how many others are not nothing; and of each of these how many that are nothing come before it, how high it is, less one, and a bit that is 1 if it is less than
nothing. A **whole number** *x* of the length *k* is told by *x* / 2ᵏ ones and a nought, and then by its lowest *k* bits; or, where that would be fourteen ones or more, by fourteen and
16 bits. How long each is goes by those before it, with whole logarithms to the base of two, and means that are counted in sixteenths and rounded down:

- how far a block is from the one before: 8 for the first of a row; then the logarithm of *d* + ½, *d* being 4 and, after each, the mean of itself and
  of what was told;
- how many: that of ¾ *m* + ½, less one, *m* being 8 and going on in the same way;
- how many come before one: that of the places that are left for them, less that of one more than the numbers that are left, less two; and nothing is told where no
  place is left;
- how high: that of 11/16 *h* + ½, and 0 as long as *h* is less than 15/16. *h* goes on in the same way through a block, from what it was after the first number of
  the block before, and from 2 in the first.
