# Ocean studio

Run `npm --prefix web run ocean:offline -- "$PWD/ocean.html"` with the web
dependencies installed. The standalone page embeds its code and Three.js.
It needs WebGL 2 and no network connection. The live entry point is
`web/examples/ocean-studio/index.html` under a server rooted at `web/`.

Drag or use the arrow keys to look around. The French controls select
sunset, daylight or a squall. Changing the sky leaves the wave field alone.
Adjust wind and water clarity separately. **Hauts-fonds** pauses on a
daylight view looking down at the shelf with 3 m/s wind and maximum clarity.
Move **Clarté** between 0 and 100% to compare exactly the same waves in
turbid and clear water. Scrub the first 30 seconds to pause at a precise
instant. Reset restores the initial camera, wind, clarity, sky and time. The PNG
button captures only the rendered view. Playback starts paused when
reduced motion is requested.

Select **Reflets** for a paused daylight view with the engine off, still
water and 90% clarity. Look at where the near rocks meet their reflections,
then orbit the boat. Raise the wind to 1 m/s and speed to 6 m/s, then play.
The second capture shows the same framing at 1.04 s. Both are 1152 × 648
WebGL canvas exports in high quality.

![Still water and the refracted seabed](../web/examples/ocean-studio/reflets.jpg)

![The wake crosses the reflected cliffs](../web/examples/ocean-studio/sillage.jpg)

The sunset frame uses `weather: 'sunset'`, a camera height of 2.88 m,
pitch −0.145 rad, orbit −0.335 rad, 90% clarity, 1.2 m/s wind and 5 m/s
boat speed at 1.55 s. The sky and its reflection use a solar angular
radius of 0.00465 rad. The shader estimates pixel angle from the projection
matrix to avoid exaggerated highlights where the last grid rings meet.

![Sunset reflection and illuminated wake](../web/examples/ocean-studio/crepuscule.jpg)

Select **Vedette** to follow the 5.6 m launch. Drag horizontally or use
the left and right arrows to orbit it. Choose **Arrêt progressif** for a
repeatable manoeuvre in calm water. The launch cruises at 8 m/s for 2.5 s
and slows to rest over 36 steps in 1.5 s. From 4 s onwards watch the
reflections on either side of the hull and the foam thinning behind it.
Switch to **Surface** to see the outward motion without the foam shading.
Rewind to replay the change. Editing **Vitesse** after rewinding replaces
later speed changes. Selecting a preset loads its own speed history.

**Crêtes** pauses on wind-driven waves at 16 m/s. **Sans brume** removes
atmospheric attenuation independently of water clarity.

| View | What to inspect |
| --- | --- |
| **Surface** | Two-metre material grid and lighting from the displaced geometry |
| **Déferlement** | Breaking crests and recently entrained air around the launch |
| **Écume** | New patches and older fragments after drainage, before lighting |
| **Fond** | Same shelf viewed directly, without refraction or water absorption |

The boat and droplets appear only in **Rendu**. This keeps changes in the
diagnostic views attributable to the water.

## Sample the same sea on both runtimes

```rust
use this_3d::swell::{wake_height, Swell, SwellError};

fn main() -> Result<(), SwellError> {
    let sea = Swell::new(10.0, 0.42, 80.0, 1)?;
    let sample = sea.sample(1.0, -4.0, 2.0)?;
    println!("{:?} {:?}", sample.position, sample.normal);
    println!("{:?} {}", sea.foam(1.0, -4.0, 2.0)?, wake_height(0.7, 4.0, 7.0)?);
    Ok(())
}
```

