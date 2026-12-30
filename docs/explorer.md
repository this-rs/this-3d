# Embed Nadir

Give the container a width and height. Serve the package tree with its
example assets and import map intact, or set `url` to a standalone copy
of the [Nadir player](../web/examples/descent/README.md).

```js
import {createExplorer} from '@this-rs/3d/explorer';

const world = createExplorer(document.querySelector('#planet'), {
  lat: 46.5, lon: 7.9, view: 'orbit', title: 'Alpine terrain'
});
world.navigate({view: 'flight', progress: .25});
world.navigate({view: 'ground'});
```

By default the player opens at 0° north, 0° east in orbit. Latitude and
longitude are degrees in [−90, 90] and [−180, 180]. Positive values point
north and east. A relative `url` resolves against the host document.

`navigate` changes the URL fragment in the same `world.frame`. Missing
fields keep their last requested values. Commands issued before the frame
loads are combined into one destination. Call `world.destroy()` to remove
that frame and its player.

## Retarget during a descent

Use `view: 'flight'` for a paused approach. `progress` defaults to 0.25
and ranges from 0.00000001 to 0.99999999. The endpoints have their own
views, `orbit` and `ground`. A secondary-button drag with the wheel keeps
the pointer captured. Escape cancels the current grab. Each chart transition
retains the active canvas, its context and the requested zoom.

Hosts with their own lens can use `panLanding(offset, input)` from the same
entry. Supply the previous east/south offset in metres (initially `{}`),
the pixel delta `dx, dy`, CSS viewport height `height`, `focal` equal to
cotangent of half the vertical field of view, and `radius` and `clearance`
in metres. Optional `yaw, pitch` are radians. The result gives the new
`x, z` offset and the `up` component for the stereographic direction.
The offset stays in the current chart until the host rebases it.

## Address a region without opening a renderer

```js
import {planetCell} from '@this-rs/3d/explorer';

const anchor = {lat: 4, lon: 122};
const region = planetCell(anchor, 10);
const block = planetCell(anchor, 18);
```

The two stereographic charts match the forest planting coordinates. Level 0
contains one square per chart. Level 25 has a pitch of one projected metre.
Ground distances vary with latitude and longitude. Each child belongs to
the parent at half its column and row, rounded down, on the same chart.
At the common rim the front chart owns the point. Both ways of writing
the antimeridian and all longitudes at a pole give one key.

Use the anchor of a feature and a fixed ownership level for saved changes.
The camera can choose a coarser tile for visibility without renaming that
feature. A key such as `nadir/1/front/15/16384/16384` identifies an area.
Several objects can share the area, so include a world seed, layer, generator
version and stable local object ID when persisting a change.

For future settlements and habitats, this-3d can sample slope, runoff and
climate for a region before subdividing it into parcels. A road crossing
two regions needs one owner and a shared boundary endpoint. Project that
endpoint into each local frame, including across the chart rim. This-game
can stream the visible cells, instantiate nearby colliders and reapply
player edits. The current API only provides addressing. City generation
and ecosystem history remain future work.

## The Moon, light and water

The headless sky accepts the unwrapped game day (starting at 1) and
the apparent solar hour at the reference meridian. A year is 365 days.
No wall clock or network is involved.

```js
import {lunarSky, observerFrame} from '@this-rs/3d/lunar-sky';
import {lightSpectrum} from '@this-rs/3d/light-spectrum';
import {planets, stars, equatorialFrame} from '@this-rs/3d/celestial';

const basis = observerFrame(-50, -75);  // 50° S, 75° W
const sky = lunarSky(1, 5.25, basis);   // 00:15 local solar time
const axes = equatorialFrame(1, 5.25, basis);
console.log(stars[0].name, planets(1, 5.25)[0].name, axes);
console.log(lightSpectrum(sky).lunarTint);
console.log(sky.moon, sky.fraction, sky.waxing, sky.moonlight);
console.log(sky.tide.east, sky.tide.south);  // m/s²
```

An optional third argument holds the three columns of a local orthonormal
basis (east, up, south) in planet coordinates. An optional fourth argument
keeps a precomputed global Sun direction, as in the landscape with its
baked shadows. The two unit vectors point towards the bodies. The Moon's
position in km, measured from the planet's centre, also lets an orbital
camera account for its own parallax.

