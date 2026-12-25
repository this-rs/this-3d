# Rainy street

A stopped driver and a low curbside camera share one Three.js street. Both
pictures show the scene at 1.335 seconds. Click either picture to enlarge it.

![A pedestrian under an umbrella and headlamps reflected on the road](./trottoir.jpg)

![The same moment through the driver's wet windshield](./habitacle.jpg)

## Run the scene

From the
`web` directory, install the project dependencies with `npm ci`. Serve that directory
and open `/examples/rainy-street/`, or build a single standalone page with

```sh
node examples/rainy-street/offline.mjs rainy-street.html
node --test test/rainy-street*.test.mjs test/cinematic-sequencer.test.mjs
node scripts/rainy-street-browser.mjs
node ../scripts/check-cinematic-tracks-parity.mjs
node ../scripts/check-windshield-parity.mjs
cargo test -p this-3d-liquid --locked
```

Set `CHROME_PATH` to a Chromium executable for the browser checks and capture commands
if Playwright has no bundled browser. WebGL 2 and floating-point color attachments
are required for interactive rendering. The optional gallery build (`--gallery`)
expects `carrefour.mp4`, `carrefour.jpg`, and `trottoir.jpg` next to the HTML and
offers video playback independently of WebGL. Use `--dual` in place of
`--gallery` to include a second synchronised video named `trottoir.mp4`.
Changing angles keeps the playback position, speed and pause state.
**Vidéo d’origine** returns to the recorded sequence at the current time.
**Explorer en 3D** then restores the recorded angle, centred camera,
autofocus and windshield with its scheduled sweep. Manual wipes and lens
settings cannot carry over to a prerecorded movie. A single-video gallery
always uses the driver angle. The browser check exercises both gallery
variants with a local seekable video and compares the live WebGL pixels
before and after an early manual wipe and a round trip through video.
The standalone build without either video flag only needs the HTML file.
It includes both JPEGs so the scene stays visible with scripting disabled or
WebGL unavailable. Pass `--stills` to open on the two photographs and wait
for **Explorer en 3D** before allocating GPU resources. Select **Voir les photos**
to return to them. To refresh both checked-in photographs from the renderer, run
`node examples/rainy-street/capture.mjs examples/rainy-street --previews` from
`web`. This command also works if neither JPEG exists yet.

Scrub the timeline to pause. Switch cameras at 1.34 s to see the passing car's
reflection and tyre spray from the curb. Move to 4.65 s to inspect the road
after the automatic wipe. Drag the focus slider to override autofocus. Enable
Auto to resume the focus pull. A manual wipe overrides the scheduled sweep
until the timeline loops or you seek backwards.

Select **Photo HD** to pause and render the current view at 1920 × 1080.
Click a detail in the image to see the original pixels, or use the zoom
button. **Télécharger** saves the JPEG. Closing the viewer restores the
interactive resolution and keeps the chosen instant and camera.
Still captures and the two previews render the street and windshield at up
to 2560 × 1440 before compositing. This costs extra GPU memory while taking
a picture. Playback and sequence exports keep their native resolution.
Devices with a maximum texture size below 2560 skip this extra sampling.

## Reproduce the pictures

The renderer writes a silent 8.5-second sequence at 1280 × 720, or a single
1920 × 1080 still with `--still`. For the two-angle player, run the sequence
command and the encoder a second time with the `--outside` flag on the Node
command, a separate frame directory and `trottoir.mp4` as the output file.
Both angles have 204 frames starting at time zero. Build the player using
`node examples/rainy-street/offline.mjs gallery.html --dual`.

```sh
node examples/rainy-street/capture.mjs frames --still
node examples/rainy-street/capture.mjs frames --still --outside
node examples/rainy-street/capture.mjs frames --still --after-sweep
node examples/rainy-street/capture.mjs frames
ffmpeg -framerate 24 -i frames/%03d.jpg -vf "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p" -colorspace bt709 -color_range tv -color_trc bt709 -color_primaries bt709 -c:v libx264 -preset fast -crf 17 -movflags +faststart -an carrefour.mp4
```

## Model and limits

- Eight cars follow authored tracks in metres using the project sequencer and
  the `this.cinematic/1` format. The parity check uses Cargo to compare the Rust
  and JavaScript samples at 24 and 60 Hz. Three.js renders the scene. The
  traffic does not respond to player input. Two skinned pedestrians follow
  paths along the pavement, with planted feet and analytic two-link leg motion.
  Faces and clothing use simplified geometry.
- Geometry, paint, displays and signage are generated locally. A reflected pass of
  the street, cars and lights supplies wet-road reflections. The pavement shader
  uses the reflected depth to estimate parallax over shallow puddles. It
  filters the asphalt grain with distance and approximates roughness, moving
  highlights and contact shadows. Reflections can miss occluded surfaces.
  For the lead car and the oncoming lane, a GGX highlight uses the actual
  lamp position, local road slope and view direction. Its contribution fades
  in deeper puddles where the planar reflection already carries the light.
  The shader approximates each lamp by a source with a 7 cm effective radius.
  Tyre spray follows repeatable trajectories with gravity and linear drag.
  Fine mist slows faster than larger drops. The emitter follows wheel position
  and speed. Two projected headlights have an asymmetric dipped-beam cutoff,
  mirrored vertically in the road pass. The distribution is approximate.
  There is no coupled fluid solver.
- The windshield uses a 60 Hz simulation of pinned spherical caps in screen
  coordinates. Merging adds volumes proportional to radius cubed. The shader
  deforms each footprint and uses its slope to refract the street through
  water (index 1.333). Focus and refraction share a curved windshield model
  with locally parallel glass faces. Projected lamp positions locate glints
  and the current HDR image supplies their colours. Fresnel transmission
  falls to zero at the critical angle. The shader approximates internal
  reflection with a dark cabin and cannot follow multiple bounces or recover
  off-screen lights. A trail follows each
  fast droplet for up to 66 ticks. The blade pushes water into 192 radial
  strips, drains it towards the hub and clears the remaining ridge at rest.
  Drainage, pinning and streaks are visual models.
- The Rust twin in `crates/liquid/src/windshield.rs` advances the same rain
  simulation. The parity check compares the droplet and trail attributes in
  GPU order at float32 precision, the blade state, drainage and the packed
  R8 ridge at every tick. It covers the whole clip and two manual sweeps
  with a second seed. The test does not compare shader output or require
  identical intermediate double-precision results across math libraries.
- The exterior depth buffer controls a thin-lens blur in HDR. Focus moves from
  1.45 m to 6.4 m and back after the sweep. The windshield and dashboard use
  separate layers. Adjusting focus while paused reuses the rendered street.
  A local estimate of excess brightness controls the glow around lamps.
  The final pass applies one exposure and an sRGB transfer without adding
  film grain. The browser check renders uniform light levels at three times
  to catch flickering, crushed shadows and clipped highlights.
- The cockpit combines shaped meshes and procedural textures. A rear-facing
  camera draws passing cars in the mirror using the same vehicle transforms.
  The static background reuses the street geometry in a cached projection.
  The hood shader projects the sensor pixel and aperture onto the curved
  paint to filter water beads as focus shifts to the street. Hood reflections
  use screen-space samples and can miss off-screen objects. Camera yaw is limited.