```js
import {createSwell, wakeHeight} from '@this-rs/3d/swell';
const sea = createSwell({wind: 10, direction: 0.42, depth: 80, seed: 1});
const sample = sea.sample(1, -4, 2);
console.log(sample.position, sample.normal);
console.log(sea.foam(1, -4, 2), wakeHeight(0.7, 4, 7));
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

### Foam on moving water

`foam(x,z,time)` reconstructs the previous four seconds of motion at the
particle label. A recurrence advances 24 phases over 32 intervals of
0.125 s. The fractional rate of horizontal area loss drives production,
weighted by the largest compressive strain and downward acceleration in
units of gravity. Expansion alone produces no foam. The thresholds are
empirical. The result contains `source` in 1/s and two disjoint area
fractions, `fresh` and `residual`. Each interval transfers a quarter of the
fresh fraction to the residual pool, drains that pool by division by 1.16
and applies production to uncovered area. This bounded, finite history
gives the same answer when seeking backwards or skipping frames.

### Steady hull waves

`wakeHeight(crossTrack, aft, speed)` and `wake_height` return the additional
height in metres for a boat moving at constant speed U between 0 and
14 m/s. Measure both offsets from the hull centre, positive aft towards
the motor. The profile is symmetric across the track. It combines local
bow pressure, two inward pulses that close the hollow behind the transom,
divergent wave packets from the bow and stern and curved transverse crests.

The outer envelope starts at the deep-water Kelvin half-angle (about
19.5°) and narrows at high Froude number. Each divergent packet uses a
representative wave direction θ. With t = tan θ, the along-track wave
number is g√(1 + t²)/U² and the group ray has lateral slope t/(1 + 2t²).
The wave-number calculation floors U at 1.5 m/s to limit short waves.
The steady term vanishes at rest. The directions, pressure profiles and
damping are empirical. The shader evaluates the profile at displaced
horizontal positions and estimates its slope by centred differences.

### Free waves from speed changes

When speed changes from U to V, the old steady elevation minus the new
one becomes a free wave. At grid nodes near the hull this keeps the sum
continuous at the instant of the change. The correction tapers to zero
between 10 and 14 m across the course and between 16 and 26 m aft at
emission. More distant steady waves can still change immediately.

The solver uses a 2D Fourier transform of height and vertical velocity,
stored together as `h − i hₜ/ω` in spectral form. A steady profile moving
at U gives `hₜ = U ∂h/∂d`, where d increases aft. The solver limits the
ratio `k_d U / ω` to [−1, 1] and omits the velocity term at zero and the
axial Nyquist frequency. Each mode advances by `ω Δt − k_d Δs`, with
`ω² = 9.81 |k|` for deep water and Δs the distance travelled. This lets
different wavelengths spread at different speeds as the grid follows
the boat. Shallow-water refraction and nonlinear breaking are omitted.

The empirical amplitude multiplier per interval is
`exp(−(0.38 + 0.024 |k|²) Δt − 0.094 Δs)`. To limit periodic echoes,
contributions from before an uninterrupted interval fade out over
4.5–6 seconds or 24–34 metres, whichever comes first. Further speed
changes start new intervals. Duplicate speeds leave the clock alone.

In JavaScript, call `createRelease()` from `@this-rs/3d/swell` once, then
`map.update(time, boatCourse)` at each desired time. In Rust, pass
`time`, `&course`, a mutable slice of `release::SCRATCH` f64 values and a
mutable slice of `release::LEN` f32 values to `swell::release::release`.
The result is a flag indicating an active interval. An inactive interval
clears the output. The signed correction in metres is available in
`map.data` or the Rust output slice. Both use a 128 × 256 row-major grid
with node (i, j) at ((i − 64)/4, (j − 64)/4) metres across and aft.

### Propeller wash and speed history

Rust and JavaScript reconstruct up to 5.5 seconds of the boat's
passage from its speed log. They emit parcels along the lower edges of the
hull and in the propeller jet at 40 Hz, splitting each 25 ms interval at
any speed changes. Emission strength depends on distance travelled within
each interval. Even a short burst between two ticks contributes to the
trail. The boat stops injecting air at or below 0.72 m/s.

Each parcel spreads, slows and loses air as it ages. A 16 × 24 m map
around the launch stores recent production, fresh foam, submerged bubbles
and vertical displacement. The last channel lifts or lowers the surface
mesh. The other channels control film coverage and light scattering.
Submerged bubbles can persist after the white patches disperse. The trail
fades near the map edges, which can truncate it before its lifetime ends.

In Rust, `swell::trail::cruise(time, &course)` takes a slice of
`(time, speed)` pairs and returns speed and integrated distance.
`trail::dimensions(high)` gives the width and height in texels.
Pass two caller-owned buffers of exactly `width * height * 4` elements
to `trail::wash(time, &course, high, &mut cells, &mut rgba)`. The first
holds f32 scratch values and the second the packed u8 output. In JavaScript,
`createTrail(high)` from `@this-rs/3d/swell` allocates reusable storage.
Call `trail.update(time, boatSpeed, boatCourse)` to overwrite `trail.data`.
Both return whether an active emission occurred in the local history.
Rows run from 4 m forward to 20 m aft, with columns spanning −8 to +8 m.
Read lift in metres as `(alphaByte - 128) * 0.53 / 255` before edge fading.

The boat follows a straight course. Four support points sample the
incident sea at three times over the last 0.18 s for heave, pitch and roll.
The WebGL spray shader uses 60 Hz samples of speed and distance to track
airborne droplets for up to 0.54 s. The model prescribes speed
and approximates turbulence. It does not resolve propeller blades,
conserve entrained air mass or couple forces back into the hull motion.

For display, each droplet covers an ellipse aligned with its projected
velocity relative to the tracking camera. A 1/200 s exposure and a
1.5 pixel sampling footprint spread its opacity over the projected area.
The screen path is capped at six pixels and the point at 19 pixels.
This estimate assumes fixed camera orientation during the exposure.
Opacity rises over the first 12 ms of flight. The envelope is normalised
to preserve its time integral before projection and compositing. The
launch schedule, seed and both motor pulses each use their own phase,
so a long seek needs no previous frame and leaves airborne drops intact.

The renderer skips the spray pass when no speed sample in the droplet
history can launch spray and the sum of wave acceleration amplitudes
is below 0.21 g. This bound leaves a margin below the 0.22 g production
threshold. The residual wash is drawn independently.

## Draw the view

```js
import * as THREE from 'three';
import {createOceanView} from '@this-rs/3d/ocean';

