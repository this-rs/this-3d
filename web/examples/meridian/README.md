# Méridien

A twelve-second macro study of an open-face pocket watch. Three film shots
and an independent inspection camera
exercise small moving silhouettes, polished metal, near-field shadows and
focus changes. Everything in the live scene is built locally from geometry,
canvas lettering and a seeded noise texture.

![Dial, tick 0](cadran.jpg)

## Run

Use a Rust toolchain supporting edition 2024. From the repository root, build
the WebAssembly module and its loader before serving the unbundled example.

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci
node examples/meridian/build-solver.mjs
```

Serve `web/` over HTTP and open `/examples/meridian/`. Rebuild after changing
the Rust code. The loader in `web/build/` is generated locally. Alternatively,
this command from `web/` rebuilds and embeds the module in a single file.

```sh
node examples/meridian/offline.mjs /tmp/meridian.html
```

Open the file locally. Choose a shot, drag or press the arrow keys to orbit,
Home to reset and Space to play or pause with the canvas focused.
**PNG** saves the interactive frame. **Photo** pauses the movement and
integrates 16 off-axis views at the same time and focus distance. The latter
can take several seconds. The embedded stills remain available without
scripts or a compatible WebGL 2 HDR context.

## Mechanical workshop

The film starts at rest with 75% wind. Seeking backwards replays the
movement from the same initial conditions. **Atelier** keeps the current
state and detaches the camera timeline from the mechanism. It can run
past the end of the shot. **Retour au film** resets the movement.

Try **Détendre** at the start, then **Remonter** to supply 25% of a
full wind. **Freiner** clamps the balance and **Libérer** releases it.
Discharging a running watch leaves the balance free to coast. The panel
shows winding, total mechanical energy in microjoules, completed half-tooth
steps and balance status. The short reserve is intentional. From rest,
a quarter wind lasts about eight seconds and a full wind about 38 seconds.

Choose **Ancre** to enter the workshop at the current pose and observe the
escape wheel under magnification. This view replaces the camera slider with
a speed control (initially 1/50). **Levée suivante** runs the solver up to
the next unlock, then pauses. The search ends early when the train stops
and is bounded to one second of simulated time. **+ 1,25 ms** advances 12
physical substeps. The readout shows travel through the current half tooth
and simulated time. Other views restore normal speed and keep the state.

![Escapement during the first lift](ancre.jpg)

![Wheel train, tick 249](rouages.jpg)

## Reading the meter

The live view requests a high-performance WebGL 2 context. The player
shows the drawing buffer size and the rate of frames submitted during
playback, measured over a rolling window with animation frame timestamps.
No readback is needed. The last measurement stays visible on pause.
The camera timeline still uses wall time when a device misses frames.

The label uses the WebGL renderer string. `Logiciel` identifies software
rendering, `GPU` identifies a recognised hardware driver and `WebGL 2`
means the browser has not exposed enough information. Hover over the
meter for the full string when available. The player retains the same
1920-pixel width cap, HDR, 2048² PCF shadow map, 4× MSAA where supported
and lens sampling regardless of frame time.

## What is modelled

- The camera track uses the this-3d cinematic sequencer at 60 ticks per second.
  Positions in metres are converted to millimetres for the Three.js scene.
- The Rust solver in `src/clockwork.rs` advances the train and balance at
  9,600 steps/s. WebAssembly runs the same code. A torsional mainspring
  drives a ratcheted train against dry and viscous friction. A unilateral
  contact transfers impulses to the sprung balance (nominally 2.5 Hz).
  The alternating pallets arrest the 15-tooth escape wheel every half tooth.
  The hands follow escape travel. Implicit midpoint avoids artificial
  damping during free swing. Backward Euler handles reversals and contact.
  At active contact the dry friction threshold applies to the combined
  momentum of the train and balance.
- Five involute gears have 59, 42, 47, 53 and 19 teeth, a 0.2 mm module and
  20° pressure angle. Ideal pitch constraints reflect their inertias onto the
  escape shaft. The model omits backlash, individual tooth impacts and
  independent lever inertia. Pallet faces follow the tooth corners in the
  moving frame. Forces use the reduced contact model. The ribbon breathes
  in one radial mode, preserving all 384 chord lengths and both attachments.
  The model does not solve local stress. Parameters represent a demonstrator.
- Metal and glass share studio diffusers at finite distances. The
  directional spread of a metal highlight follows the local machining
  direction. Analytic proxies for the two hands and the inner rim give
  some local reflections. Other parts are absent from this approximation.
  Rubies use uncoated dielectric Fresnel reflection with a tinted return
  from an approximate backing at fixed depth.
- The optical cap uses a 292 mm radius, a 0.48 mm wall and a refractive
  index of 1.76. Rays refract at both interfaces and the reflected and
  transmitted terms are combined in linear light. The coating colour is
  approximate. The rounded lip uses a separate reflective mesh.
- The outgoing ray is projected at the visible surface depth. A margin
  of 2.5% of frame height on each side preserves edge detail at the same
  pixel density. Hidden surfaces and multiple internal bounces are not
  reconstructed. Disocclusions can distort fine features. Live defocus
  also uses screen-space depth. Photo integrates 16 HDR views before
  tone mapping.
- The key light stays fixed. A cached depth target holds the case and
  bridges. On each tick a WebGL 2 depth blit restores the moving region
  before the hands, wheels, balance and spring are drawn from the light.
  At fixed time the whole shadow map is reused. Set `cacheShadows: false`
  in `createStudio` to compare against full shadow passes. The extra
  static target trades memory for fewer draws and transformed triangles.

![Balance and spring, tick 548](balancier.jpg)

## Reproduce the checks

Run `cargo test --locked -p this-3d --lib clockwork` from the repository root.
Run the commands below from `web/`. Browser commands default to Chromium with
SwiftShader and no network access. Set `CHROME_PATH` if Chromium is outside
the search path. The camera and mechanics checks need Cargo and the workspace
dependencies.

```sh
node examples/meridian/train.test.mjs
node examples/meridian/spring.test.mjs
node examples/meridian/mechanics.test.mjs
node examples/meridian/optics.test.mjs
node examples/meridian/compare.mjs
node examples/meridian/check.mjs
node examples/meridian/benchmark.mjs 640 1280
node examples/meridian/capture.mjs /tmp/meridian-gallery
node examples/meridian/capture.mjs /tmp/meridian-film --film
node examples/meridian/capture.mjs /tmp/meridian-workshop --workshop
node examples/meridian/capture.mjs /tmp/meridian-escapement --escapement
ffmpeg -framerate 24 -i /tmp/meridian-film/%03d.jpg -c:v libx264 -crf 15 -pix_fmt yuv420p -movflags +faststart -an /tmp/meridian.mp4
```

The mechanics test compares ten fields from Rust and WebAssembly at every
frame of both 288-frame experiments. The workshop covers braking, release,
exhaustion and rewinding. The inspection clip alternates between 1/5 speed
while locked and 1/50 speed during lift. The camera comparison covers the
1,441 sampled poses of the original film.

The clearance test measures the actual tooth contours. It checks all four
adjacent pairs over 256 steps per tooth and reserves a margin for the
largest motion between samples. The pallet check bounds the clearance over
512 intervals per half tooth in both directions. The ribbon check samples
201 angles. The browser test compares downsampled luma against the three
film images and checks both export modes, playback, the inspection controls,
camera movement and all four fallback images.

The optical test runs the lens shader on a constant-depth target at six
incidence angles. It checks refracted displacement against a geometric
reference and compares every RGBA byte with and without cached shadows
across six animated and out-of-order frames, including the inspection view.

For a hardware-only run on a GPU-equipped system, use
`node examples/meridian/benchmark.mjs --gpu 1280 1920`. The command
disables the browser's software fallback and fails if the driver cannot
be identified as hardware. Check the returned adapter name.

The benchmark warms each shot, then rotates the order of three variants
over the same 12 samples. Times include a synchronous one-pixel read.
Software rendering times and offline video playback are unsuitable for
estimating frame rates on a physical GPU.
