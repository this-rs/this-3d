# Nadir

Nadir lets you choose a landing site on a fictional planet, descend from
orbit and explore on foot or by swimming. The default 22-second flight
starts 13,500 km above the ground and ends at eye level, 1.70 m above
a lakeside trail. The planet has a radius of 6,371 km. The camera
animation compresses travel time.

Terrain geometry, snow, trees, clouds and waves are generated locally. The trail
and boulders combine procedural materials with two [CC0 surface scans](materials/README.md).
The asynchronous `createDescent(canvas, origin)` decodes the four local
JPEG maps before drawing. The optional origin comes from
`worldFrame(latitude, longitude)` in `world.js`. The standalone build
embeds the maps, player and workers.

### Run from the lake into a street survey

From the repository root, bundle the two local exports produced by
`npm --prefix runtime run banc:quartier` in this-game. Set `OUT` to its
`target/quartier` directory.

```sh
node web/examples/descent/offline.mjs nadir.html --gpu-only --wasm --lead="$OUT/lead.glb" --district="$OUT/monde"
```

Open `nadir.html?meteo=0#course-ville` for the continuous run. Take
control with the movement keys or **Piloter**. Use `#lac-ville` for a
manual start, `#entree-ville` for the trail junction and `#portrait-ville`
to see the skinned lead. The lake chart embeds one street survey and
vertex stream. Off-site landings retain the original geography.
The survey supplies planted positions to the forest generator and
obstacle envelopes to the walker. Street blocks share vertex buffers,
atmosphere, facade finishes, the sun depth pass and the walking rig's
contact shadow. Street glazing approximates reflections from the sky.
The survey contains facades and parked vehicles, with no indoor navigation.

For a close look at the same face in the street, use
`?meteo=0&heure=14&jour=345#peau-ville` or change the fragment to
`#profil-ville`. Change the hour to see the shadow move with the sun.

For a reproducible smile use
`?meteo=0&heure=14&jour=345&age=72&veines=1&expression=joy#peau-ville`.
The lead accepts `age` (26–86 years), `veines` (0–2, default 1) and the name
of a clip in the embedded GLB, for example `rest`, `joy`, `anger` or `surprise`.
An unknown clip leaves the lead at rest. The regular player without a People
export has no character inspector.

The People loader also accepts `createPeopleLead(bytes,{age,veins,expression})`
and `lead.setSkin({age,veins})` on a live model. Muscle folds use the actual
morph weights. A damped response to motion and gravity displaces the cheek,
jaw and exposed soft tissue in the colour and shadow passes. Skin compression
affects fine relief. Vessels are bind-pose landmarks for this particular
lead. The age response adds to the age already baked into the export. It
approximates changes in soft tissue, pigmentation and hair colour, without
changing the skull or regenerating the underlying anatomy.

The mouth uses the People tissue tags and the visible solid angle in vertex
alpha to distinguish tongue, lining, gums and enamel. Moving lips occlude
direct sun. The same geometry participates in the head shadow map.
For leads with `_DENTAL`, per-tooth wear changes the highlight and the
thinner incisal edge scatters incident light over a broader angle. Only
older exports receive the original vertex correction for the two central
incisors. Eyelashes and eyebrows preserve projected coverage below one pixel.
After morphing, the upper lid and eyelash roots follow the rotating
7.8 mm corneal cap. The face depth passes use the same displacement.
The lip surface responds to the pose and moisture, with a damped specular
lobe at grazing angles. The iris rotates with each eye. Its lower tear
meniscus uses the lid margin in the head frame. Both pupils share a small
variation in radius. Fixations lead the neck turn and ease into the walk.
At portrait distances, short guides grow from the forehead triangles in
the direction of the exported strands. Their density and colour derive
from the parting, with a separate budget of at most 2,000 fine hairs.
Exposed guides receive a separate coverage pass with finer curves. Dense
bundles attenuate backlighting. The same rest-space waves move with
their guide when viewed from different angles.

The build measures the path to the opposite skin surface in the rest pose
and stores the exit normal and distance in millimetres in `_SKINPATH`.
The original GLB is unchanged. The shader estimates red, green and blue
transmission from this path and the incident light. A 512² depth map of
the moving head and hair fades in between 44 and 86 projected pixels of
head height. The renderer skips this pass at night and for distant faces.
This is a local approximation of skin scattering. It does not recompute the
thickness of the tissue for each facial expression.

### Trees

The trees are grown by `crates/flora`, year after year, from the light that
each bud gets ([how](../../../docs/trees.md), and [what is done with them
here](TREES.md)). `materials/trees.bin` holds eighteen of them, and
`materials/wood.bin` their bark, their leaves, their feet and what lies under
them. `trunk.js` makes the mesh of a stem with its roots, `tree-mesh.js` that of
the limbs, and `wood.js` gives the leaves of the last twigs.
`timber.js` draws them up to 84 m, without the branches that `clearance.js`
finds in a neighbour or in the ground. Further away
`impostor.js` has pictures of the same trees, taken once at the start from
four sides (the four others are their mirrors). A picture holds how much
light comes back from six sides, not colours, so the same ones do for every
hour. From `#racines`, back away and switch observer profiles without moving
to check the handover. Seen from far above the pictures lean back, and
still lose some parallax. Under the canopy, the local shade grid places ferns
and fallen leaves using tree positions and crown widths. The regional
surface shader blends planet-fixed projections to keep the direction of
snow and rock detail stable when a single projection becomes edge-on.

`sun-map.js` looks at the trees around the eye from the sun, six
centimetres to a texel. The ground, the plants on it, the stones and the
trees themselves read there which spots of sun get through. It is drawn again
after nine metres of walking. Beyond 60 m the broad shade of the forest chart
takes over.

The close foliage shares two arrays across landings: 448 × 768 × 3 for the
twigs of the trees (that of a spruce is in it twice, from above and from its
side), and 768 × 768 × 2 for the thickets by the lake.
The first comes with the trees, and the first planet worker bakes the second
once. Each texel stores two
tangent normal coordinates, a tissue value and coverage. Hardware mip
filtering averages the three attributes weighted by coverage.

The same growth pass gives the nearest shoots a spatial model. The two
sides of a leaf bend around a midrib and twist from the petiole to the
tip. A needle of the pine or the spruce is a strip that turns on its way, a
millimetre wide, as many of them as are counted on real shoots
(`crates/flora/src/twig.rs`). Tissue, exposure, age and the
orientation of the actual facets affect reflected and transmitted light.
The material approximates light transport. Leaves have no collision body.

The worker transfers five indexed models once. The thickets have a
budget of 137,000 additional triangles and the trees one of 420,000, as a twig
of a spruce has ten thousand needles. There is at most one instanced draw per active model. The selector in `shoots.js` ranks nearby
shoots by distance and span, those of the thickets by viewing direction too.
Those of the thickets fade into the atlas before the budget cut. The leaves of
the trees take the place of their picture as flat as that is, and unfold as
the eye comes near. Of a twig only the nodes that are on its stretch of wood
are drawn, each with its whole leaf.
The distance test samples isolated crowns every 25 cm from 55 to 95 m.

### Visual review before delivery

Run `node web/examples/descent/check-foliage.mjs` to check the shoot
layers of the thickets in WebGL 2. Turning the light must preserve the alpha mask. In
transmitted light, compare wood, veins, mature blades and new growth.

Capture the same nineteen cameras before and after each landscape change.
Run the current capture script against both checkouts. Install the web
dependencies and run `bash wasm/build.sh --planet` in each one first.

```sh
node web/examples/descent/capture-landscapes.mjs /tmp/before ../this-3d-before
node web/examples/descent/capture-landscapes.mjs /tmp/after .
node ../this-game/runtime/banc/comparer-nadir.mjs /tmp/before/manifest.json /tmp/after/manifest.json /tmp/compare.html
```

Use new output directories. Both runs use the same camera list, 1152 × 648
pixels and frozen clocks. Add `--gpu` to both captures to require hardware.
Check the uphill trail (`#amont`), ground sky (`#cimes`) and forest edge
(`#lisiere`). For ground views record both eye and terrain elevation.
Review the root junction, forest gaps, backlit grass, opposite slope, cloud
edges in vertical and oblique views, and a control ridge. Compare against
the linked photos and studio references. Check transitions in motion as
well. A still cannot verify frame times or temporal stability.

Compare the contact mesh at the five low viewpoints from the engine
root. Both checkouts need web dependencies and the same WASM build.
The second command replays the original eye in absolute coordinates.
The JSON contains 41 contact samples over 1.25 m. The reported range
and RMS remove each profile's linear grade. The change between heights
uses absolute metres before removing grade and is reported in mm.

```sh
node web/examples/descent/check-ground-profile.mjs --root=../this-3d-before --out=/tmp/old-ground
node web/examples/descent/check-ground-profile.mjs --poses=/tmp/old-ground --out=/tmp/new-ground
```

### Playing locally

With the web dependencies installed, serve the web directory and visit
`examples/descent/`. The standalone file also works without a web server.
Enable JavaScript. Build the file from the repository root.

```sh
node web/examples/descent/offline.mjs nadir.html
```

Press **M** to hide or restore the controls in either renderer.
On dry ground in first person in WebGL 2, **B** lowers the camera to
22 cm or restores walking height. Try `#relief-terre`, `#relief-herbe`,
`#relief-sable`, `#relief-roche` or `#relief-neige`. In third person
**B** still changes the shoulder view.
Compare `#course-eau` and `#marche-eau` at the same shore. The lens
follows the legs into the lake, then holds on a submerged contact.
**R** runs another pass. Take control with **Piloter** and hold **Shift**
while moving to run. The live solver samples the shore film and lake
at the contact, clips submerged volumes against sand and returns the
spray impulse to the ripple solver. Saturated sand keeps the real
support history after the swimmer floats. The shallow-water model,
jet breakup and soil coefficients approximate these interactions.
`#mesure-rive` counts completed GPU frames separately for the entry
and underwater phases of the same run.
Use `#pas-terre`, `#pas-sable`, `#pas-herbe` and `#pas-roche` for a fixed
camera on a crossing. **R** repeats the walk over the same ground.
Opening a comparison in a fresh tab isolates the footprints from the
normal hiking journal. Add `?heure=12&jour=80&meteo=0&charge=25` before
the hash to add 25 kg to the pressure on the soles (0–35 kg, with 73 kg
body mass). The load affects contacts only, not the avatar's build.
`#mesure-pas` measures four 3-second passes on the hardware player.
Each pass tracks the moving feet, changes the lens and holds on the marks.
Open `?heure=12&jour=80&meteo=0#approche-lisiere` for the manual approach
just above 120 m. `#mesure-lisiere` crosses this level in both directions
over ten seconds. Both measurements require an identified hardware GPU,
count completed frames using WebGL fences and report the 95th percentile,
maximum and count of completion gaps over 25 ms per phase. Initial setup
is separate. A 60 Hz simulation tick does not imply a 60 Hz display.

The full scene uses WebGL 2. Open `#monde`, drag the globe and use the
wheel, the slider or a two-finger pinch to descend at the reticle.
**Traverser** starts near the cloud tops at the selected coordinates.
A context loss pauses the player, including during creation and terrain
loading. After four seconds the player offers a manual retry and continues
listening for automatic restoration. The scene keeps its CPU arrays, tracks
and simulation state. A site cannot override a disabled graphics driver.
On orbital starts the initial draw uses the globe. Drivers with parallel
shader compilation prepare additional terrain variants one at a time.

To embed a complete player, build the standalone page above and provide
a container with a width and height. See [the explorer API](../../../docs/explorer.md).

```js
import {createExplorer} from '@this-rs/3d/explorer';
const world = createExplorer(document.querySelector('#planet'), {url: './nadir.html'});
world.navigate({view: 'ground', lat: 0, lon: 0});
```

### Local GPU and frame pacing

Build a self-contained player for the viewer's own browser.

```sh
bash wasm/build.sh --planet
node web/examples/descent/offline.mjs nadir-gpu.html --gpu-only --wasm
```