const renderer = new THREE.WebGLRenderer({canvas, antialias: true});
renderer.setSize(1280, 720, false);
const view = createOceanView({renderer, quality: 'high'});
view.render({time: 2, wind: 10, weather: 'sunset', mode: 'beauty'});
// Same settings as the Hauts-fonds button.
view.render({time: 4.7, wind: 3, weather: 'day', pitch: -0.39, clarity: 1});
// Cruise at 7 m/s until 2 s, stop, then inspect the residual wash.
const boatCourse = [{time: 0, speed: 7}, {time: 2, speed: 0}];
view.render({time: 2.4, wind: 0, weather: 'day', pitch: -0.23, cameraHeight: 3.38,
  boat: true, boatCourse, clarity: 0.62, atmosphere: 0});
// Dispose once the last frame has been rendered.
view.dispose();
renderer.dispose();
```

The viewer owns its scene and perspective camera. Supply a renderer with
its full canvas viewport and default colour management. `cameraHeight` sets
the base height in metres from 2 to 12, default 2.7. Strong winds raise it
further. Set `boat: true` to enable the launch. Use `boatOrbit` in radians
to move around it. Yaw is relative to that view. Pass the same `boatCourse`
when sampling different times, including during reverse playback.

- `boatSpeed` sets constant speed, default 7 m/s. An optional `boatCourse`
  overrides it. Each log entry supplies a time in seconds and a speed in
  m/s, held until the next entry. Times must start at zero and increase
  strictly up to 10⁷ seconds. Speeds must lie between 0 and 14 m/s.
- The initial speed also applies before time zero. Set it to zero for a
  stationary start. A nonzero initial speed gives a developed wake in the
  first frame.
- The renderer integrates speed to move the waves, shelf and surface
  detail relative to the camera. In the example the boat has travelled
  14 m at both 2 and 2.4 seconds. `boatDistance` overrides the integrated
  distance in metres. The speed log still determines the local wash.

The sky and the terrain are cached separately. Each azimuth of the polar
height field has three independent horizons, covering 150–530 m,
530–1450 m and 1450–11000 m. Each visible point carries its normal, range,
sky visibility and the elevation of terrain blocking sunlight. Conifers
grow in stands on the two nearer layers, with their height limited near
the shore and bare rock on steep faces. The projected branches are
depth-tested against those faces when building the atlas. Snow cover on
distant ridges depends on altitude and slope. All three details share the
same illumination and visibility in the direct and reflected views. Changing
weather or `atmosphere` (0 to 1) rebuilds the lighting, as does a restored
WebGL context. A camera move reuses it.

Rays from the eye, the hull and each displaced water fragment intersect
vertical cylinders centred on the bay. Two inverse-range lookups per layer
refine the azimuth and elevation, with the closest layer first. The lookup
uses 8 × 8 blocks of the original range map. Two sweeps bound its gradient
so a small translation cannot alternate between the two sides of a cliff.
The colour, coverage and lighting retain their own resolution. This trades
some local depth accuracy for stable silhouettes in motion. For flat
water, a crest at height *H* and range *R* seen from height *h* has
elevation atan((H − h)/R). Its reflection has elevation −atan((H + h)/R).
Both meet at the foot of the cliff when H = 0. Land in front of the water
occludes the wave grid. Unresolved slopes control reflection filtering.
A ray directed back into a wave gets an approximate second bounce from
the mean surface.

Each layer stores a single visible face per angular sample. A large
sideways displacement can expose missing detail behind a headland. The
local bay follows the first 32 m of travel exactly, then recentres smoothly
to limit the track offset to 64 m. Orbit motion remains independent.
There are no collisions between the waves and the coast.

The Fresnel equations divide light between reflection and transmission.
Refracted eye rays intersect a 1024 × 1024 half-float map of sand, ledges,
stones and deep water. The central 12 m have 2.34 cm sample spacing.
Oblique rock spurs and channels vary depth across the shelf. Sediment
darkens in the channels. Slabs and cobbles cluster on the shallower spurs.
Farther out, spacing increases continuously. Rays advance according to
clearance, local slope and grid boundaries near rocks, then refine the first detected
crossing. Small features and grazing hits can still be missed. The shelf
shapes the optics while the wave dispersion uses a uniform depth of 80 m.

`clarity` ranges from 0 to 1, default 0.82. Extinction depends on wavelength,
turbidity and distance. Direct sunlight and diffuse skylight attenuate on
different paths to the bed. The return path ends at the displaced water
surface. Only this last segment adds scattered water light to the eye.
Direct solar irradiance includes the ratio of the incidence and refraction
cosines. Wind deforms the interface. Underwater detail uses the base level of
the height map at every wind speed. In daylight the renderer projects a grid
of sunlight rays through the wave normals. Three depth updates estimate
each intersection with the shelf. The ratio of incoming to projected area
gives approximate light concentration. Overlapping beams add together.
Changing only the viewing direction at fixed time, wind, location,
course and sky reuses the projection. Orbiting the boat moves the camera
and requires a new projection. The other skies and minimum clarity use
mean light.

## Quality and cost

The mesh has closely spaced rings near the camera and grows exponentially
towards the horizon. A cropped index buffer omits strips outside the
horizontal field of view, allowing for the maximum orbital displacement
on either side. Distant rings filter unresolved short waves. The
vertex shader reconstructs the foam state at the surviving frequencies.
A periodic cell atlas supplies bubble borders and gaps in torn films.
Coarse eddies distort the film while small pores stay anchored to water
coordinates. Active sources produce thicker patches. A second sample
2 cm towards the sun estimates how much a nearby fold shades the film.
For each repeating ripple and foam layer the host projects the camera
offset and wind drift in double precision, then removes whole texture
turns. The shader adds the local coordinates. The caustic pass uses the
same ripple phases as the reflection shader.
This changes shading without adding mesh vertices or initiating breaking.

| Setting | Angular × radial segments | Sky atlas | Max cloud samples per ray | Caustics map | Wash map |
| --- | ---: | ---: | ---: | ---: | ---: |
| high | 236 × 272 | 3072 × 768 | 48 | 320 × 320 | 256 × 384 |
| low | 180 × 184 | 1536 × 384 | 24 | 192 × 192 | 160 × 240 |

Both settings share the 3072 × 1920 RGBA8 coast data layout. The lit coast
uses a mipmapped RGBA8 target of 3072 × 960 at high quality and 1536 × 480
at low quality. These two textures total about 37.5 MiB and 26.25 MiB
respectively. The extra lighting pass runs only when the sky is rebuilt.

Both settings use the same emission times and history length. Enabling
the boat adds a CPU pass to rebuild the wash map and upload it whenever
the time or speed history changes. Paused camera moves reuse the same
map. Variable speed adds a 128 × 256 R32F texture. The vertex shader
interpolates height and slope from the same 16 texels with Catmull–Rom
weights. JavaScript caches the spectrum at the last speed change, so
frames between changes require one inverse transform. Rewinding across
changes rebuilds the relevant history. Rust replays it on each call.

In **Rendu**, the opaque boat geometry also casts shadows through a
local 384 × 384 depth map. A second camera sees the launch from below the
mean waterline for reflections, at 384 × 384 or 192 × 192. The shader
starts with a vertical plane through the boat, then corrects the sampled
position using the depth of the reflected hull. It cannot reveal surfaces
hidden from the mirror camera. Steep crests can still distort the reflection.

Before looking for the seabed, a transmitted ray tests the immersed hull.
A 257 × 129 R16F map (about 65 KiB) stores half-beam along the keel and
height, sampled from the same triangulated hull sections as the visible
mesh. The inverse pose includes pitch and roll. A sphere and a box reject
distant rays before sampling. The short intersection search can miss a
grazing contact. The outboard and fittings are outside this model.
The launch and wash resources are allocated on demand and released by
`view.dispose()`.

The studio selects low quality at startup for a canvas narrower than 600
CSS pixels. During playback it adapts the drawing resolution to frame
times. Pausing or saving restores the full resolution within a budget of
2.3 million pixels and a maximum pixel ratio of 1.8. Hosts calling
`createOceanView` directly control the drawing buffer size themselves.

## Visual references

These photographs informed the shape of the wake, the gaps between foam
patches and the distribution of airborne droplets. The studio generates
its own textures and geometry. No photographs are bundled.

- Ryan Hodnett, [Wake in Ulvik, Norway](https://commons.wikimedia.org/wiki/File:Wake_-_Ulvik,_Norway_2021-07-26.jpg), CC BY-SA 4.0
- Ermell, [Motorboat on the Main–Danube Canal in Bamberg](https://commons.wikimedia.org/wiki/File:Bamberg_MD_Kanal_Sportboot-20210603-RM-154723.jpg), CC BY-SA 4.0
- Acabashi, [Stern wake and propeller wash on the Thames at Wapping](https://commons.wikimedia.org/wiki/File:Stern_wake_Backwash_propeller_wash_River_Thames_at_Wapping_London_England.jpg), CC BY-SA 4.0
- Andrew Cattoir / National Park Service, [Wakesurfing on Lake Mead](https://commons.wikimedia.org/wiki/File:Wakesurfing_on_Lake_Mead_%283a7f8969-34d8-43ef-98a9-1a68ee2ff793%29.jpg), public domain
- Edmont, [Fjordn surface wave boat](https://commons.wikimedia.org/wiki/File:Fjordn_surface_wave_boat.jpg), CC BY-SA 3.0
- Alice Mourou, [Foamy ocean](https://commons.wikimedia.org/wiki/File:Foamy_ocean_%28Unsplash%29.jpg), CC0
- Gugalcrom123, [Crashing wave](https://commons.wikimedia.org/wiki/File:Crashing_wave.jpg), CC BY 4.0

## Verification

Run the following from the repository root.

```sh
cargo test --locked --test swell
node --test web/test/swell.test.mjs web/test/sea-trail.test.mjs web/test/sea-release.test.mjs web/test/sea-shelf.test.mjs web/test/sea-coast.test.mjs
node scripts/check-swell-parity.mjs
node web/scripts/ocean-studio-browser.mjs
```

The parity check compares Rust and JavaScript binary64 results for the
wave spectrum, surface samples, wind-driven foam state and steady hull
profile. It also checks the integrated speed log and compares each byte of
the four-channel wash maps at both resolutions, including the initial
cruise, a 19 ms impulse, a stop and the upper time limit. It compares all
360,448 binary32 heights in eleven release maps byte for byte. Node tests
independently project the surface onto four transverse Fourier modes and
check their phase and damping against the deep-water formula. They also
cover short bursts, displacement through speed changes, drainage,
deterministic seeks and edits to an existing course.

The browser test reads the production vertex shader back into a
floating-point target. It compares near-ring positions, normals,
horizontal area and wind-driven foam fractions against JavaScript to
10⁻⁴ and production rate to 10⁻³. At six speeds in calm water a second
probe checks the steady wake to 10⁻⁴ m after subtracting the wash
displacement. It checks that displacement separately against bilinear
sampling of the wash map to 0.003 m. One second after a stop it compares
the residual wave with bicubic CPU interpolation to 10⁻⁴ m. It also checks
that the surface returns to rest. These tolerances measure agreement
between implementations. They do not measure error against a real hull.

Eight more GPU rays target known points at two camera heights, across
lateral offsets and via flat and inclined facets. Their atlas coordinates
must agree within 0.00008 rad and their horizontal distances within 3 mm.
A red test wall 205 m away checks both crest positions and continuity at
the waterline in the final pixels. The projection tolerance applies to the
analytical cylinder intersection, separate from the sampled terrain.
A further GPU check follows a difficult cliff bearing over 10 cm of
boat travel, where a previous lookup could jump between rock faces.
The midship test checks one underwater intersection to 1 cm and a miss
in the opposite direction. The sunset test measures a 72-pixel strip
at the waterline and rejects a bright seam relative to neighbouring rows.
Node tests check for both a shallow spur and an open channel across several
adjacent bearings.

Pixel checks cover projected light, clarity, atmosphere, wind-driven foam,
motor start and stop, airborne spray, camera orbit, residual wash and replay.
The browser test shifts the viewport by one pixel and reads back the spray
alone. The sum of absolute alpha differences after alignment must stay
within 0.5% of the original total alpha. The same limit applies across
the 540 s seed period and the former 4096 s clock reset, using times
one microsecond either side. Full-frame checks cover the clock reset
and the former 8192 m distance wrap. The test also checks resource
teardown, offline operation and PNG export.
