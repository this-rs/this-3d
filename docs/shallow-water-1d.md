# Experimental shallow-water solver

`@this-rs/3d/shallow-water` is a standalone, headless solver for one
periodic, unit-width, flat-bed channel. It advances the conservative
one-dimensional Saint-Venant equations for cell-average depth `h` (m)
and discharge per unit width `q = h u` (m²/s), with flux
`[q, q²/h + g h²/2]`. Unlike the prescribed-fluid sampler, this
computes an evolving free surface and flow. Neither module couples
the water back to the rigid-body world.

```js
import { createShallowWater1D } from '@this-rs/3d/shallow-water';

const channel = createShallowWater1D({
  cellWidth: 0.1,
  depth: Array.from({length: 80}, (_, i) => i < 40 ? 2 : 1),
});
channel.advance(1 / 60);
const { time, depth, discharge } = channel.state();
```

The host supplies time increments. First-order finite volumes use local
Lax–Friedrichs (Rusanov) face fluxes and substep at global CFL ≤ 0.45
using the local wave speeds `|u| + sqrt(g h)`. Each face shares one
flux between its two neighboring cells, so periodic volume and integrated
discharge are conserved up to floating-point rounding. Do not expect
bitwise equality for different subdivisions of the same interval. Both
arrays returned by `state()` are detached copies.

A call either completes or leaves the previous state and clock intact.
Limits include 3–4096 cells, cell width 0.001–10,000 m, gravity
0.001–100 m/s², depth 10⁻⁶–10⁴ m, speed ≤ 1,000 m/s, and 256
internal steps per call. Split a large duration in the host if it hits
that budget. The solver rejects a state outside those bounds rather
than clipping or inventing water.

## Verification and limits

- Uniform moving water is stationary in the grid variables. A wet/wet
  discontinuity evolves in both directions and conserves periodic volume
  and integrated discharge to within 10⁻¹² in the test fixture.
- A smooth nonlinear simple wave is compared with its analytic
  characteristic solution before shock formation. At 0.5 s, the
  mean absolute cell depth error drops from 7.98 mm (32 cells)
  to 1.68 mm (128 cells); discharge error drops from 0.02496 to
  0.00520 m²/s. Those numbers describe this fixture, not a general
  accuracy guarantee.
- The model is vertically averaged and deliberately diffusive. There
  is no dry front, bathymetry, viscosity, wall boundary, 2D flow,
  turbulent or 3D fluid dynamics, pressure on rigid bodies, or
  engineering certification. Treat it as one numerical baseline, not
  a replacement for the separate buoyancy module or a coupled solver.
