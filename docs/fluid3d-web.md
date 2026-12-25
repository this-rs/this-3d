# Incompressible flow in WebAssembly and Three.js

The optional `@this-rs/3d/fluid3d` entry runs the Rust
[`fluid3d::Grid`](../src/fluid3d.rs) on the CPU in WebAssembly. A private
instance owns the face velocities, optional passive fraction and solver
workspace. Three.js can consume the fields through caller-owned buffers.
The motion and field modules remain independent.

## Build and use

Run `rustup target add wasm32-unknown-unknown` and `bash wasm/build.sh --fluid3d`
from the repository root. Serve the resulting `web/build/fluid3d.wasm` with
your application. Supply trusted bytes or a compiled `WebAssembly.Module`.
The module has no imports. Each instance reserves about 4.5 MiB for its
fixed arrays and supports up to 32,768 cells.

```js
import * as THREE from 'three';
import {createFluid3D} from '@this-rs/3d/fluid3d';

const wasm = await (await fetch('/build/fluid3d.wasm')).arrayBuffer();
const size = [32, 16, 16], [nx, ny, nz] = size, n = nx*ny*nz;
const flow = await createFluid3D(wasm, {
  size, spacing: 0.1, boundary: ['periodic', 'no-slip', 'free'],
  u: new Float64Array((nx+1)*ny*nz).fill(0.25),
  fraction: Float64Array.from({length: n}, (_, i) => Number(i % nx < 5)),
});
const volume = new THREE.Data3DTexture(new Float32Array(n), nx, ny, nz);
volume.format = THREE.RedFormat;
volume.type = THREE.FloatType;
const velocities = new THREE.BufferAttribute(new Float32Array(3*n), 3);

function tick() {
  const report = flow.advance(1/120, {viscosity: 0.001, maxVelocityCorrection: 1e-5});
  flow.copyFraction(volume.image.data);
  flow.copyCellVelocities(velocities.array);
  volume.needsUpdate = true;
  velocities.needsUpdate = true;
  return report;
}
```

Call `tick` on your simulation clock. Bind the volume to a `sampler3D` or
attach the attribute to geometry with one vertex per cell. Dispose of the
texture and geometry when finished. To inspect the raw staggered fields,
`state()` returns detached copies in double precision and the elapsed seconds.

## Grid and step contract

Each dimension is an integer from 3 to 4,096 within the total cell budget.
Spacing is in metres, uniform in all directions. X varies fastest. The arrays
below include both end planes. Omitting a velocity field initializes it to zero.

| Input | Extent | Meaning |
| --- | --- | --- |
| `u` | (nx + 1) × ny × nz | X face velocity, m/s |
| `v` | nx × (ny + 1) × nz | Y face velocity, m/s |
| `w` | nx × ny × (nz + 1) | Z face velocity, m/s |
| `fraction` | nx × ny × nz | Optional cell average from 0 to 1 |

A periodic axis requires equal normal velocities on its two end planes.
Stationary walls require zero normal velocities. The wall choices are
`free`, `no-slip`, `free/no-slip` and `no-slip/free` in low/high order.
The default is periodic on every axis. The velocity copy averages the
two neighbouring faces for each component at each cell centre.

An advance uses one explicit first-order momentum step followed by pressure
projection. The defaults are zero kinematic viscosity (m²/s), zero body
acceleration (m/s²), RMS divergence tolerance 1e-8 per second, at most
500 solver iterations and maximum Courant number 1. An unstable step or
failed solve throws and preserves the clock and fields. Reduce the step
duration or adjust the solver budget before retrying.

With a fraction, the host must set a nonnegative `maxVelocityCorrection`
in m/s. The Rust [shared-flux step](../src/fluid3d/flux.rs) adjusts the
projected velocities to balance flux locally, then transports the fraction.
The report gives solver iterations, both RMS divergences and the largest
correction. The cap bounds absolute velocity changes. It provides no bound
on relative energy error. The grid remains filled with constant-density
fluid. The fraction is passive and supplies no interface pressure or rigid
body forces.

## Verification

Run the following after building the module and installing web dependencies.

```sh
node --test web/test/fluid3d.test.mjs
node scripts/check-fluid3d-parity.mjs
node scripts/check-fluid3d-parity.mjs --browser
```

The native example supplies starting fields for four boundary combinations,
with and without fraction transport. The comparison checks 108,288 finite
binary64 values across 128 steps, including all velocities, fractions and
diagnostics. The browser check additionally runs the solver in Chromium,
uploads the fractions to Three.js and reads all 13,440 samples through a
WebGL2 shader. It checks the float32 conversion at every cell. Shading and
antialiasing are covered separately by the image comparisons.