Open the file directly or serve it as static HTML. The GPU-only build
excludes the network relay, recording and Canvas player. Its offline
policy blocks all connection requests. The source player also requests
a local accelerated context. The browser selects the adapter.
The first request matches 14e6ca4e, with high performance, an opaque
canvas, antialiasing and stencil. A known GPU can start on this call.
If the driver name is hidden, the player discards the unverified
context and tries `failIfMajorPerformanceCaveat` on a fresh canvas
before attaching input handlers. The browser ignores new attributes on
a canvas with a context. If the original request returned null, the
player tries strict high performance and default profiles, then the
original quality with default and integrated GPU preferences. Only
strict requests may accept a masked renderer. All GPU-only paths reject software
drivers and missing HDR, stencil or 4× MSAA. The brand tooltip and
`canvas.dataset.gpuProfile` indicate the selected path. Driver names
can be hidden or incomplete. How many pixels are drawn is said under
[A frame on a large screen](#a-frame-on-a-large-screen).

When a browser restores multiple tabs, Nadir waits for its document to be
visible before requesting WebGL or starting the terrain worker. An explicit
`GL_RENDERER = Disabled` or `GL_VENDOR = Disabled` on startup defers the
next request by 1.2 seconds, once. If the backend is still disabled,
the remaining power preferences are tried without duplicate strict requests.
A strict context restored with a masked name keeps its original profile.

A refusal on the independent blank canvas means the browser cannot provide
WebGL 2 to that page at that instant. It does not identify a faulty GPU or
prove that a setting was changed. On Chrome, check the WebGL2 status, GPU
process crash count and Problems Detected in `chrome://gpu` before restarting.
If Chrome reports its crash limit, close the 3D tabs, quit the entire
browser (⌘Q on macOS) and relaunch with a single tab. A page reload
does not restart the browser. An interrupted Metal compiler connection
in CreateRenderPipelineState identifies a failed pipeline build, but
does not identify the initiating shader or even the tab. A web page cannot
re-enable the GPU or read those internal pages. A successful context followed by
`webglcontextlost` is tracked separately, with the most recent GPU fence.

The interactive player and the GPU tour use `orbitalStart: true`, including
deep links to a flight. Call `view.waiting(progress, progress, look)` on animation ticks
before drawing. The player leaves the previous view visible when a seek
overtakes preparation. The initial viewport is used directly. A cold
`#vol` no longer draws a throwaway landing at 96 × 54. The synchronous
capture API still warms its landing unless explicitly asked to stage it.

The queue issues at most one texture or program job per tick. The usual
lead time is three octaves in altitude. Wheel and pinch gestures also
provide a destination to `view.waiting(next, goal, look)`. The optional
pose lets the queue anticipate the avatar, the reflected avatar and
water-only passes before a direct jump to a new position. The camera advances
only to a prepared position. Time spent waiting for a GPU job does not
accumulate as camera motion. A large gesture advances at most 0.008 of
the route per frame plus the final half-slider-step tolerance. A nonblocking WebGL fence and, when
available, the parallel link completion flag precede Three's uniform
and attribute queries. A program link alone cannot validate a native
pipeline. On first use of a tracked material with a new attachment
class, the next warm-up and frame wait for the real draw fence. Regular
frames keep their normal queue depth. Only the predicted landing tile
is prelinked. Water-specific programs are queued near the shore or
before a direct jump into the lake. Rendering always follows the
actual simulation and terrain bounds.
Terrain above 155 km omits the material branch whose weight is zero.
The upper sky samples the integrated cloud target. Near the ground the
local sky and its reflection retain the full volume integration.

On the default descent, the camera can already see below the entire
cloud shell before reaching 2 km. The approach keeps the same sky
and terrain programs across that altitude. The lake, ridge and
near-ground optimizations start separately. Terrain blocks keep their
index order when the renderer combines adjacent draws.

The final camera blend starts at a reference clearance of 8 m. The
height readout follows the ground under the approach and blends into
the walking reference with the camera. The blend alone never enables
the water contact shader. The wind-driven surface and the walker's
shadow stay active on dry land. A wet actor, wake or active shoreline
selects the coupled surface, including when the camera is stationary.
The grains, colour scan and normal scan share one texture array with
independent 1024 × 1024 layers, mipmaps and anisotropic filtering.

Live GPU playback waits for the first confirmation before profiling
and keeps at most two unfinished scene draws. The loss report includes
the driver when available, the requested position, the active preparation,
tracked first draws and the last observed completion. A phase such as **Vol** describes
a submitted view. It cannot identify a faulting driver command.
After a restore the old marker remains diagnostic only. The new
context must confirm a frame before profiling or queuing a second
frame. After two losses within two minutes during playback, resubmission
requires a click even when WebGL itself has recovered.

Open `compare-context.html` on its own to isolate browser startup.
It makes a default request before any player code, then compares the
14e6ca4e and 4951323f first requests on separate canvases. No scene
is loaded. A successful context alone does not establish hardware
acceleration, usable frame time or even a complete framebuffer.

Use `#diagnostic` to isolate the shore and lake programs on the local
GPU. Close other 3D tabs first. The test only runs after a click. It
submits one real indexed terrain draw per variant and waits for a WebGL
fence before advancing. The identifiers are FNV-1a fingerprints of the
vertex and fragment sources handed to WebGL, including Three's prefixes.
The last step is saved in this tab's session storage when available.
There is no automatic replay or remote report. A failure identifies a
draw or compilation in this isolated run. It cannot retroactively name
the program in an earlier driver crash or measure the frame rate.

Start at `#monde` for interactive exploration. **P** starts a fresh
`#mesure` run. Keep the tab visible at a fixed size. Five seconds of
rotation precede the normal 22-second crossing with walking, swimming
and diving. The simulation may advance more slowly during long stalls.
Measurements always use elapsed time. Each phase counts completed
WebGL draws from its first submission through its final fence, including
the outstanding queue. P95 and maximum show observed gaps in ms.
The maximum includes the wait for the first confirmation. The live
counter instead uses a rolling second. Fences are polled with a zero
timeout. They confirm GPU execution, not physical display scan-out.
Results stay on the device.

Use `#mesure-feuilles`, `#mesure-nervures`, `#mesure-aiguilles` or
`#mesure-epicea` for two five-second sweeps across one crown with fixed
weather. For example, run `node web/examples/descent/check-device.mjs
--gpu --tour=aiguilles` with hardware acceleration. Compare the same
viewport, device and browser. A software renderer cannot certify 60 fps.

Use `#mesure-paroi`, `#mesure-poudre`, `#mesure-pont` and `#mesure-sable`
for two five-second pullbacks per site. The
walker stays at the same landing. The sun and weather source are fixed.
Try `?heure=13&jour=355&meteo=0#sol=-49.19686,-29.55858` to move freely on
the first slope. The camera coordinates select a view only.

The shared material resolver in `presentation/surface-detail.js` uses the
long dimension of a projected pixel, measured in metres on the receiver.
Each band fades as its physical width goes from eight to two pixels.
Rock joints, bonded snow grains, soil, clothing and building finishes use
different widths. Split planetary origins preserve the local phase of the
two oblique folds and the close rock scans. The scans affect reflectance,
shading and the edge of snow cover. Collision and footprints still use
the actual terrain and contact fields.

From the repository root, `node web/examples/descent/check-surface-detail.mjs`
renders the four sites at fixed simulation time. It checks image signal in
small regions and repeatability of a round trip. Readback cost includes the
driver queue. Contrast alone cannot establish realism or temporal stability
in motion. Use the live tours above to inspect motion.

Use `#mesure-contrejour` for two five-second pans across a backlit
valley. Compare the mid-distance pines with the grass on their slope.
Use `#mesure-plage` for two five-second camera sweeps around the backlit
hiker at `#plage`. The hiker holds position and heading in walking clothes.
Each sweep starts at camera detail 0.50, eases out to 0.15, closes in to
0.85 and returns to 0.50. Weather stays fixed. Run the same GPU test with
`node web/examples/descent/check-device.mjs --gpu --tour=plage`.

Use `#mesure-ilot` to follow the low island off the western shore through
two five-second ascents and returns. The camera moves sideways while the
water keeps moving at a fixed solar and weather epoch. Run
`node web/examples/descent/check-device.mjs --gpu --tour=ilot` for cadence,
or `node web/examples/descent/check-horizon-motion.mjs` to inspect the
projected shore in the framebuffer along the same route.

The **Forêts** menu includes eleven views of [solver-grown trees](../../../docs/trees.md)
and four regional landings. Named views supply daylight on arrival unless
the URL specifies `heure` or `jour`. Free travel keeps the planetary clock.

Run the following to exercise the two
refusal paths or to benchmark a hardware-equipped machine.

```sh
node web/examples/descent/check-device.mjs
node web/examples/descent/check-shaders.mjs
node web/examples/descent/check-currents.mjs
node web/examples/descent/check-handoff.mjs
node web/examples/descent/check-steering.mjs
node web/examples/descent/check-pan-light.mjs
node web/examples/descent/check-device.mjs --gpu
node web/examples/descent/check-context.mjs
node web/examples/descent/check-loss.mjs
node web/examples/descent/check-rebuild.mjs
node web/examples/descent/check-context.mjs --gpu
node web/examples/descent/check-flight.mjs
node web/examples/descent/check-flight.mjs --gpu
node web/examples/descent/check-shore.mjs
node web/examples/descent/check-shore.mjs --gpu
node web/examples/descent/check-parallax.mjs
```

The flight test records actual program links and immutable texture
allocations at 1067 × 1252 from cold orbit to the lake, including
abrupt seeks. It also checks the active programs, sampler counts and
index uploads across the 2 km handoff in both directions. Open
`#vol=0,0,0.5485` and zoom to 54.92% to repeat the descent manually.
The shore test follows the third-person route at 1920 × 1012 from
`#vol=0,0,0.8561` through 85.68% to landing. It checks the programs
actually drawn, verifies that swimming enables contact at 640 × 360,
and rejects any synchronous program link inside those six frames.
Only the tests read pixels to force completion.
The context test uses the browser's loss extension before Three starts,
during loading, and after rotating the globe. It checks full-size draws,
coordinates, the delayed restore, zoom on the original canvas and the
manual restart after two playback losses.
Without `--gpu` it exercises local WebGL on SwiftShader. The GPU-only
player still rejects software devices.

For a hosted preview that injects a browser check, keep the offline copy
separate. Package it before building the hosted page. Replace the example
origin with the exact HTTPS origin serving both files.

```sh
zip -j nadir-gpu.zip nadir-gpu.html
node web/examples/descent/offline.mjs nadir-gpu.html --gpu-only --wasm --preview-origin=https://preview.example.org
```

Serve the ZIP alongside the page as `application/zip`. Only the hosted
page allows connections to the configured origin's
`/cdn-cgi/challenge-platform/` path. The player itself opens no connection.
If all creation requests fail, the player tests WebGL 2 on a separate
2 × 2 canvas with the browser defaults. This context is discarded
immediately. A WebGPU adapter check, where available, is diagnostic
only. A Chromium creation error containing `GL_RENDERER = Disabled`
does not identify the cause. The copy button keeps the report local.

### Optional compatibility preview with WebGL relay

Compile the Rust planet module from the repository root with the
`wasm32-unknown-unknown` target installed. The build embeds its bytes in
the standalone page and workers. Passing `--wasm` checks that the binary
exists before packaging. The preview server reads the same binary at
startup, so restart it after recompiling.

```sh
bash wasm/build.sh --planet
node web/examples/descent/offline.mjs nadir-webgl.html --webgl --wasm
node web/examples/descent/serve-webgl.mjs
```

Open `http://127.0.0.1:3000/nadir-webgl.html#monde`. The Rust module
in `src/planet.rs` computes regional heights, global elevations and
geographic projections into local height fields. All levels share the
same double-precision coordinates. The loader checks ABI version 1 and
uses the JavaScript implementation if WebAssembly is unavailable. The
canvas attribute `data-terrain` reports `rust-wasm` or `js`. Shaders,
materials and lighting still use WebGL 2.

Local WebGL takes priority. If it cannot start, the HTTP build with
`--webgl` sends input to `/nadir-frame` on its own origin. Each viewer
has an isolated offscreen Chromium page running `flight.js`. The server
uses SwiftShader by default. Pass `--gpu` on a host with a working
driver to request hardware rendering. The client receives lossless PNG
frames with one outstanding request per viewer. Keep this service private.

For a private CPU-only Linux host with Mesa and Xvfb, try the optional
llvmpipe backend. Start it on an isolated X display with TCP disabled.

```sh
xvfb-run -a node web/examples/descent/serve-webgl.mjs --mesa
xvfb-run -a node web/examples/descent/check-navigation.mjs --mesa
xvfb-run -a node web/examples/descent/check-relay.mjs --mesa
```

This explicitly overrides Chromium's graphics blocklist for the offline
renderer process only. It never navigates to a user URL. The server probes
llvmpipe for WebGL 2, HDR, stencil and 4× MSAA before using it. If the
probe fails or DISPLAY is unset, it uses SwiftShader. The client reports
the active driver and request latency. Benchmark on the intended host.
Neither software driver measures native GPU throughput.

The server warms one unclaimed page at startup. The first viewer can
claim it during initialization. The player HTML supports gzip and
conditional requests. Frame responses remain private and uncached.

At most three viewers can render concurrently. A new viewer may replace
the least recently used idle page. Pages also expire after three minutes
of inactivity. A new page resumes the last confirmed horizontal position
and heading for the same destination. Transient water and animation state
restart. A busy response is retried up to four times at one-second
intervals. A lost response is never automatically replayed.

If local WebGL is unavailable, the standalone file and
`?rendu=local#monde` ask before opening **Vue simplifiée (Canvas)**.
This first-person preview is also available on request after a failed
relay request. Run `node web/examples/descent/check-wasm.mjs` to test
both paths.

On a software relay, moving and stationary views have the same default
resolution, including on old links with `?navigation=1`. The client shows
the actual dimensions in the WebGL menu. Select **Autoriser l’aperçu
480 px** there to trade detail for faster input on a slow server. Each
idle refinement uses the same weather and simulation instant. **M**
hides the controls for an unobstructed view.

On a stationary first-person view with enough room inside the server
resolution limit, the relay can capture up to 8% extra pixels on each
side. The on-screen pixel spacing and viewport stay the same. During a
short turn the client projects these real peripheral samples into the
new direction, then replaces them with a new WebGL frame. It stops at
the last fully covered angle. Walking, swimming, orbit, faster turns and
third-person translation require new frames. No synthetic image counts
towards the WebGL rate. To measure local turn updates separately run
`xvfb-run -a node web/examples/descent/check-look.mjs --mesa`.
The native player's cadence counts animation callbacks that submitted
a new WebGL view. Its GPU duration, if supported, is shown separately.

The local and remote renderers share the starting cameras in
`scene-start.js`. For example, `#sentier` opens at eye level,
`#sol` shows the walker, `#nage` opens the close view at the shore and
`#plongee` starts in deep water. The relay's **Vues** menu also offers
the lake, snow, island, woodland, sand and low vegetation.

Automatic background frames stop on this slow path. **Animer** enables
continuous updates of wind, weather and the water even while standing
still. Weather uses its own clock. Shore and swimmer physics use elapsed
simulation time so a delayed image does not clear the wake. These choices
never change the resolution or animation policy of the local WebGL player.

The remote controls support orbit, weather, the cloud layer, landing,
walking, first/third person (**V**), swimming and diving (**C** and
Space). Remote **Nage** starts in deep water. WebGL readback, PNG
transport and software shading add latency. The displayed time is per
request. Measure local rendering independently with `benchmark.mjs --gpu`.
Run `node web/examples/descent/check-relay.mjs` for remote navigation,
`node web/examples/descent/check-navigation.mjs` for timing, idle requests
and full-size restoration, and `node web/examples/descent/check-immersion.mjs`
for pixel comparisons of waterline clipping and underwater reflection culling.

The terrain worker also integrates a 12 mm design storm on the 26 m
daylight grid. Downhill flow splits across lower neighbours. The solver
accounts for infiltration, ponding, sediment transport and export.
Materials sample moisture and deposition from the existing light texture.
This is a static estimate per site. It leaves geometry and walking heights
unchanged.

### Standard offline build

If WebGL 2 fails in the standard build, the local view opens automatically. Canvas 2D
displays a software rasterizer with the same spherical coordinates,
elevation function, weather fields, wind and atmospheric clock. Tap
to centre a point, drag to rotate, or use the arrow keys. **Nuages**
positions the eye at 13.2 km. The slider or wheel moves through the
volume in either direction. **Descendre** and Space start or pause
a descent. Set **Météo** to **Figée** for a stationary air mass.

**Sol** takes you straight to the point under the reticle. At eye level,
drag to look around. Move with WASD, ZQSD or the on-screen joystick.
Hold Shift to run. The same walker handles slope limits, acceleration,
water drag and collisions with the rendered trunks and boulders.
**Orbite** returns over the current position. Both renderers understand
`#monde=latitude,longitude` and `#sol=latitude,longitude` without a reload.

The standalone build sends quadrants to four workers. It presents only
complete frames and reuses terrain visibility while only the air moves.
Both sides of each optical axis trace the same overlapping cloud rays.
Orbital motion keeps the same pixel grid at rest and during rotation.
The offline build also precomputes fractional land and snow coverage
from the planet and filters it at the projected footprint. Only closer
views refine the image at rest. The unbundled player or a browser blocking
workers can use the same rasterizer on the main thread.

The CPU path has simpler lighting, lower resolution and fewer cloud
samples. It receives the same solar instant and lunar directions as
WebGL. Both paths draw the Moon behind the cloud layer, including the
unlit limb over the Sun during an eclipse. Ground views use a depth buffer and local terrain rings in
first person. Deep water keeps the eye at the surface. The animated
characters, immersion and detailed material scans require WebGL 2.
The displayed CPU rate counts presented images, including the deliberate
resting cadence. The WebGL benchmark rejects this mode.

To include an optional recording for devices without either renderer, run
the following with Chromium and FFmpeg installed. This version opens
at `#meteo` unless another hash is specified. The recording is dormant
until both renderers fail. The diagnostic distinguishes context creation and loss,
shader errors, renderer initialization and resource failures.

```sh
node web/examples/descent/capture-weather.mjs /tmp/nadir-weather
node web/examples/descent/offline.mjs nadir.html /tmp/nadir-weather
node web/examples/descent/check-weather-player.mjs /tmp/nadir-weather
```

The silent recording uses 312 engine frames at 832 × 468, encoded at
24 fps. The first seven seconds hold the camera still at 14 km. The
next six descend to 4 km with weather at 30× throughout. The encoding
rate is independent of the frame rate during capture. **Comparer**
reveals the two 1440 × 810 stills at the start and end of the fixed
shot with an interactive divider. It works without a video decoder.

Play or reverse the flight, scrub with the slider or the mouse wheel, and
drag or use the arrow keys to look around. Page Up and Page Down step
along the flight. PNG saves the drawing buffer without the UI.
The canvas is opaque so multisampled leaf coverage is applied only once.
The reflection buffer retains its own alpha channel for shoreline coverage.

## Choose a landing site

Select **Orbite** and drag the planet under the centre reticle. The
pointer holds a geographic point on the sphere. A quick release carries
the rotation forward with exponential damping. Press again to stop it,
or use the arrow keys to fine-tune the coordinates. **Descendre ici**
and **Lecture** fly to the reticle, **Sol** starts on the ground, and
a short tap on the globe selects the touched point. **Tourner de 90°**
centres the view on the equator 90° farther east. The pole button
switches hemispheres. Picking intersects the camera ray with the
reference sphere, so relief can shift the target near the horizon.

The renderer keeps the site in memory during rotation. A quaternion
rotates the sampling frame and the selection ray together. A 192 × 192
map per cube face stores filtered elevation, dry-land coverage and snow
coverage in geographic space. The standalone player builds all six faces
in the initial lighting worker and transfers the buffers once. Site changes
reuse the texture. These maps come from the same procedural
height field as the descent. Clouds use a single planet-fixed density
field in three dimensions. The globe, the descent and the horizon all
sample the same air at each geographic position.

Cloud optics use compact radial kernels at four independent scales in
a repeating 80³ volume. The weather seed and the wind trajectory stay
fixed. Water vapour varies through the depth of a convective cell around
the same 6.2 km reference as the terrain shadow. Oblique rays use more
of the 36 integration intervals near the eye and filter over the full
support of each node. The lake filters wave heights and normals together
at the projected pixel footprint and overlaps the existing mirror taps
away from the waterline.

The condensation threshold and vertical structure stay in world units
as the lens crosses a cloud. The pixel footprint filters unresolved
eddies. Changing zoom never advances the model clock. For a fixed-time
comparison, set **Météo** to **Figée** before scrubbing.

In high country, uplift, latitude, bedrock and climate blend a narrow
fluvial section into a wider glacial trough with hanging tributaries.
Ribs between gullies vary in strength. These are analytical profiles,
without an evolving erosion or ice-flow solver. The Rust kernel and JS
reference compute the same heights. Previously saved highland views
may have different ground elevations. The original inlet is preserved.
The warm belt raises the snowline by up to 1,560 m. Wind shelter,
exposure and slope determine where rock breaks through. Overlapping
drift fields break up the surface at walking scale. Inspect both
`?heure=22&jour=355#vol=-49,155,0.49` (glacial valley) and
`?heure=21&jour=80#vol=4,151,0.49` (river valley).
At altitude, two oblique material projections break the square repeat
without changing the geographical climate samples used to site trees.

The sun button opens **Ciel et mer**, with a local clock, seasonal
shortcuts and a day counter. The clock uses apparent solar time.
For example,
`?heure=17.45&jour=80#sentier` starts at the lake at 17:27 on the
March equinox. The reference hour at longitude zero (default 07:36)
and day (1 to 10,000, default 172) remain fixed during travel. The local
clock advances an hour per 15° east and the local day changes at midnight.
Only the seasonal date repeats every 365 days. Direct links to named snow and
remote forest close-ups start at 09:30 local on day 80 unless overridden. Switching hours rebuilds directional
lighting asynchronously and keeps the current camera, canvas and tracks.

Drag the marker across a local day to preview lunar altitude (gold) and
equilibrium sea level (turquoise). The centre line marks zero on each
scale. The lake responds to the slope of that potential. **Pleine lune**
looks for a bright night around the next opposition. **Prochaine éclipse**
searches the next 365 days for an umbral lunar or solar eclipse above the
local geometric horizon, selecting its peak to the nearest minute. It
skips the current eclipse. The search ignores terrain and weather.
**Appliquer** commits the selected instant.

**Astre** lists the Moon, seven planets and 26 guide stars. Read
their local altitude in degrees. For planets and stars, the panel
also gives the apparent magnitude and, at night, the azimuth clockwise
from north. On the ground, **Viser à la lunette (16×)** aims the
first-person camera when the selected object is above the horizon. Turn,
walk or choose **16× ✕** to restore the usual field of view.
Terrain, clouds or trees can still block the view. Try these links by
appending the query and fragment to the player's URL. The software
renderer also accepts these links and offers **Lune** at ground level.

| Observation | URL suffix |
| --- | --- |
| Reflected moonlight | `?heure=5.25&jour=1&mer=calme&meteo=41200#sol=-50,-75` |
| Sirius over the southern ocean | `?heure=5.25&jour=16&mer=houle&meteo=41200&viser=sirius#sol=-50,-75` |
| Jupiter | `?heure=21&jour=30&meteo=1800&viser=jupiter#horizon` |
| Storm waves | `?heure=16&jour=1&mer=tempete&meteo=0#sol=-50,-75` |
| Evening crescent | `?heure=19&jour=19&meteo=0&viser=lune#horizon` |
| Near full Moon | `?heure=21&jour=30&meteo=1800&viser=lune#horizon` |
| Partial lunar eclipse | `?heure=4.9&jour=89&meteo=0&viser=lune#sol=-4,-89` |
| Total lunar eclipse | `?heure=5.9&jour=89&meteo=0&viser=lune#sol=-4,-89` |
| Total solar eclipse | `?heure=13.7&jour=251&meteo=0&viser=lune#sol=61,34` |

At a **Pleine mer** site, **État de la mer** changes the deep-water
spectrum. Pass `seaState` to `createDescent` or `view.travel` for the
same control. `auto` defaults to swell offshore and on shelves connected
to deep water. The home inlet and enclosed lakes retain their local waves.
Try `?jour=1&heure=15&mer=tempete#sol=-49.9742392603,-46.1946723854`
for breaking waves along an exposed beach.

| State | URL | Significant wave height | Peak period |
| --- | --- | ---: | ---: |
| `calm` | `mer=calme` | 0.11 m | 3.8 s |
| `swell` | `mer=houle` | 1.65 m | 7.6 s |
| `storm` | `mer=tempete` | 6.4 m | 8.9 s |

Significant height is four times the standard deviation of surface
elevation. Individual waves can be taller. Sixteen directional components
obey deep-water dispersion. Bound harmonics and interactions between
crossing trains steepen storm crests. The swimmer and displaced surface
sample the same field. The mesh redistributes its rings with distance
and the pixel footprint filters finer slopes in the Moon's reflection.

Each train bends along its own front. The CPU and GPU evaluate the same
bounded cubic phase change and its derivatives, including the motion of
the sampling point relative to the water. The shorter wind waves travel
in groups. Crest compression and its history share the moving frame of
the current. This reduces straight repetitions seen looking down on a
storm while keeping the normals and the buoyancy probes in agreement.

The global wind that transports the clouds also drives a rotating ocean
layer up to 30 m deep. The model includes Coriolis, friction and a wind
stress linearized at 14 m/s. Its finite volumes form a spherical quadtree.
The default budget of 12,288 leaves starts with 64 × 32 parent cells.
Five further subdivisions can reach 0.176° (about 19.5 km north to south)
where a passage needs them. These are bounds, not global pixel sizes.
The survey checks the centre, quarters and face midpoints of each cell.
It revisits low relief and the chart overlap with the ground height kernel
to resolve drowned tributaries that the orbital mesh would miss.

The generation module selects how many passages and steep gradients to
refine on each scale. A fine face shares one transport with the adjoining
coarse cell. Two probes across each wet face measure the sill. Dry faces
are closed. The pressure projection restricts residuals through the tree
to the same multigrid operator as the free-surface solver. The stopping
test runs on the individual leaf fluxes. The shore can still miss a
feature that falls between probes or exceeds the budget.

WASM builds precompute three unit responses once with the planet kernel.
The game passes its terrain generator to the bake. A source build with
no generation module uses the same ranked prefix choices. Orbital WebGL,
software rendering, and local contacts walk the same compact tree.
Interpolation shares corner velocities across changes of resolution,
including longitude wrap and the poles. The atlas is uploaded once.
At runtime the weather clock sets the three weights.
Integrating the wind between updates transports crests, spray and the
swimmer's wake without multiplying a gust by the age of the simulation.
The swimmer feels drag relative to the local flow. Orbital motion decays
with depth and the near camera follows the swimmer's eyes when diving.

This is an estimate of large-scale circulation in equilibrium with the
wind. In the local view the chart supplies the incident current. A game
that declares water on dry continental terrain gets the local wind stress
instead. A second pressure solve resolves the flow around islands and
banks from the bed.
On a shelf the survey covers 512 m at the landing site. In a game it
covers the water rectangle, including submerged static geometry and the
terrain available when the game opens. Gaps use the authored depth.
The generation solver chooses additional probes across steep cells and
sills when available. Moving bodies contribute through the contact solve.

The surface is evaluated in metres. Advected groups bend the directional
spectrum at several scales. The foam and capillary spectrum use the same
wind field and pixel footprint in both paths. The current chart sets no
display resolution. In shallow water, shoaling and a smooth depth limit
on wave height drive breaking, shear, longshore transport and undertow.
The same derivatives determine the surface normal and vertical velocity
at a contact. Games share displaced vertices across probes for one instant.
Waves on a bounded sheet also account for depth, available fetch and mesh
spacing. At matching sites, times and deep-water footprints, `surf.test.mjs`
compares the two spectra, including gradients, heave and velocities.

At `?jour=1&heure=15&mer=tempete&meteo=0#vol=-50,-45,0.74`, look
across the crests and follow the trails as you descend. WebGL reconstructs
three earlier values of compression along the mean surface drift, covering
about three seconds in a storm. The resulting whitewater is a visual
estimate. Wind stretches the trails, and short-lived spray follows a
ballistic arc from the crest at launch. Only the near storm view adds
a spray pass. Canvas uses a simpler slope-based trail.

The sea setting leaves the weather unchanged. Near an energetic crest,
WebGL adds a folded free surface to the carrier. Both the explorer and
playable water use the same local spectrum, shoaling and compression to
locate active fronts. The material chart follows the arc down the lip
and back into the cavity, carrying the same foam, wind facets, sunlight
and moonlight as the surrounding water.

Run `node scripts/bake-breaker.mjs` from `web` to regenerate the reference
wave. The two-phase volume-of-fluid solver advances an 80 × 52 × 6 box
for 0.60 s and checks the volume balance at every step. The game interpolates
13 snapshots of the interface and velocities from 0.36 to 0.60 s, scales
them by local depth and wave height, and bends them along the crest.
Slicing the displayed triangles gives separate intervals of liquid and
air to the eye, swimmer and floating bodies. See `overturning-sea.test.mjs`.

The wave library represents one family of plunging waves. The placement
and overlap of the fronts are approximate. There is no global volume
budget for these additions or live 3D pressure solve around each body.
The distant ocean and Canvas keep a single-valued surface. Neither the
local eddies nor the global model predict storm surge.

Games under the astronomical sky start at the explorer's weather epoch.
Their ground receives the same atmospheric column, phase partition and
surface water balance. Soil, rock and inclined surfaces store rain, ice and
snow separately. The walking rings carry material relief at up to 32
samples per metre. The foot pressure and compaction model keeps a bounded
history for each play session. Snowfall can cover earlier impressions.
The original terrain triangles remain authoritative for rigid bodies.

These are [model dates](../../../docs/explorer.md#the-moon-light-and-water).
The chosen instant stays fixed in the explorer. A game can continuously
sample the same model from its own simulation clock.

The engine accepts `solarHour` and `solarDay` in the options of
`createDescent` and `view.travel`. Omitting the hour on first creation
preserves the historical camera fixtures. Later transfers inherit the
planet-fixed light, including through polar day and night. The shader
uses optical air mass for the beam, diffuse twilight and a near-ground
approximation to forward scattering from three samples of terrain
visibility. This does not simulate multiple scattering. The water and
atmospheric clocks advance during zoom and preparation independently of
the fixed solar instant. Weather speed does not accelerate the waves.
Use `node web/examples/descent/check-solar.mjs` to check the clock
and `check-steering.mjs` to check interrupted grabs in Chromium.

`node web/examples/descent/check-daylight.mjs` resolves the lunar disc
on WebGL and checks the illuminated side at both quarters, total and
partial solar occultation and the red tint of the eclipsed full Moon.
The fragment helper `lunarGLSL` from `@this-rs/3d/lunar-shader` intersects
the view ray with a sphere to place the terminator. It takes the angular
radii in radians and the radiances before occultation. Pass the
geocentric Moon position in km as the ninth argument to `lunarDiscs`
to resolve umbra and penumbra per fragment. The eight-argument form
retains the uniform tint for compatibility.

The inlet keeps its original ground, including all four corners of the
former 4.6 km half-width. A continuous watershed now blends surrounding
peaks into the distant terrain. Crossed mineral and cover samples suppress
grid-aligned repetition while the normal footprint integrates subpixel
facets. Humid cloud fronts bend convective cells on independent axes.

The scroll direction for the wheel and two-finger scrolling defaults to
inverted on macOS. The arrow next to the timeline toggles it on any
platform. The preference is stored locally if storage is available.
Pinching, using the timeline and pressing keys retain their directions.

Hold the secondary mouse button (or Control-click) and drag to adjust the
landing column while zooming. This works from orbit through 73% of the
flight. Release to confirm, or use Escape before the next chart commits.
During the oblique approach the crosshair follows the projected landing
column. If it is outside the lens, only the coordinates remain visible. The current chart can preview a bounded offset while the
next one is prepared. Long zooms may pause at the coverage limit. On release
the final approach continues to the requested altitude. Capture loss,
a system gesture or a release outside the canvas retains the last aim.
Repeated right drags share a 320 ms quiet interval before building the
terrain. A zoom reaching the current chart boundary can request it sooner.
Pointer deltas
accumulate in metres, but the camera approaches their exact destination
once per displayed frame, even when the weather clock is stopped. The left button
still turns the view, and the ground controls keep their normal behaviour.

During the first 11% of a paused approach you can still drag the sphere.
The slider, wheel and pinch also confirm the centre. The globe eases north up
while the new site loads. The current view can render the first 11% of
the flight, then waits if necessary. Scrubbing updates the requested
position during preparation. **Orbite**, **Annuler** or Escape cancels
the transfer. Picking another destination supersedes the pending one.
Site changes and browser history keep the same page, canvas and renderer.
After 320 ms with the reticle stationary, one predicted site starts
preparing. Moving the globe cancels it. Confirming the same coordinates
adopts the pending build, including when it has already finished.

`await view.travel(origin,{signal})` prepares a replacement view. The
player swaps views at a frame boundary and disposes the previous one.
Both the source modules and the standalone build use workers for terrain,
tile bounds, bathymetry, normals and lighting. The standalone build also
prepares forests, rocks and procedural material maps in workers. With
three or more workers, a message port transfers the completed lower
rings directly to the material worker while the mesh worker finishes
the higher levels. Smaller worker pools keep the dependent jobs together.
Scene assembly and GPU uploads still run on the main thread and can
interrupt a frame.

Append a fragment to the served or standalone URL, for example `nadir.html#sillage`.
Coordinates use decimal degrees in latitude, longitude order. Latitude
ranges from −90 to 90 and longitude from −180 to 180, positive north
and east. The home site is `0,0`.

| Fragment | Starting view and controls |
| --- | --- |
| `#monde` or `#monde=0,90` | Pause in orbit over home or a specified site. |
| `#vol=20,-40` | Start a third-person flight to the selected coordinates. |
| `#vol=30,20` | Follow a snowy mountain from orbit to the summit. Pause at 51% and 55% to inspect the folds in the snow. |
| `#vol=39,-84,0.31` | Follow a bank of clouds over mixed forest. Scrub to 44% to inspect the openings and vertical shear. |
| `#vol=0,90,0.5` | Pause halfway to the wooded ridges, then scrub in either direction. |
| `#vol=4,122,0.59` or `#vol=-48,-140,0.59` | Inspect the canopy from about 1 km above the ground. Scrub between 55% and 71% to cross the forest and grove transitions. |
| `#vol=4,122,0.82` | Inspect moist broadleaf woods. **Forêts** also visits mixed woodland at `39,-84`, dry pine at `-63,-174` and cold spruce at `-48,-140`. |
| `#sol` | Start on the home trail in third person. WASD and ZQSD work without a click. |
| `#sol=43,5` | Start at the selected site in third person. This example starts in open water. |
| `#contact` | Face the hiker from about two metres away. Hold Shift and W or Z to run towards the left sleeve. |
| `#sable` | Inspect shallow waves and wet sand near the waterline in first person. |
| `#pins` | Compare scattered pines with the denser stand across a backlit valley at 57° S, 49.66° E. |
| `#contrejour` | Look across a valley at 53° S, 100.27° W at 17:12 local solar time. Use `?heure=18.684667&jour=80#contrejour` for the same view at noon. |
| `#plage` | View the hiker in third person with sunlight behind the grass on the sandy lakeshore. |
| `#meteo` | Hold at 14 km. Observe 30× weather, change its speed or select **Traverser** to enter the layer. |
| `#traversee-nuage` | Fly through clouds from 10.94 km down to the valley. Append `=lat,lon` for another site. |
| `#nuages` | Start at 277 km at quarter speed and descend vertically through the same column of air. Stop below the clouds. Drag the timeline to replay. |
| `#neige` | Land at 49° S, 20.5° W. Walk a few metres, press T to inspect the tracks and F to change the snowfall rate. |
| `#flore` | Inspect a wildflower patch near the trail. |
| `#feuilles` | Look into a backlit broadleaf crown. Check gaps as the light moves. |
| `#nervures` | Inspect the midrib, lateral veins and curved edges of the blades. |
| `#aiguilles` | Inspect the long paired pine needles at 63° S, 174° W. |
| `#epicea` | Compare short shoots and older growth at 48° S, 140° W. |
| `#ramure` | From the same spot as `#epicea`, follow the bark from the trunk along the curved branch. |
| `#racines` | Inspect a trunk at 4° N, 122° E in first person. Walk backwards to follow its crown into the distance. |
| `#oiseaux` | Look towards the ridge as a bird crosses the clearing. |
| `#nuages=0.301` | Pause at a fraction of the same flight. Compare `0.301` and `0.339` over the same summits, then `0.461`, `0.485` and `0.500` through the layer. |
| `#approche` | Replay the descent from above the inlet. Scrub back and forth to check the low islands. |
| `#horizon` | Look across the islands from a swimmer's eye height. |
| `?heure=12&jour=80&meteo=96480&loupe=grele#ilot` | Look west at a low island from the shore at −19.7789168°, 12.5719098°. This sets the walker's offset and angle in addition to the landing site. |
| `#foret` | Start on the slope about 147 m southwest of the trail, facing the lake. |
| `#versant` | Inspect ground lighting across the 192 m terrain seam in third person. |
| `#portrait` | Inspect the cap, face and shoulder seams at the lake. |
| `#pente` | See the feet from the side on a 40° slope. Turn, walk, run and stop to check both soles. |
| `#berge` | Wade beside a steep bank. Watch the reflection at the foot of the opposite hill. |
| `#ile` | Walk on the low island visible during the lake approach. |
| `#lac` | Start at the beach in third person and walk towards the lake. |
| `#survol` | Hover above the open lake at about 29 m and inspect the changing reflections. Drag to turn, zoom with the wheel or take over with W or Z to swim. |
| `#gouttes` | Follow the wet suit and the fingertips during an 8.9 s walk ashore. **Ralenti** halves playback speed. **R** replays, **Piloter** or WASD/ZQSD takes over. |
| `#sortie` | Start in deep water facing the beach in neoprene. Hold W or Z to swim ashore and watch the suit drain. |
| `#rive` | Wade towards the bank in hiking clothes. Hold W or Z to leave the water and watch the fabric dry. |
| `#nage` | See the swimmer in a wetsuit, waist deep, from a three-quarter angle. |
| `#impacts` | Follow the crawl from above with contact ripples isolated. Use I to compare with the full wake, O to return to the optical view. |
| `#sillage` | Join the crawl from an oblique angle with automatic swimming enabled. Press N to toggle propulsion and H to restore the overhead view. |
| `#traversee` | Play the full flight, run, swim, dive and ascent. Select **Piloter** to take control. |

Both `#vol` and `#sol` select neoprene when the bed lies more than 1 m
below water level at the spawn point. For a new site the renderer builds
a local frame with east, up and south axes and regenerates the terrain
rings, lighting, vegetation and collision data. Two overlapping projections
sample the same planetary height field across the poles and chart seams.
The same angular position determines the broad relief, branching
valleys and channels across site changes. The channels are carved into
the terrain and flood where they cross the water plane. They do not
simulate river discharge at altitude. Moisture, slope, elevation and
latitude control tree cover and grass. Two fixed geographic charts anchor
tree and rock positions, orientation and seeds. Nearby landings reproject
the same placements into their own local frames. Visibility and ground
contact heights can still differ with mesh resolution. The marked trail,
hiker and guided lake routes belong to the home site.

If a trunk or boulder occupies the target, the player can start at a
nearby clear point (`view.spawn`). The picker still permits steep slopes
and open water. The large terrain rings stay centred on the
landing site. At walking height, three additional rings follow the player
on land and in very shallow water. They span 12 m across, with vertex
spacing of 3.125, 6.25 and 12.5 cm. The spacing readout refers to the
inner ring while it is active. The underlying triangle spacing still
increases with distance from the original landing. The walker rejects steps
outside the local terrain chart. To explore another region, choose a new
landing from orbit. Continuous surface travel around the planet and
persistent local simulation across site changes are outside this demo.

## Regional climate and territories

`planetClimateAt({lat,lon,altitude})` from `@this-rs/3d/explorer` returns
an annual equilibrium. To compare latitudes use a common elevation.
Thermal amplitude, moisture supply and potential evaporation limit the
growing season. Local slope, water retention, exposure and stress refine
the population without changing the seed when the camera moves. Annual
rainfall is a model input. It does not total the showers in a replay.
The day slider changes illumination without regrowing the vegetation.

`?heure=11&jour=80#sterne` shows a bank above fishing shallows.
`?heure=3.9&jour=80#tangara` shows a sheltered fork in a humid stand.
Forage limits group size. A hunting ledge on open relief can instead
support a solitary hawk. These are habitat proxies. The model omits prey
dynamics, breeding cycles and migration.

### Environmental limits on growth

Pass a nonnegative 32-bit cohort number as `?generation=1#sol=-21,57`
or as the third argument of `worldFrame`. The same landing, terrain,
substrate and root candidates experience different spatially correlated
temperature and rainfall extremes. Local water supply, shelter, soil
stress and summer heat affect growth. The variation in an individual's
seed remains bounded within its existing species. Tree crowns and trunks
scale with root contact, and birds use food supply and the local growing
season. These are ecological sensitivities, with no inheritance simulation
or species migration. `planetGrowthAt` from `@this-rs/3d/explorer`
returns the dimensionless growth factors and extremes without rendering.

## Weather and precipitation

Use `?heure=12&jour=80&meteo=96320#sentier` for rain by the lake or
`?heure=12.8&jour=355&meteo=1500#sol=-49,-20.5` for natural snowfall.
`meteo` sets the initial weather time in seconds from 0 to 604800.
For a storm with hail use `?heure=12&jour=80&meteo=96480#sentier`.
All three use the same atmospheric field as the flight. The player
shows local precipitation in mm/h of liquid equivalent.

`createCloudColumns` integrates the same density textures as the shader.
`precipitationAt` traces separate fast (hail) and slow (snow and rain)
paths upwind at their respective emission times. Each column partitions
its available water before travel. Dense ice requires a deep mixed-phase
cloud, a strong diagnosed updraft and supercooled water. A fraction melts
on its way down. Snow aggregates grow by collection and riming during
their residence in cold air. There is no pairwise collision simulation.
Cloud storage, fall speeds, wind shear, partial evaporation and melting
are approximations. A shower may reach the ground after its parent cloud
has moved on. Nine columns approximate extinction across the first
3.2 km of a sightline, including reflected sky and distant tree crowns.
Beyond that range the last sample decays over 1.6 km. Rising rays stop at
cloud base. The water balance increases evaporation on the warm leg of a
shower over dry terrain. The extinction coefficients for rain, hail and snow
add in optical depth. The solar beam crosses the same nine columns.
The particle pass draws 12 overlapping distributions of 3,400 seeds in
one depth-tested draw. A far sample represents multiple drops or flakes.
Run `node check-fall-volume.mjs` to sweep an opaque wall through those
distributions. GPU links `#mesure-pluie`, `#mesure-grele` and `#mesure-neige` freeze
the source for 10 seconds while keeping the fall in motion.

Click the local rate to magnify three drops or snow aggregates, or
follow one hailstone from a single storm column. A second click restores
the full population. Add `&loupe=gouttes`, `&loupe=grele` or `&loupe=cristaux` before
the corresponding fragment to start there. The loupe uses the same
shader and physical diameters, with translation and shutter blur removed.
Try `?heure=12&jour=80&meteo=96320#averse` for rain on the lake.

The reusable `@this-rs/3d/hydrometeors` module takes SI diameters, °C,
seconds and mm/h of liquid equivalent. It estimates fall speed from an
Atlas-type fit for rain and a drag balance for porous snow and compact hail. The cloud
column supplies a prescribed source, with an assumed condensate density
of 1.4 g/m³ and a 300 s conversion time above the onset threshold.
Emitted water equals precipitation reaching the receiver plus evaporation
and sublimation along the path. This local calculation does not deplete
or recycle a global atmospheric reservoir.

The liquid and aggregate forms of each airborne sample share a mass.
Resolved drops oscillate at constant volume. Their entry and exit normals
determine refraction, Fresnel reflection and optical path length. An aggregate
combines up to twelve branching plates with different orientations.
The reusable `@this-rs/3d/hail` module follows a porous graupel embryo
in a steady plume. Supply elevations in m, peak updraft in m/s and
supercooled liquid water content in g/m³ to `hailJourney(column, true)`.
The optional history records seconds, masses in kg and diameters in m.
Differential settling sweeps out liquid even during ascent. A ventilated
heat budget partitions the catch between dry rime, wet growth and runoff.
The model uses a prescribed lapse rate, crosswind and droplet size. It
does not resolve the birth of the embryo, a changing storm or individual
collisions. Only a stone that reaches 5 mm of ice in cloud qualifies.
Bulk riming sets the maximum diverted flux. Travel below cloud base uses
the computed trajectory, with shed water assigned to the fast rain flux.
On impact the attached film joins surface water while the core adds ice.

For a resolved impact, pass the ground state to
`hailImpact(ground, "rock", normalSpeed, wetness)` from
`@this-rs/3d/material-impact`. Speed is relative to the surface in m/s.
Wetness ranges from 0 to 1. The normal energy in joules is partitioned
between the returning core, up to six chips, fracture work and dissipation.
Ice mass stays in the core and chips. The liquid film separates. Porosity
sets effective stiffness and splitting strength. A pressure limit allows
the receiving material to yield before a crack can propagate. Moduli,
yield stresses, fracture work and restitution are representative model
parameters. This reduced model omits tangential fracture and secondary
collisions. Penetration is capped at two diameters.

The visual contact uses the terrain normal, height, ground masks, regional
climate and retained snow and ice at the strike. It selects a dominant
medium from continuously blended materials. Small boulder meshes have
no separate collision test. The first bounce is followed for up to 1.5 s.
The dent shades a transient patch and does not change the terrain mesh.
Deep pools and the lake keep their existing liquid impact response.

The hail lens replays that trajectory in about 18 seconds at fixed
magnification. Pause it or drag the time slider to inspect a stage.
A linked observation samples the initial weather epoch. Later changes
in weather do not replace the selected grain. Surface lobes and trapped
air are procedural approximations driven by accretion, porosity and film
coverage. Ray tracing resolves the outer surface in the lens, with a
spherical estimate of internal optical length. Tumbling is slowed for
inspection. Ordinary airborne particles use a lower-cost silhouette.
A single framebuffer copy supplies the visible background for both the
airborne and impact passes. Off-screen rays and the split waterline
use an approximate environment. Distant particles use a shutter footprint.

The near field samples the last 19 cm of the fall relative to terrain and
waves. The ground-normal speed sets a kinetic energy budget. Surface
tension, snow and wetness limit ejection. The short-lived water sheet and
free beads are analytic approximations. The lake solver receives grouped
normal impulses at 128 Hz, with the same impact clock and world grid.
Its mean level remains prescribed. Strong impacts from rain and hail
can raise crowns in water. Rigid pellets can bounce on exposed ground,
with a reduced restitution on wet ground and none on snow.

At the landing site `advanceSurface` tracks liquid, ice and snow separately
on soil, stone and a draining slope. For each interval, initial storage
plus incoming rain, hail and snow equals final storage plus infiltration,
evaporation and runoff. Net radiation, sensible heat and latent heat
govern freezing and melting. The material shader interpolates local
stocks by slope and substrate. A new landing or a long seek reconstructs
four minutes of local weather. Only new retained snow can bury footprints.

Near the landing, a 64 m square, 1 m resolution basin follows the actual
terrain. Its water film and ice replace the representative stocks, fading
to those stocks across the boundary. Surface depth and two components of
velocity drive shading and the ground contact response. One texture holds
two consecutive ticks. Snow cover still uses the walking and deposit models.
Grid heights stay fixed, so deep pools cannot submerge geometry.

`createCatchment` in `@this-rs/3d/catchment` routes water down hydraulic
head gradients on a four-neighbour grid. Fluxes are simultaneous and
limited by available mass, gravity and drag. Water equivalent is stored
in metres, budgets in cubic metres. The ledger separates infiltration,
evaporation, edge export, lake inflow and retained phases. For a finite
receiving area `lakeArea`, stage rises by cumulative inflow divided by
area. This represents one-way discharge to a fixed footprint. The
open lake uses a fixed stage, while the this-game bench uses a finite
receiving basin. Neither case solves a moving shoreline or backflow.
Run `node check-precipitation.mjs` here to verify all three precipitation
types, the loupe and the weather freeze control in Chromium.

## Ground contacts and snowfall

The snow views open at the landing point. On a first visit only the
two planted soles can press on the snow until the walker moves. Returning
to a site preserves its own history. **Mes pas** (T) looks back over
the route without adding any steps.
**Neige** (F) cycles through accelerated deposition (×300), normal
snowfall (6 cm/h) and the local weather. Flakes fall at the usual speed in
both modes. The counter shows accumulated fresh snow in centimetres.

The 60 Hz simulation samples the articulated heels and forefeet. The
load curve uses the 73 kg body, retained water, buoyant support, stance
phase and the active contact area. Local material and pressure determine
a saturating depth. Snow, sand and loam deform, while exposed rock stays
rigid. This is an empirical vertical loading model. It estimates the
snowline on level ground and omits lateral soil flow and melt.

A planted foot follows the surface as the snow compacts. The swing
foot anticipates the next landing instead of rotating over the lip of
the previous hole. The joints settle over several ticks at a stop.

While the site is loaded, spatial tiles retain contacts beyond the
2,048 most recent ones. A moving 12 m R8 chart carries half-millimetre
depth steps and a raised rim. The terrain mesh and foot placement
sample this deformation. A second chart shades more distant prints
out to about 16 m. Leaving this window does not erase the tracks. Navigation tests
the underlying grade so that a boot can cross its own tracks. For scripted
renders, pass `footContact: true` to imprint a standing pose. Walking
already enables contacts. Pass `snowfall` in m/s and `snowTime` in seconds.
Hailstones use the penetration returned by `hailImpact`. Each occupied
column stores the remaining depression or its burial level. Only new impact
ticks compact the bed. Ice and hard rock retain no holes. Positions use the
same lattice as boot pressure. At 11.7 mm per texel, a small dent is filtered
over a wider, shallower area. Loose ejecta and chips are transient.

Dry intervals retain snow impressions. The local water balance converts
retained snow mass to thickness using air temperature. A long absence
resamples the local column with up to 96 intervals. Once filled, marks
are retired. The model omits pack stratigraphy and later re-exposure.
During flight, returning to the same latitude, longitude and generation
restores the compact journal. The player also saves it on hide and
disposal when browser storage is available. The bare `createDescent`
API defaults to session memory. Pass `trackStorage` implementing
`getItem` and `setItem` to opt in across reloads. Quota errors retain
the in-session journal. Benchmarks use clean sessions.

### Storm observations

* `?heure=12.8&jour=355&meteo=463950#traces` opens in a mixed shower.
  Watch the impacts ahead before walking. The local cell stops producing hail
  before the snowfall ends. Compare with `#mesure-tassement` on a GPU.
* `?heure=12&jour=80&meteo=96360#rigoles` shows drainage down the path.
  A 12.5 cm subgrid distributes the existing metre-scale water budget
  across preferred downhill paths within the 16 × 48 m trail strip.
  The bed is fixed. The detail model does not transport sediment.
  `#anneaux` looks toward the bank. Short capillary packets perturb both
  refraction and reflection. Distant crests contribute unresolved roughness.
* `?heure=12&jour=80&meteo=96480#foudre` shows a discharge.
  `?heure=7&jour=80&meteo=566643#tornade` looks at a rotating updraft.
  `?heure=17&jour=80&meteo=246960#vol=-12,-78,0.32` looks into the eye.
  These views may flash. Storms are local diagnostics of atmospheric
  conditions. The cloud envelope, wind response and lightning are
  approximations. The model does not resolve global storm transport,
  wind damage or debris trajectories.

## Outdoor lighting in the engine

The public Three.js entry now supplies the default terrain material.
Passing an existing material keeps it unchanged. To share the same static
light field between multiple terrain patches, supply the height function
in world coordinates (X and Z in metres, Y up).

```js
import {createDaylight, terrainMesh} from '@this-rs/3d/three';

const field = createDaylight({
  height: (x, z) => heightAt(x, z),
  sun: {x: 0.748, y: 0.36, z: -0.567},
  size: 512, step: 12, roughness: 0.86,
});
const terrain = terrainMesh(grid, field.material);
scene.add(terrain);
// After removing every consumer, dispose the patch geometries and call field.dispose().
```

With no height callback, the terrain receives the unobstructed sky and
sun. With one, a sun-aligned raster stores direct light, sky visibility
and a first bounce from eight sampled directions. Rebuild when changing
the terrain or sun. The light field fades to open sky at the edge.
The exported `daylightGLSL` fragment functions and `field.uniforms`
let custom Three.js materials reuse GGX lighting, sky, Fresnel and
absorption without a full-screen pass. Both input albedo and output
radiance of `daySurface` are linear. Call `dayDisplay` once for the
final sRGB image. The separate `createFoliageLight` helper integrates
optical depth through a static canopy in light space.
The sky, distant terrain, mirrored slopes and treeline all use a common
forward scattering lobe (a peak-normalised Henyey–Greenstein function,
g = 0.82). Its amplitude is artistic. Extinction depends on path length.

The terrain, projected trees and detailed branches share the same two
air columns. At low sun angles they sample the same three points on the
terrain light field to estimate direct light scattered along the sightline.
The local contribution levels off over 1.65 km and thins with altitude. Needle density changes crown
radiance before adding light from the foreground air. Reflected light
already includes both legs of that path. The lake only applies foreground
scattering to the remaining share of the surface.
Run `node web/examples/descent/check-tree-air.mjs` from the repository root
to measure two opaque crown densities at 120 m, 600 m and 4 km with a
blocked or open light path. The test reads display and linear mirror pixels.

## Walking and swimming

**Traversée** or the fragment `#traversee` follows a second, 22-second
route. It descends to the trail, walks, runs, wades, looks down over the
crawl, dives and rises. **Piloter** releases the controls at the current
position. The route uses the interactive walker and solver at 60 Hz
independently of the capture cadence. At low frame rates, advancement
is limited to 200 ms per callback at normal playback speed.

Press a WASD or ZQSD movement key from orbit or mid-flight to land at
the selected location and move immediately. A short press survives
terrain loading. You can also start at `#sol`, choose **Sol** or let
the flight land. Walk with ZQSD or WASD relative
to the camera. Hold Shift to run. Drag to look, or double-click to lock
the pointer and press Escape to release it. On a touch screen, steer
with the left thumb and look around with the other. The outside edge
of the stick ramps up to running speed. Home resets the view. **Départ**
returns to the site's spawn point. Flying up and back within a site keeps
the last ground position.

At the home site **Vues** cycles through four walkable views.
Use it to inspect the backlit copse, clearing, cliff and trail at eye level.
From other sites **Vues** returns to the home globe. Press **V** or the
person button for a following camera. **Lac** starts at the home beach
in the last selected outfit. **Nage** or the URL fragment `#nage` starts
waist deep, in a three-quarter view. Move forward to swim, or use
**Au large** for a deep-water start. **Tenue** switches between the
neoprene suit and hiking clothes without moving the swimmer.
In third person, **B** or a double tap on the canvas toggles a close
view of the arms and torso. In deep water hold
**C** to descend. Release it to drift back up or hold **Space** to rise faster.
On touch screens hold **Plonger** or **Remonter**. The first-person and
following cameras can both cross the surface. The depth reading is for
the camera. Reverse or turn around to return to the beach.

`#sillage` runs the crossing simulation to 13.68 s before the first
visible frame. The handover keeps the swimmer's momentum, stroke phase
and wake. The rate selector now changes the simulation time in the
lake as well as during playback. Use ¼× for a slow stroke while orbiting
at normal camera speed. Automatic swimming holds a world-space heading while you
orbit the camera or change depth. Steering with the stick or movement
keys cancels it, as does leaving swimming depth. Use **Nage auto** or
**Arrêter la nage** (N) to resume or stop. **Vue du dessus** (H)
returns to third person above the current heading. **Ondes** (O) colours
the solver's local surface displacement from −5 cm (blue) to +5 cm
(orange), excluding wind. The display is sampled from the same signed
RGBA16F texture used for refraction. Its height channel stores metres.
Tap the scale or press **I** to isolate the short waves from limb
pressure and returning spray at ±5 mm. This is the combined fine field,
including interference between contacts. The square-root display scale
does not change the simulation. **O** restores the optical view.

### Characters and contacts

The hiker uses procedural geometry. The player's swim outfit uses a single
continuous weighted body, with curved goggles and rest-space suit panels.
The shader blends rigid transformations with dual quaternions to keep the
shoulder volume on an overhead stroke. Both outfits share 17 animated
joints and contact probes. Pelvis, lumbar spine, thorax and shoulders
can bend and twist in sequence. The swimmer additionally has three
weighted links per digit, a moving jaw and a breathing pose. These are
procedural controls, without motion capture. Recovery follows the
rotating shoulder girdle, wrist and elbow relative to the waterline.
The flutter kick propagates from hip to knee to ankle. During a breath
the opposite arm holds its reach while the torso and neck rotate.
A filtered local surface sample at the mouth corrects the neck angle.
A passing wave alone cannot start the ascending dive pose. The feet
below the suit cuffs have their own surface area and skin film. Each has a compact
mesh under 10,000 triangles and a finer mesh under 20,000, in one draw.

The embedded swim mesh derives from [MakeHuman data](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data)
released under CC0 (Data Collection AB, Joel Palmius, Jonas Hauquier,
Manuel Bastioni and contributors). Only the base body, two macro targets
and default skin weights are used. To reproduce the asset, run the following
from an empty scratch directory with the two absolute paths set. The optional
converter was tested with NumPy 2.3.5, SciPy 1.17.0 and meshoptimizer 1.1.1
from the web dependencies. No Python dependencies are needed at runtime.

```sh
python3 "$DESCENT/prepare/fit-swimmer.py" "$MAKEHUMAN/makehuman/data"
node "$DESCENT/prepare/pack-swimmer.mjs"
cmp swimmer-mesh.js "$DESCENT/swimmer-mesh.js"
```

The controller samples the terrain below a nominal 1.70 m eye. The
sub-metre terrain rings displace their vertices with the engine's
`presentation/ground-relief.js`. Each band enters only at resolutions
that support it. The generator classifies the original grade before
displacing it, then derives normals and parent endpoints from the new bed.
It keeps the undisturbed heights for the next finer ring.

The moving 12 m patch adds a finer height residual. Its central triangles
have a 3.125 cm pitch. Fractured ledges, hummocks around roots, clods,
wind ripples and sheltered snow banks share one material budget set
by grade, elevation, trail, climate and distance above water. The
residual fades over the last two metres and retracts during takeoff.
Steps and hail sample the same triangle diagonal and rounded vertex
heights underfoot, including before the patch is built. Beyond the
central lattice the solver reconstructs the full-resolution surface,
while the renderer subsamples it. Plant roots and drainage use the
continuous field. Loose gravel and clods are closed meshes batched
with stone. Individual crumbs and blades have no collision bodies.
A swept disk
tests trunks and large rocks in nearby
cells. Short steps probe steep slopes. The interactive player uses
`createWalker(height, obstacles, {swim:true, inertia:true, contact:view.contact})`.
The default walker remains on dry land.

The orange hiker has no exclusion disk. The controller sweeps capsules
derived from the player's 14 animated landmarks against the hiker's limbs,
torso, boots, backpack and binoculars. It accounts for elevation changes
and checks the solved pose again for contacts from limb motion alone.
The normal impulse uses relative velocity at the contact, including
the player's limb swing. The walker can slide along the contact or back
away. Both rigs respond locally with damped joint motion and the hiker's
feet stay planted. The capsules approximate the visible surface. This
model omits triangle-level clothing collisions and whole-body falls.

Stance load drives both the imprint and joint flexion. Ankle support
continues in the shallows while the foot is bearing weight. On a slope
the transition checks the heel and forefoot against the bed. The rig
filters local water reactions at the wrist, elbow, fingers and ankle.
These are bounded joint responses to simulated loads.

### Buoyancy and wet clothing

Immersion slows the stride, then transfers support from the ground to
the water over depths of
0.94–1.49 m. The swimmer solver integrates heave, pitch and roll at the
engine's fixed 60 Hz. Six spherical caps initialize hydrostatic equilibrium
and provide a fallback for callers without an articulated pose. In play,
19 volume elements (82.5 L total) follow 14 landmarks on the actual rig.
Each samples the wake, submerged fraction and velocity relative to the water.
They supply buoyancy, drag, pitch and roll moments on the next fixed step.
The horizontal controller integrates the arm stroke contribution, quadratic
drag, added mass, steering input and traction under the remaining foot load.
Down and up commands still apply thrust. Joint motion is procedural.

The material model stores a mobile film and absorbed water separately
at 23 patches, including nine between the main landmarks.
Skin, neoprene, boots, shell fabric and trousers have distinct capacities
and rates. Each patch divides a single drainage budget between downhill
connections according to their current slopes and effective widths.
Lateral limb motion relative to the hips also promotes shedding. Only
water above the surface adds carried mass. On limb sections, the release
point follows the low side of the posed segment. Droplets inherit local
velocities and can strike the lake again. Visible particles represent
packets of water. The shader advances fine beads from the integrated
local flow. Their shape and placement are visual approximations.

When the articulated hands are available, the lowest exposed pads
compete for the outflow. A hanging-drop estimate uses water surface
tension and a 3.2 mm wetted neck, giving about 0.15 g before motion
and breakup. The larger garment patches use coarser packets around
0.8 g. A submerged outlet drains directly. Airborne packets follow
gravity from the moving release point. Each return delivers its mass
times its closing speed along the local moving surface normal. There is
no independent timer for rings, and no new impact on dry ground.

The **% humide** reading during wading and drying combines film coverage
and retained moisture, weighted by patch area. It is a visual index.
The solver tracks carried water separately in kilograms. Movement speeds
drainage and drying. Once dripping subsides, the approximate half-lives
of retained moisture at rest are 45 seconds for neoprene, two minutes
for the shell and three minutes for the trousers. These rates are
illustrative and have not been calibrated against measured garments.
Switching outfits clears the film history and airborne drops.

The controller caps each movement interval at 100 ms so a stalled browser cannot
teleport the visitor. Below 10 fps this also slows walking. At rest
on land the cloth can catch up across longer redraw intervals.

## Observer-dependent geometry

The **Perception** selector changes the screen-space detail budget
without moving the camera or affecting collision geometry. Human is the
default. Eagle extends the range of fine detail along the line of sight.
Plane keeps a wider cone ahead. Cat favours nearby structure. These
are tuning presets for the renderer. They do not model animal retinas.

```js
import {createObserverLod} from '@this-rs/3d/three';

// Take a new snapshot when the pose, projection or focus changes.
const observer = createObserverLod(view.camera, {
  profile: 'eagle', focusX: 0, focusY: 0,
});
view.updateInstanceLod(width, height, observer);
```

For custom batches, `observer.detail(x,y,z,radius)` gives a continuous
multiplier on the transition distance for a bounding sphere in world
units. A large object crossing the cone retains detail. The focus is in
normalised device coordinates, with positive Y up. Nadir uses the centre
of the screen. No gaze sensor is required. Spruce branches and curved
grass blades receive local weights. The connected terrain cap uses
the profile's overall range above walking height to avoid cracks. The
projection frustum, solidity of obstacles and shadow budget stay separate.

## What changes with distance

The geometry helper in `web/presentation/planet-rings.js` covers one landing
site on the visible spherical cap with 24 concentric dyadic grids. The
stereographic chart uses a local tangent origin, including a direct formula
for elevation above the tangent plane. This avoids subtracting two
planet-sized numbers in float32 near the ground.

At a fixed viewport the focal length stays constant. The centre mesh
normally targets cells 6 to 12 pixels wide in orbit. The regional view
retains two more levels around 256 m per pixel to resolve snow belts.
During approach, up to four extra rings bring the target down to 0.75 pixels so low headlands take
shape while still distant. The mesh holds at half-metre spacing until
the walking grid needs finer detail. Both the direct view and the
reflection use this rule. At 720p the flight uses 23 levels with spacing
from 131,072 m to 0.03125 m. Source accuracy and triangle error can vary
within a level. The approach differs from the cluster
renderer in `web/src/virtual-geometry.js`, which uses projected geometric
error and a separate visibility pipeline.

Five mountain belts add shared edge midpoints on ridges with the
largest projected error, up to 4,700 splits per belt. This happens
once at load. The height probe follows the children of each refined
triangle. A filtered field of normals and curvature samples the source
height independently at 9 m intervals around the site.

The four belts from 48 to 768 m reserve up to 1,400 extra knots each
for the shoreline. The absolute error target is 2.5 cm at the contour
and increases away from it. The budget limits subdivision, so the target
is not a bound on the final error. Both rings and the replacement centre
share each added seam knot. Planting, foot contacts, bathymetry and the
mirror use the same fixed mesh. The 12 m walking patch interpolates its
normals and adds only the slope of the centimetre detail. A submerged
walker keeps the patch while nearby terrain still reaches the surface.

The walking pose samples the heel, ball and transverse tilt of each foot.
On an incline the stride shortens and the pelvis lowers within leg reach.
During swing the toe and heel clear the terrain independently.

The finest ring and its centre morph from the parent's triangle planes,
including the interpolated elevation and normals. Every second boundary
vertex is collapsed in the index buffer to eliminate T-junctions. A block
can be rejected only when both morph endpoints fit within a box outside
the viewing frustum, or the whole reflected block is submerged. The
fragment shader reprojects distant texture samples through the pixel
centre to reduce changes in the interpolated coordinates at handoff.
An orbital shader and the near material overlap on the same surface.
No shot switch, photographic backdrop, video or network asset is used.

Between 1.3 and 5.4 km of clearance the resolved solar reflection gives
way to one distribution of wind-driven slopes shared across the orbital
handoff. Its mean square slope grows with effective wind speed. The two
advected fields use spherical metres and independent orientations.
`check-orbital-water.mjs` measures displaced autocorrelation in the
specular patch at four scales, checks retained contrast and replays
the same position after advancing the wind and zooming.

Both shaders use the same snowline, aspect, ledge and polar coverage rules
in planetary coordinates. For a pixel spanning a range of elevations,
`biome.js` integrates the snow transition over the estimated height range
using screen derivatives. As a pixel grows beyond a few dozen metres,
the estimate also accounts for unresolved gullies. The shelter term
samples the filtered valley and fracture fields of the exposed rock.
This approximates the fraction of snow in the pixel. It cannot recover a summit missing from the coarse terrain mesh.
Projected error selects the terrain rings. A Hilbert curve could order
tile requests for spatial locality but would not determine material coverage.

The near snow material combines wind deposits, crust and exposed rock.
The CPU subtracts entire periods from two oblique charts in double
precision before passing the local basis to the shader. Camera motion
never changes those offsets. Four weighted samples of a generated
crystal field share coordinates for the normal, packing and roughness.
The grain fades into larger wind drifts as it becomes unresolved.
The snow layer contains no scanned tracks. Run `node check-powder.mjs`
to check the grain and `node check-tracks.mjs` to check physical contacts.
Directional highlights use the normal-incidence reflectance of ice
(index 1.31). Unresolved crystals fade into the diffuse response.
The lighting model approximates scattering within the surface and
light returned by the rim of a compressed print. It is not a volumetric
snow solver. Exposed boulders collect a cap on upward-facing facets.

At boot the renderer builds a tileable gravel relief, local erosion mask,
grass litter and branch textures. Three rotated scales of grit and larger
stones aligned with the contours of the beach break up repeated marks.
Cliffs blend three projections of a fractured rock material according to
the world normal and resolve smaller oblique fractures below the snow.
On the upper faces, each corner of a triangular grid references a different
offset into the same scan. Neighbours share the two offsets along an edge.
Filtering uses the derivatives of the continuous rock coordinates before
applying these offsets. A planet-fixed wind field bends the scree, scrub
and exposed snow at intermediate scales without changing collision heights.
Local moisture, slope, exposure and shore height select patches of ferns,
wildflowers, reeds and oat grasses. The plants share one instanced draw.
The second draw articulates gulls and raptors on banked flight paths.
Their paths sample the terrain and cycle between flapping and gliding.
They do not model feeding, collisions or population dynamics.

The **Forêts** menu uses the normal transfer path. It preserves the
approach fraction from 54% onwards, starts at 82% from higher up, and
stays on foot when already landed. These coordinates are bookmarks.
All sites use the same placement rules, with the original authored
clearing retained at the home lake.

`ecology.js` samples two oblique planetary projections. Regional rain
and shelter warp the finer drainage and clearing masks. The terrain
shaders read the existing BA channels of the wind map. Planting workers
sample the same bytes with wrapped bilinear interpolation. Altitude,
latitude, slope, aspect and moisture change the odds of each family,
the vigour of the trees and the mix of plants beneath them. This is a
procedural habitat model. It does not simulate forest succession.
Full-cell candidate jitter and a deterministic neighbour test avoid
regular empty strips between rows. Which of the eighteen trees stands
somewhere follows from its height, then from a hash of its traits. The same
tree can be met twice, turned and scaled.

The air path uses two density profiles integrated along the line of
sight, with separate legs for a ray reflected at the lake. Ground
shadows suppress the direct beam more than the diffuse sky. Slope
exposure and snow cover modulate the indirect light without an
additional render target.

The stem of a tree goes on under the ground, deep enough for a slope.
At `#vol=4,122,0.79`, scrub towards 0.87 to check the change of detail.
At `#vol=39,-84,0.31`, look for breaks in the cloud deck, then descend
to 0.54 to check headlands. Coastal crossings use the available mountain
subdivision budget beyond the local terrain. The shore can still have
facets at low magnification.

Near the camera, bent blades and seed heads overlap with
alpha-to-coverage clumps. Wider clumps share the second grass draw and
fade out between 55 and 88 m. A bounded window of seeded vegetation
cells follows the observer beyond the original planting. Returning to a
cell reproduces the same root positions. The forest shadow
map also affects their roots. The trees of the grove by the lake are the same
grown ones as those of the forest.
Compact visible instance lists limit the number of submitted blades and
trees. The thickets are a separate batch of leaf clusters on small limbs.
Boulders sample the rock scan in three projections.

The detailed stand and its ground shadows share a visibility curve in
metres. Beyond the 393 m resident window the worker follows the same
seeded placement out to 900 m for aerial coverage alone. These samples
add no collision shapes. The canopy and its sun-facing fraction occupy
the spare BA channels beside the two shadow maps. Each texel spans 1.8 m.
The shader subtracts the mean illumination of the surrounding stand before
applying crown contrast to the terrain. This keeps the average brightness
of a hillside continuous as the aerial chart fades out. The nearest grove
fades by sample coverage between 80 and 260 m of clearance. Rocks and
branches retain their size during the handoff.

On the islands and opposite bank, groups of conifers follow the actual terrain
triangles, filtered by slope and height. These distant crowns are
camera-facing silhouettes. Each cell's visibility bound includes its
reflection. Both passes can share an instance buffer and preserve the
same draw order. Approaching a stand hands its pictures over to the records of
the near forest. The transition ends at up to 120 m,
depending on the density and instance budget. The walker queries nearby
trunks independently of which trees the camera can see.

At grazing angles over the lake, a depth and stencil pass marks visible
deep-water samples before evaluating the optical shader once per covered
pixel. This avoids repeated tracing on narrow projected triangles.
Steep downward views use direct shading. The bank retains per-fragment
water depth and wetting in both cases. The fine ground underfoot also
uses the stencil and only submits tiles intersecting the camera frustum.

Terrain blocks use specialised shaders when the entire morph fits
within a single material region. Per-pass index buffers batch the
visible blocks by material, preserving a stable order within each
batch. On visibility, level or material changes, an immutable block keeps
its slot if its destination offset is unchanged. Uploads cover only
changed ranges. A block that disappears relinquishes its slot. Trunks and stones compact their index buffers
only when the set of visible ranges changes. The lake and meadow keep
moving at rest near ground level. The wind button lets a stationary
observer on land pause this animation. In water the player always
updates the swimmer and local wake. A fixed camera can reuse the
opaque mirror depth and visible batches. When only atmospheric time
changes, the reflected sky is drawn against this retained depth. Changing the view, projection, culling mode or
restoring the WebGL context invalidates reuse.

## A frame on a large screen

A frame has two million pixels at most, those of 1920 × 1080, whatever the
screen. A screen wider than 16:9 gets as many: 2715 × 764 of 5120 × 1440,
where the same limit on each side left 540 lines. When the GPU timer shows
time to spare, up to three quarters of the lines of the screen are drawn,
and when it shows none, down to 72 % of the usual frame (`render-scale.js`).

The canvas has the pixels of the screen, up to 5120 × 2880, and
`rebuild.js` fills it. Each frame is drawn a part of a pixel beside the
last. A pixel of the screen keeps the weighted mean of the samples that fell
near it, and finds it again after a turn or a step from the depth of the
frame. Where the mean does not explain what is drawn now, something has
moved: it starts again there from the current frame. When the view stands
still, 24 more frames are drawn, and then none.

| 1018 × 573 drawn, 1920 × 1080 shown, against eight full frames | wood's edge | meadow |
|---|---|---|
| one frame, enlarged | 27.4 dB | 28.4 dB |
| the best filter for one frame, solved by least squares on pairs of this scene | + 0.04 dB | + 0.01 dB |
| four frames, gathered | 29.8 dB | 32.5 dB |
| sixteen | 30.9 dB | 33.3 dB |
| one frame of 1920 × 1080 | 29.2 dB | 33.2 dB |

In the wind sixteen frames give about 28.9 and 28.3 dB, and one of them
enlarged 25.5 and 25.9 dB, by a copy of the shader outside the browser.
Leaves that move are the part that a full frame shows better. The meadow asks for the pixels of the screen,
and not of the frame, before it leaves out what is too thin (`pixel.js`):
otherwise most of its far grass is missing, and nothing gathers it.

The field of view ends at 105° across, which is 40° of height at 32:9. With
the usual 54° it would be 122°, and what is near the sides twice as wide as it is.

`check-rebuild.mjs` compares both, standing, in the wind, while the head
turns, after a jump to another view and in a new context. The cost on a GPU
has not been measured.

## Lake optics

A half-resolution planar reflection pass draws the terrain, opposite
treeline, visible player and sky at low altitude. The pass is skipped when no visible
block can sample the lake. Reflected directions follow the camera
projection, including yaw and pitch. The ripple maps have a neutral
slope of 128/255. At grazing angles a one-texel shift towards the
visible bank keeps the bilinear footprint clear of the clipped shore.
The public `daylightGLSL` helper `dayWaterFootprint` projects a perspective
ray and its two one-pixel increments onto a horizontal surface. Pass the
eye height above the plane in metres and the same unnormalised ray scale
for all three vectors. Rotate the resulting matrix with the sample point
when using a rotated wave field. `dayWaterSample` uses that matrix for
explicit mip selection. `dayWaterWaves` integrates elongated footprints
in two halves, retaining detail across the shorter axis at grazing angles.
Mirror alpha up to one carries coverage. In the HDR target, terrain
stores one plus eight divided by range in metres. The water shader
uses the reciprocal range to project a perturbed reflection from its
water hit. The sky has infinite range. An 8-bit target clamps alpha
to one and keeps the direction-only projection. The air between the
eye and water is already included in the reflected path.

The default flight and the cloud replay share a fixed heading and
downward sightline during the weather crossing. The approach starts
later on high terrain, up to 61% of the flight so that a landing inside
cloud still has time to level out. Manual camera input remains available.
The cloud replay limits the amount of time skipped during a slow frame.

A conservative scissor rectangle bounds the projection of the outer
sphere. The renderer clears the entire target to transparent air before
each clipped draw. A view wholly below the base with every ray pointing
inward needs no projected cloud draw. The viewport and angular sample
spacing stay unchanged.

The cloud pass clips each ray against two concentric spheres at 3.15 and
10.8 km. Displaced 3D fields set the local base, top and density. Optical
depth accumulates over up to 36 intervals per integral with a sunward
density probe, including for horizontal rays. Steep rays hit the same
fixed altitudes at every angle (212.5 m spacing). Integrating linearly
between successive density samples clips the foreground continuously as the lens passes
through a cloud. Near the eye, the width of the pixel across the ray
and the depth of the integration interval along it are independent.
A finer advected slope field resolves illumination of nearby edges
without changing the water column or adding another render pass.
The polar test in `check-clouds.mjs` measures annular
opacity bands during the vertical descent and at 60–84° off axis, at
twelve heights from 6.6 to 5.5 km. Distant, unobstructed
columns gradually give the weight of alternate nodes to their neighbours
as the pixel footprint grows from 450 m to 1.6 km.

Near the horizon the ray may never reach the bottom of the layer.
A second integration scheme uses short steps from the lens that grow
with distance. Inside clouds, rays in the transition between the two
schemes blend their radiance and transmission, keeping sample positions
independent. Only rays in this overlap need both integrals.
The weather fields stay anchored in planetary coordinates. The projected
footprint accounts for the viewing angle
and the actual render target height. Unresolved cells and their
variations in density and altitude fade into the larger front. In flight, sky and terrain share a
half-width, half-height radiance and transmission buffer. Peaks inside
the layer trace only as far as the terrain hit. Near the lake, visible
sky and reflected rays integrate directly. The procedural wind moves the front along the sphere. Its initial
local velocity above the lake is approximately 16 m/s east and 7 m/s
along the local z axis. Moist air moves through the front, varying the
local cloud base and depth. Smaller eddies shear with altitude.
Lighting, moisture and scattering are approximations. The model
does not solve atmospheric thermodynamics or use a weather feed.

**Météo** controls a separate clock (frozen, 1×, 10×, 30× or 120×).
Flight speed, pausing the camera and switching landing sites leave
the clock running. The low-level `view.draw` takes `weatherTime` in
seconds, defaulting to zero for reproducible captures. At a given time
the same position samples the same air mass from any chart. The
player computes the wind transform once per tick and shares it between
the flight, reflection and underwater shaders. The shell intersections
and ray lengths remain in world space.

Two nested bathymetry charts (384 m and 10.24 km wide) bake the same
triangles that support
the walker. A refracted offset corrects the depth near the shore. Both
sunlight reaching the bed and light returning to the eye are attenuated.
The deep colour no longer samples a repeating tile. Reflection filtering and absorption
use linear radiance. The RGBA16F mirror retains bright peaks above one.
Without float colour attachments the fallback is sRGB8 with clipped
highlights. The length of the underwater path uses Snell’s law for
a flat interface and a local depth estimate. The Fresnel weight, wave
slopes, atmospheric scattering, cloud cover and sun visibility map are
approximations. Close trees are absent from the mirror. The sky is static.
Eight directional gravity waves share their phases and dispersion
between JavaScript and GLSL. Oblique phase modulation moves at the
deep-water group velocity. Different wave numbers produce short crests
that interfere as they travel. The swimmer, film, shoreline and lighting
use the corresponding heights and analytic derivatives. Geometric
correction of the camera ray fades between 42 and 116 m from the eye.

Four additional bands of optical ripples approximate shorter gravity
and capillary waves. Each level of the slope texture is synthesized
from the same 224 regional modes using a row-wise inverse FFT. Excluding
frequencies at and above Nyquist prevents false stripes in distant
reflections. Signed slopes remain centred at every level. The biome
channels retain their original mip chain. Two oblique coordinate
deformations carry the projected pixel footprint and surface gradient
through the same Jacobian. Short crests travel in world coordinates
independently of camera distance. A moving wind field varies their local
strength. Where a pixel spans many small waves, the planar reflection
integrates a narrow range of elevation angles with coverage weighting.
The surface is still a finite spectral approximation.

A tetrahedral lattice in geographic space blends up
to four rotated samples of the gravel scan on the trail and lake bed.
Normalising their contrast avoids a regular grid of muted patches.

When the swimmer is visible from above and a floating-point attachment
is available, a separate pass stores the submerged body’s radiance and
depth. At the lake hit, two screen-space iterations use the difference
between the refracted ray and the flat-interface estimate to find the
body. The exit height changes the optical path even when two faces have
the same normal. The projection of the 14 moving probes limits the
area cleared and shaded for transmission. Off-screen or occluded
detail is unavailable. A split waterline
or a device without HDR uses the vertex approximation. The land and
sky do not need a second transmission pass.

## Wake, spray and shoreline

Four moving grids follow the player. The wake drives the swimmer's loads
and supplies the lake level to a finer grid at the edge of the water.

| Grid | Extent | Cell width | Time step |
| --- | --- | --- | --- |
| Wake and current | 128 × 128 over 9 × 9 m | 7.03 cm | 1/60 s |
| Contact ripples | 128 × 128 over 3 × 3 m | 2.34 cm | 1/60 s |
| Returning drops | 128 × 128 over 1.5 × 1.5 m | 1.17 cm | 1/60 s |
| Shallow shoreline | 128 × 128 over 8 × 8 m | 6.25 cm (1/16 m) | 1/60 s |

### Wake and current

Passing `groundAt` to `createSurfaceWake` enables depth-dependent flow.
The staggered grid stores cell heights and horizontal face velocities.
The active layer reaches at most 0.50 m in Nadir, giving a long-wave
speed of about 2.21 m/s in deep water. Shallower cells use the local
depth. Two directional tridiagonal solves approximate gravity-wave
dispersion so short waves travel more slowly. Without a terrain callback
the fallback wave equation uses a constant speed of 1.65 m/s.

Moving limbs displace water as their immersed volume changes. The solver
intersects torso and limb segments with the moving surface between joints.
Cross-flow relative to each segment raises a bow wave and leaves a trough,
even during a level stride. Fast crossings can entrain air at both edges.
Entry pressure follows the projected forearm or shin and weakens with
depth. Palm orientation also affects drag and impact strength.
Adjacent cells share a signed discharge, and the next
drag calculation samples the resulting current. Dry and exterior faces
are closed. Pressure, displacement and volume corrections stay within
connected wet regions. Bed drag and the outer damping band dissipate
momentum. The floating-point simulation retains disturbances too small
to encode in the display texture. A grid
shift preserves overlapping cells and drops outgoing cells, so volume
checks use a stationary domain.

Nadir feeds the same local `tide` to `createSurfaceWake` and `createShore`.
Its east (+X) and south (+Z) components are accelerations in m/s².
At each substep, a wet lake face receives a velocity increment **a** Δt.
On the beach, the corresponding discharge increment is *h* **a** Δt
for the layer over the common sill. Both pass through the existing drag
and donor limits before transfer. No water is added. A closed basin
balances a steady tide with a surface slope of about **a** / *g*, less
than a micrometre of rise across these grids at typical accelerations.
The ocean equilibrium height is diagnostic only. This local model does
not predict an ocean tide or the resonance of a whole lake.

With bathymetry, an optional `rippleData` buffer (four floats per cell)
adds the short-wave field to `sample()`. The pressure footprint sweeps
with each limb. Its discrete Laplacian excites a trough and a crest with
zero net source in open water. A nine-point stencil approximates
gravity-capillary dispersion around a 19 cm wavelength. Heights, slopes
and vertical speeds contribute to contact sampling. The parent still
owns displaced volume and horizontal currents. The optional `dropData` field uses the same stencil around a 5.7 cm
wavelength. It takes up to 80% of a returning packet’s impulse near
the centre and hands off to the broader waves near its edge. It does
not generate foam. All three wave charts share one RGBA16F texture and
move by integer cells. Dry land blocks propagation and a
damping band absorbs outgoing short waves. The alpha channel of the
fine chart carries surface air. Steep, accelerating crests and fast
lips entrain it, face velocities carry it into neighbouring wet cells
and it drains independently of deeper air. This local approximation
cannot resolve an overturning free surface or a 3D turbulent flow.

Limb entries and converging, shearing crests entrain air. Upwind transport
moves surface coverage with the signed face velocities. Coverage can
concentrate in streaks and decays as the film drains. Visible bubble
clusters stretch with the current and rise from a sampled depth. These
passive tracers add no momentum. Up to 18 short-lived sheets and 512 spray
drops share fixed pools. Sheet jets follow the moving contact, stretch
and separate during flight. Returning drops can excite both charts and
spawn bubbles. The solver does not deduct spray mass from the wake.

### Wave run-up on sand

Near the waterline, `createShoreFlow` evolves water depth and discharge
over small sand ridges. A dry cell floods only when the water overtops
the shared sill. A flux limit prevents a cell from giving away more water
than it holds. Bed drag slows thin sheets. Hands and boots locally raise
the effective bed and push water aside. Retreating water leaves puddles
and a fading moisture field that darkens the sand. Incoming flux carries
an air fraction. A local compression and Froude-number estimate controls
its production. This approximation is intended for shallow swash.

The shallow solver's outer faces are impermeable. Inside the patch,
cells with bed elevation below −7 cm form a reservoir. The band down
to −14 cm samples the lake's wind waves and wake every tick. Deeper
reservoir cells use mean lake level. At each shared face, the solver
subtracts estimated ambient transport and exchanges the remaining signed
volume and horizontal momentum with the 9 m wake. The next load sample
sees the return current. Withdrawals are limited by the receiving grid's
available water, and the same limit applies on the sand side. These are
open local domains with a wind reservoir, so the entire lake has no closed
volume budget. The chart follows the player in
25 cm increments and retains depth, discharge and moisture where grids
overlap. The player enables it below 7 m of flight clearance, within
1.55 m of mean water level at the player's feet, when the patch spans
both reservoir and shallower cells. The visible sheet blends into the
main lake near the chart edges.

Both grids represent a single-valued surface. They omit overturning,
three-dimensional recirculation below the active layer and sand erosion.

### Visual references

Compare the edge at different times with the camera fixed. Check that the
wet strip outlasts the front, that thin water reveals the bed, and that
foam is intermittent. These photos are references only and are not assets
in the demo. Ocean breakers have much more entrained air than a calm lake.

* [Walking out of the water](https://commons.wikimedia.org/wiki/File:New_Year%27s_Day_Dip_2024_-_FNK_7608_%2853435884301%29.jpg). Matte panels, gathered neoprene and isolated wet highlights.
* [Drop separation](https://commons.wikimedia.org/wiki/File:2006-01-21_Detaching_drop.jpg) and [overlapping impacts](https://commons.wikimedia.org/wiki/File:Multy_droplets_impact.JPG). A narrowing neck releases a rounded head. The returning waves intersect.
* [Beach of Lake Tahoe](https://commons.wikimedia.org/wiki/File:Beach_of_Lake_Tahoe.jpg), Tahoe Signature Properties, CC BY-SA 4.0. In the shallows, reflected trees and sky break up over a clearly visible rocky bed.
* [Swash, Lano Beach, Samoa](https://commons.wikimedia.org/wiki/File:Swash_Lano_Beach_Samoa.JPG), Maki Akiyama, CC BY-SA 3.0. Unequal tongues of water wrap around exposed sand. A wider reflective area remains behind them.
* [Undertow in Nantucket](https://commons.wikimedia.org/wiki/File:Undertow_in_Nantucket.jpg), Versageek, CC BY-SA 2.0. The return sheet, isolated glints and aeration at the collapsing front are distinct.

## Below the surface

The submerged view draws the actual bottom triangles and a local bed of
stones and water plants. A 320 × 320 light pass refracts sunlight through
the normal field and the swimmer's wake. It estimates the intersection of
each ray with the depth chart twice, accumulating the incident flux onto a
20 m square. A quadratic splat preserves energy within the chart, subject
to 8-bit quantisation and clipping. The bottom, plants and swimmer sample
the same projection. It uses bed depth even for intermediate receivers.
Five light samples approximate in-scattering along the viewing ray.
The water colour is an artistic estimate for a clear freshwater lake.

For a submerged swimmer, incident light travels from the moving surface
to each point of the body. The camera path begins there and ends at the
eye or the refracting facet. The air-side capture stores linear radiance
before this second path. Both views integrate scattering along that path
with less available light at depth. The effective extinction coefficients
(0.36, 0.138, 0.108 m⁻¹ in RGB) approximate clear water. The shallow
lake's caustic projection is disabled in deep ocean water.
Run `node web/examples/descent/check-swimmer-light.mjs` to compare both
views in daylight and darkness and with the entire wave lifted by 4 m.

Snell's window uses the water-to-air index ratio of 1.333 and unpolarised
Fresnel reflectance. Total internal reflection uses the submerged geometry
and swimmer in a half-resolution reflected pass. The transmitted direction
samples sky and clouds, omitting mountains and shoreline geometry.
Two bounded intersection corrections use local wave height for rays in
air and water. When the waterline crosses the lens the renderer draws
both views and composites a moving meniscus using height and slope at the
camera. This costs an extra view during the crossing. The lens does not
retain drops afterwards.

Nadir runs in WebGL 2 with Three.js. The simulation rates above describe
fixed numerical steps. Interactive frame rate depends on the device.
This demo has no native Rust or WebGPU counterpart yet.

## Checks and reproducible captures

Run from the root with Node 24, the locked web dependencies and Chromium.
The reproducible browser checks use SwiftShader. On a device with a
GPU, append `--gpu` to benchmark or benchmark-walk to request hardware rendering.
Check the returned driver name. Known software drivers are rejected
in that mode. Set CHROME_PATH if
Chromium is outside PATH. Only the movie export needs ffmpeg with libx264.

```sh
node --test web/test/daylight.test.mjs web/test/terrain-{light,refine}.test.mjs web/test/planet-rings.test.mjs web/test/descent*.test.mjs web/test/footing.test.mjs web/test/treeline.test.mjs
node --test web/test/{swimmer-physics,swimmer-loads,surface-film,surface-wake,surface-current,surface-exchange,shore-flow}.test.mjs
node web/examples/descent/check-biome.mjs
node web/examples/descent/check-halo.mjs
node web/examples/descent/check-orbit.mjs
node web/examples/descent/check-clouds.mjs
node web/examples/descent/check-orbital-water.mjs
node web/examples/descent/check-tracks.mjs
node web/examples/descent/check-compaction.mjs
node web/examples/descent/check-daylight.mjs
node web/examples/descent/check.mjs
node web/examples/descent/check-walk.mjs
node web/examples/descent/check-explore.mjs
node web/examples/descent/check-explore.mjs --exit --wasm
node web/examples/descent/check-explore.mjs --survol --wasm
node web/examples/descent/check-explore.mjs --survol --exit --forests --wasm
node web/examples/descent/check-crawl.mjs
node web/examples/descent/check-drips.mjs
node web/examples/descent/check-water.mjs 960
node web/examples/descent/check-water.mjs 1280
node web/examples/descent/check-water.mjs 1920
node web/examples/descent/check-water.mjs 1280 --wind
node web/examples/descent/check-bank.mjs
node web/examples/descent/check-islet.mjs
node web/examples/descent/benchmark.mjs 1280
node web/examples/descent/benchmark-walk.mjs 1280
node web/examples/descent/benchmark-walk.mjs 1280 --water
node web/examples/descent/benchmark-surface.mjs
node web/examples/descent/benchmark-surface.mjs --exit
node web/examples/descent/capture.mjs /tmp/nadir
node web/examples/descent/capture.mjs /tmp/nadir-movie --movie
node web/examples/descent/capture.mjs /tmp/nadir-walk --walk --movie
node web/examples/descent/capture.mjs /tmp/nadir-lake --lake --movie
node web/examples/descent/capture.mjs /tmp/nadir-survey --survey
node web/examples/descent/capture.mjs /tmp/nadir-clouds --clouds --movie
node web/examples/descent/capture.mjs /tmp/nadir-swim --swim --movie
node web/examples/descent/capture.mjs /tmp/nadir-dive --dive --movie
node web/examples/descent/capture-exit.mjs /tmp/shore
node web/examples/descent/capture-exit.mjs /tmp/suit --detail
node web/examples/descent/capture-exit.mjs /tmp/trail --detail --hiking
node web/examples/descent/capture-exit.mjs /tmp/film --movie
node web/examples/descent/capture-exit.mjs /tmp/film --field
node web/examples/descent/capture-exit.mjs /tmp/swimmer --track
node web/examples/descent/capture-exit.mjs /tmp/swimmer --track --movie
node web/examples/descent/capture-exit.mjs /tmp/swimmer --track --field
node web/examples/descent/capture-exit.mjs /tmp/crossing --crossing
node web/examples/descent/capture-exit.mjs /tmp/crossing --crossing --movie
```

`check-halo.mjs` projects rings in world metres onto two forest sites,
compares matched azimuths across the near material, stand and aerial chart
boundaries, then revisits the first view after descending. The biome probe
also checks the contrast and correlation of the scree one scan apart along
each axis and the diagonal against a periodically sampled control.

`check-orbit.mjs` checks cancellation, combined slider and wheel input,
landing and browser history on one canvas and WebGL context.

`check.mjs` uses 704 × 396 so the path traverses all 23 handoffs.
It samples either side of each threshold, compares 26 views (including
twelve ground poses) with and without block rejection, and checks that
seeking back to the same point
reproduces the same pixels. It also compares a cached reflection against
a freshly rendered mirror at the same time and position. The two sides of a mesh change may differ
slightly due to raster coverage and texture derivatives. The culling and
repeatability checks require exact matches on the same device.

The water check moves the horizon in eight quarter-pixel steps at two
locations. With `--wind` the wave phase advances by 0.57 seconds per
sample. It reads a strip of ten rows in the central valley before
video compression. For each frame, the peak is the brightest mean row
luma near the waterline minus the average of the two reference rows
four pixels above and below the horizon. The range is the difference
between the highest and lowest peaks over the sweep. The check targets
a horizontal flash. The separate bank check measures individual peaks
relative to the two neighbouring rows across the full width of a 1080p
frame. It samples nine pitches in quarter-pixel steps, then measures
wind-driven changes at the same camera pose in the distance and on the
closer water. A stationary reflection everywhere fails the latter check.

The islet check reads the water just below a low silhouette in two
frame sizes. Across four half-pixel camera shifts, the island must
remain visible, with a reflection that retains fractional coverage.
Normalising an isolated mirror sample would produce an opaque bar.
Offshore, a shallower raster receiver also keeps the sea horizon from
receding with the depth of the seabed. Optical depth still uses the
original bathymetry.

On wide screens, **Temps GPU** reports the median of
the last five asynchronous frame queries when the driver supports
`EXT_disjoint_timer_query_webgl2`. One frame per quarter second is
sampled, with at most two queries outstanding. The budget for a 60 Hz
display is 16.67 ms for the full frame. **Cadence** measures animation
callbacks, including scheduling delays.

The benchmark records the actual player callback intervals and a separate
wall time including completion of the last frame. It exports no images.
Its 95th percentile is the interval that 95% of the samples do not exceed.
At the end of continuous playback the viewer shows the resolution, average
cadence and this percentile on the local device. Pausing, restarting or
resizing begins a fresh measurement. Browser scheduling and compositing
affect the intervals. These are not GPU timestamps.

The walking benchmark renders 24 fixed samples per sequence after three
warm-up poses, with one pixel read back before and after each timed run.
It measures a turn, a moving view, a downward turn and a third-person
swim with the surface solver active. The frame rate
includes the final readback. The interval percentiles use the nearest
rank of the callback timings. The submit times cover only the JavaScript
call. The ordinary standalone player uses the device's WebGL driver.
Hold a movement key for at least 24 frame intervals and release to see
a summary of up to 600 recent moving intervals. A stable 60 fps requires
about 16.7 ms per frame on the target device.

Capture writes ten 1920 × 1080 PNGs and a JSON manifest. With --movie it
also renders 660 positions at 1280 × 720, including both endpoints, and
encodes a silent 30 fps MP4 plus a timeline. That rate controls playback
of the file and says nothing about interactive performance. With --walk,
the exporter instead writes nine ground views. Adding --movie renders
a six-second, 180-frame tracking shot along the trail. The --lake route
captures ten views of the trees and shore, including all four **Vues**
presets. Its optional five-second
movie keeps the opposite bank visible from the spruce to the lake.
The --survey route exports twelve views from orbit to the hiker.
The --swim route drives the walking controller from the beach, exports
six 1080p stills and optionally encodes a six-second 768 × 432 clip at
24 fps. The --dive route exports thirteen views and optionally an
eight-second 960 × 540 clip at 24 fps. The vertical trajectory is
integrated from thrust commands, including the recovery and coast.
The exit route follows the same input sequence for the two outfits and
reports the carried water mass in kg. The default exit movie captures
every second simulation tick for 8 seconds at 30 fps. The separate
`--crossing --movie` route records 22 seconds at 640 × 360 and 20 fps.
The field export repeats the
same ticks and exports a 128 × 128 height map (row-major with increasing
world Z) and the 14 probes for each video frame. Decode each base64 cell
as (byte − 128) × 0.5 mm. Zero marks dry ground. The chart follows the
body in discrete steps and spans 9 metres. The `flow` array samples
16 × 16 pairs of X and Z velocities in mm/s across the central 4.5 m.
The export omits the analytic wind waves and the 8 m shoreline grid.

`benchmark-surface.mjs` measures CPU time for the wet simulation steps of
the crossing (or `#gouttes` with `--exit`), including the rig, loads, current, wake, runoff, spray and
bubbles, ground refinement and the shoreline solver. It skips WebGL draws.
Use benchmark-walk.mjs with --water for interactive timing on target
hardware. This measures a surface crawl and a fully submerged third-person
view separately from image export.


### Checking wind waves

`descent-wave-packets.test.mjs` scans 4–9 m translations over three
patches of water. Its score is the largest mean correlation at one, two
and three repeats, measured separately on elevations and gradients.
It also checks wave energy and half-metre continuity. The score measures
a property of the simulated surface, not visual similarity of captures.
`descent-wind.test.mjs` checks the optical slope field across zoom levels.

### Checking runoff in the optical view

`check-drips.mjs` renders four frames of the lake exit at 960 × 540 with
the normal materials. Each reference masks only the returning-drop band
in the wave texture. It checks both the physical height and the visible
pixel difference. Pass `--out=DIR` to save the unmodified frames.

### Checking the crawl in the optical view

`check-crawl.mjs` finds a real surface entry for each hand and foot
on the fixed-step trajectory. It draws that pose with and without the
fine data in the GPU texture. Wind, primary waves, spray, anatomy and
lighting inputs are held fixed. Neither draw enables false colours.
It counts changed pixels inside a 45-pixel radius around each projected
contact at 800 × 450 and then checks that an uncropped render produces
identical pixels. The two bands interfere in the full simulation, so
the change in a neighbourhood cannot be attributed exclusively to one
limb. Use `descent-limb-waves.test.mjs` for isolated sources.

### Timing the street run

In the hardware build with a survey, open `#mesure-ville`. The 35-second
run uses the same contact solver while the camera sweeps and zooms.
The report separates the climb, road entrance and avenue. WebGL fences
confirm completed draws. P95 measures the gaps between confirmations.
Keep the tab visible at a fixed size. A software context cannot certify
the hardware target.

### Sharing Nadir with a playable level

The companion game builds from this checkout. `game-landscape.js` reuses
`buildRings`, the planet height field and ground mixture around the level.
An authored stage can keep a recessed centre under its edges. A tiled world
keeps the centre open for the engine's terrain mesh and collisions. The
meadow probes those exact triangles. It skips missing tiles and measures
plant habitat relative to local sea level. The distant trees are three
filtered projections of each of the 18 growth models. The build obtains them
by passing `materials/trees.bin` to `packGrowth` in `game-growth.js`.

`groundScanGLSL` and `mineralScanGLSL` share the explorer's sampling frames,
gradients and scale filters with the game's standalone scans. `game-sky.js`
caches atmospheric radiance and transmission for the eye and the water,
refreshing within five simulation seconds or on a large change in lighting.
The discs and star catalogue are evaluated at display resolution.
