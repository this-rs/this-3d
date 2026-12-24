# Ocean studio

Run `npm --prefix web run ocean:offline -- "$PWD/ocean.html"` with the web
dependencies installed. The standalone page embeds its code and Three.js.
It needs WebGL 2 and no network connection. The live entry point is
`web/examples/ocean-studio/index.html` under a server rooted at `web/`.

Drag or use the arrow keys to look around. The French controls select
sunset, daylight or a squall. Changing the sky leaves the wave field alone.
Adjust wind separately. Scrub the first 30 seconds to pause at a precise
instant. Reset restores the initial camera, wind, sky and time. The PNG
button captures only the rendered view. Playback starts paused when
reduced motion is requested.

The **Surface** view uses a two-metre grid in the original horizontal
coordinates. Watch how the squares stretch or contract as a wave passes.
The **Écume** view isolates the foam contribution before lighting.

## Sample the same sea on both runtimes

```rust
use this_3d::swell::{Swell, SwellError};

fn main() -> Result<(), SwellError> {
    let sea = Swell::new(10.0, 0.42, 80.0, 1)?;
    let sample = sea.sample(1.0, -4.0, 2.0)?;
    println!("{:?} {:?}", sample.position, sample.normal);
    Ok(())
}
```

```js
import {createSwell} from '@this-rs/3d/swell';
const sea = createSwell({wind: 10, direction: 0.42, depth: 80, seed: 1});
const sample = sea.sample(1, -4, 2);
console.log(sample.position, sample.normal);
```

Wind is in metres per second (0–30), direction in radians from +Z towards
+X, depth in metres (0.1–11,000), and seed an unsigned 32-bit integer.
Coordinates are in metres, with Y pointing up. The time argument is in
seconds. Each sample input must be finite and at most 10⁷ in magnitude.

The labels `x,z` identify a particle on the undisplaced surface. It moves
horizontally as well as vertically. The returned `position` therefore has
different X and Z coordinates in general. Other outputs are the upward unit
normal, particle velocity in m/s and horizontal area ratio `jacobian`.
A ratio of 0.8 means that a small patch has lost 20% of its projected area.

The spectrum has 24 directional Gerstner modes with finite-depth dispersion.
For wave vector **k**, amplitude A, steepness Q and initial phase φ, the
angular frequency satisfies ω² = 9.81 |**k**| tanh(|**k**| depth).
The local phase is θ = **k** · (x, z) − ωt + φ. Each mode contributes
A sin θ vertically and Q A cos θ along the horizontal wave direction.
Analytic derivatives give the normal, velocity and area ratio. Limiting the
sum of Q A |**k**| below one prevents horizontal folds. Limiting the sum of
amplitudes to 42% of depth keeps the surface above the bottom.

The studio estimates significant height as four times the square root of
the summed modal variance Σ A²/2. It shows the period 2π/ω of the largest
amplitude component. The wind-to-spectrum curve is illustrative. The model
does not predict local weather, breaking waves, flooding or body impacts.

## Draw the view

```js
import * as THREE from 'three';
import {createOceanView} from '@this-rs/3d/ocean';

const renderer = new THREE.WebGLRenderer({canvas, antialias: true});
renderer.setSize(1280, 720, false);
const view = createOceanView({renderer, quality: 'high'});
view.render({time: 2, wind: 10, weather: 'sunset', mode: 'beauty'});
// Use further render calls to sample any time. On teardown:
view.dispose();
renderer.dispose();
```

The viewer owns its scene and perspective camera. Supply a renderer with
its full canvas viewport and default colour management. The viewer caches
a directional panorama of the distant coast and cloud layer. It rebuilds
this texture when the weather changes or WebGL restores the context.
Clouds and cliffs are stationary during playback. A logarithmic polar
mesh concentrates vertices near the camera. The vertex shader filters
short waves on distant rings. Fine ripples, highlights and crest light
are shading details. Foam uses the horizontal compression now and 0.46 s
earlier in material coordinates. It does not represent simulated air mass.

| Setting | Angular × radial segments | Sky atlas | Cloud samples per ray, maximum |
| --- | ---: | ---: | ---: |
| high | 344 × 188 | 3072 × 768 | 32 |
| low | 224 × 148 | 1536 × 384 | 17 |

The studio adapts the drawing resolution during playback. Pausing or
saving restores the full viewport resolution within the pixel budget.

## Verification

Run the following from the repository root.

```sh
cargo test --locked --test swell
node --test web/test/swell.test.mjs
node scripts/check-swell-parity.mjs
node web/scripts/ocean-studio-browser.mjs
```

The parity check compares binary64 results from Rust and JavaScript for the
spectra and particle samples. The browser test reads back the actual vertex
shader on near rings using a floating-point target. It checks displaced
positions, normals and both compression values against JavaScript with a
component tolerance of 10⁻⁴. GPU arithmetic, filtering and lighting are
outside the binary64 equality claim. The browser test also checks pause
and seek reproducibility, changing the wind and sky, resource teardown,
offline operation and PNG export.