The 8,834 stars and the seven planets share a J2000 equatorial frame.
Multiply their direction vectors by the column-major `equatorialFrame`
to get local directions. Sidereal rotation follows the Sun's right
ascension and the local solar hour angle. Stellar positions are fixed
in J2000, ignoring proper motion, precession and refraction. The planets
move relative to the stars. Their geocentric positions use the
[JPL approximate orbital elements](https://ssd.jpl.nasa.gov/planets/approx_pos.html).
Day 1 at noon maps to J2000 for the planets and each game year to a Julian
year. After 2050 only the mean longitudes advance. The simulation does
not predict the sky on a particular civil date.

`@this-rs/3d/night-sky` supplies Three.js uniforms and GLSL for WebGL 2.
Call `createNightSky()`, update with the same day, hour and basis, and
dispose the texture with the scene. The atlas and software renderer use
visual magnitudes compressed for display. Colours use B−V indices.
The catalogue adapts the [HYG Database v4.1 by David Nash / Astronexus](https://github.com/astronexus/HYG-Database/blob/main/hyg/CURRENT/hygdata_v41.csv).
It excludes the Sun and stars with V ≥ 6.5, sorts by brightness and
quantises positions, magnitudes and colour indices. The adapted catalogue
is [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Preserve its attribution and licence when distributing a build.

`lightSpectrum` integrates 41 samples from 380 to 780 nm against an
approximation to the CIE 1931 observer. It combines a 5,772 K solar
spectrum, lunar surface reflectance and clear air with Rayleigh,
aerosol and ozone extinction. It returns relative linear sRGB colours.
Sky scattering and the eye's adaptation at night are approximations.

The starting lunar configuration is fictional. At day 1 the Moon is near full
and at perigee. Kepler's equation gives the distance along an eccentric
orbit (mean 384,400 km, eccentricity 0.0549, anomalistic month 27.55455
days). The mean synodic period is 29.53059 days. The plane is inclined
by 5.145° to the ecliptic. Its ascending node starts at 9.5° and regresses
in 18.6 years. These choices give Nadir eclipse seasons, without tying
a saved game to any civil date.

- `phase` counts turns from new Moon. The first quarter is 0.25, full
  Moon 0.5 and the last quarter 0.75. `fraction` measures the visible
  sunlit area, even during an eclipse.
- `moonlight` models reflected sunlight with the visual magnitude
  phase law of Krisciunas and Schaefer (1991),
  inverse square falloff for both distances, local extinction and
  `lunarTransmission`. A full Moon overhead at mean lunar and solar
  distances in unobstructed sunlight gives 1. The renderers
  amplify this at night for visibility. Clouds and local shadows are
  presentation effects. The Sun's terrain shadow map does not model
  directional shadows cast by the Moon.
- `solarEclipse` measures local solar disc coverage. The cone of Earth's
  shadow determines `lunarEclipse` for every observer. Both range from
  0 to 1. The latter counts only the umbra. `lunarTransmission` is the
  mean fraction of direct sunlight reaching the Moon across its disc.
  It falls below 1 as soon as the penumbra arrives and reaches 0 in
  totality. WebGL and Canvas resolve the moving shadow on the Moon.
  The residual red glow from Earth's atmosphere, the lunar surface and
  the solar corona are stylised. The globe uses a smooth approximation
  to the penumbra.
- `tide.height` is the potential of the lunar and solar tides divided by
  gravity, expressed as equilibrium sea level in metres. The horizontal
  acceleration is its surface gradient times gravity. The two forces
  reinforce at new and full Moon regardless of sunlight or eclipse.
  The lake and shore solvers use the acceleration and conserve volume.
  In a closed basin the free surface approaches the equilibrium slope.
  The lake solver can rest there until a disturbance or forcing change.
  Tidal forcing scales as mass divided by distance cubed. Even at close
  approach Venus contributes less than 0.01% of the mean lunar forcing
  and Jupiter less than 0.001%. Only the Sun and Moon drive the tide.

The local water balance also receives runoff and precipitation from the
independent `catchment` and `hydrometeors` modules. See the [player
notes](../web/examples/descent/README.md) for the weather and hail
experiments, the shared lunar fragment shader and checks of both renderers.

## Local application build

Applications that require same-origin workers can build Nadir into their own
static asset directory. Use the same checkout as the rest of the engine.
Compile the terrain once with `bash wasm/build.sh --planet /tmp/planet.wasm`.
Run the following from the engine root with the web dependencies installed.

```js
import {build} from 'esbuild';
import {buildExplorer} from './web/examples/descent/build-player.mjs';
await buildExplorer({build, outdir: 'dist/nadir', planet: '/tmp/planet.wasm'});
```

Serve the directory intact and pass `url: './nadir/index.html'` to
`createExplorer`. This build loads the worker and the four local surface
maps from sibling files. Both scripts carry the same validated Rust kernel.
The host can pass esbuild `plugins` to resolve Three from its own installation.
A WebGL 2 hardware context is required. Neither the worker nor the player
streams frames from a server. An app that restricts scripts to its own
origin must also allow WASM compilation for the Rust kernel.
