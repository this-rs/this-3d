# Méridien

A twelve-second macro study of an open-face pocket watch. The three shots
exercise small moving silhouettes, polished metal, near-field shadows and
focus changes. Everything in the live scene is built locally from geometry,
canvas lettering and a seeded noise texture.

![Dial, tick 0](cadran.jpg)

## Run

From `web/`, install the locked dependencies with `npm ci`. Serve that directory
over HTTP and open `/examples/meridian/`, or build a self-contained file.

```sh
node examples/meridian/offline.mjs /tmp/meridian.html
```

Open the file locally. Choose a shot, drag or press the arrow keys to orbit,
Home to reset and Space to play or pause with the canvas focused.
**PNG** saves the interactive frame. **Photo** pauses the movement and
integrates 16 off-axis views at the same time and focus distance. The latter
can take several seconds. The embedded stills remain available without
scripts or a compatible WebGL 2 HDR context.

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
  The Rust comparison covers camera samples only.
- Four involute gears have 59, 42, 47 and 53 teeth, a 0.2 mm module and
  20° pressure angle. The train advances four teeth per second, independently
  of the hands. The balance oscillates at 2.5 Hz. The spring ribbon interpolates
  between a fixed stud and a moving collet. There is no torque, escapement,
  contact-force or elastic-energy solver.
- Metal and glass share studio diffusers at finite distances. The
  directional spread of a metal highlight follows the local machining
  direction. Analytic proxies for the two hands and the inner rim give
  some local reflections. Other parts are absent from this approximation.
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

Run from `web/`. The browser commands default to Chromium with SwiftShader and no
network access. Set `CHROME_PATH` if Chromium is outside the search path.
The camera check also needs Cargo and the workspace dependencies.

```sh
node examples/meridian/train.test.mjs
node examples/meridian/optics.test.mjs
node examples/meridian/compare.mjs
node examples/meridian/check.mjs
node examples/meridian/benchmark.mjs 640 1280
node examples/meridian/capture.mjs /tmp/meridian-gallery
node examples/meridian/capture.mjs /tmp/meridian-film --film
ffmpeg -framerate 24 -i /tmp/meridian-film/%03d.jpg -c:v libx264 -crf 15 -pix_fmt yuv420p -movflags +faststart -an /tmp/meridian.mp4
```

The clearance test measures the actual tooth contours. It checks all three
adjacent pairs over 256 steps per tooth and reserves a margin for the
largest motion between samples. The browser test compares downsampled luma
against the three gallery images and checks both export modes, playback,
camera controls and fallback layout.

The optical test runs the lens shader on a constant-depth target at six
incidence angles. It checks refracted displacement against a geometric
reference and compares every RGBA byte with and without cached shadows
across five animated and out-of-order frames.

For a hardware-only run on a GPU-equipped system, use
`node examples/meridian/benchmark.mjs --gpu 1280 1920`. The command
disables the browser's software fallback and fails if the driver cannot
be identified as hardware. Check the returned adapter name.

The benchmark warms each shot, then rotates the order of three variants
over the same 12 samples. Times include a synchronous one-pixel read.
Software rendering times and offline video playback are unsuitable for
estimating frame rates on a physical GPU.
