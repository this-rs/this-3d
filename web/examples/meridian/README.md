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

## What is modelled

- The camera track uses the this-3d cinematic sequencer at 60 ticks per second.
  Positions in metres are converted to millimetres for the Three.js scene.
  The Rust comparison covers camera samples only.
- Four involute gears have 59, 42, 47 and 53 teeth, a 0.2 mm module and
  20° pressure angle. The train advances four teeth per second, independently
  of the hands. The balance oscillates at 2.5 Hz. The spring ribbon interpolates
  between a fixed stud and a moving collet. There is no torque, escapement,
  contact-force or elastic-energy solver.
- Metal reflections use analytic studio lights and object-space finishing
  marks. The crystal adds a weak reflection and preserves the depth of the
  mechanism. It omits refraction and internal reflections. Short-range
  occlusion and live defocus use screen-space depth, so edges can show halos.
  Photo integrates linear HDR samples before tone mapping.
- Stationary parts share indexed buffers by material. Only the hands, wheels,
  balance and spring change with time. The key shadow is reused while the
  camera moves at fixed time, including all samples of an exposure.

![Balance and spring, tick 548](balancier.jpg)

## Reproduce the checks

Run from `web/`. The browser commands use Chromium with SwiftShader and no
network access. Set `CHROME_PATH` if Chromium is outside the search path.
The camera check also needs Cargo and the workspace dependencies.

```sh
node examples/meridian/train.test.mjs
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

The benchmark warms each shot, then rotates the order of three variants
over the same 12 samples. Times include a synchronous one-pixel read.
Software rendering times and offline video playback are unsuitable for
estimating frame rates on a physical GPU.
