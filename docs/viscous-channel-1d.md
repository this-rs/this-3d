# Experimental parallel-plate viscous channel

`@this-rs/3d/viscous-channel` solves transverse momentum diffusion for
fully developed, unidirectional flow between two infinite stationary plates:
`∂u/∂t = ν ∂²u/∂y² + a`, with `u(0)=u(gap)=0`.
Here `u` is streamwise velocity (m/s), `ν` is **kinematic** viscosity
(m²/s), and `a` is constant streamwise acceleration (m/s²).
For a constant imposed pressure gradient and density, supply
`a = -(1/ρ) dp/dx`; the solver does not compute pressure. The model
is the reduced [plane Poiseuille problem](https://live.ocw.mit.edu/courses/8-09-classical-mechanics-iii-fall-2014/3bfed6897483f5c55bf615ed583af603_MIT8_09F14_Chapter_6.pdf#page=28).

```js
import { createViscousChannel1D } from '@this-rs/3d/viscous-channel';

const channel = createViscousChannel1D({
  gap: 1, kinematicViscosity: 0.2, acceleration: 0.8, intervals: 32,
});
for (let i = 0; i < 80; i++) channel.advance(0.1);
const { time, spacing, velocity } = channel.state();
// Each node is at y = i * spacing; the middle node approaches 0.5 m/s.
```

The gap is in metres. The uniform grid has `intervals + 1` nodes
including both walls, which are kept at zero exactly. If you provide
`initialVelocity`, it must include those zero wall entries; otherwise
the solver starts at rest. The solver copies the input and returns
detached velocity arrays.

The host passes simulated seconds to `advance`. Explicit Euler and
centered second differences use equal internal steps with
`ν Δt / Δy² ≤ 0.45` (up to floating-point rounding), so source-free
diffusion is stable for the modeled equation. One call commits the
whole interval or leaves the prior state unchanged. Limits: 2–4096
intervals, 10⁻⁴–1000 m gap, 10⁻⁹–10 m²/s viscosity,
|acceleration| ≤ 1000 m/s², |velocity| ≤ 10⁶ m/s, 10⁻⁹–60 s per call,
and at most 256 internal steps per call. Split a longer or stiffer
interval at the host; these are numerical bounds, not a physical
regime certification.

## Verification and limits

- An exact one-step stencil test checks both diffusion and forcing.
- The driven channel starts at rest and approaches the analytic
  steady Poiseuille parabola. At 8 s, max nodal speed error is
  7.0×10⁻⁸ m/s; trapezoidal volume flux per unit width is
  0.333008 m²/s versus the analytic 1/3 m²/s.
- An unforced two-mode Fourier transient is compared with known
  sine-mode decay at 0.4 s. Refining 12 → 24 → 48 intervals and
  reducing time steps with squared spacing yields max errors of
  2.06×10⁻³, 5.19×10⁻⁴, and 1.31×10⁻⁴ m/s in this fixture.

This solver is independent of the shallow-water and rigid-world
modules. It does not model 2D/3D CFD, advection, inlet or outlet
physics, moving interfaces, turbulence, arbitrary geometry, or
fluid forces on bodies.

See the [inclined film witness](../web/examples/inclined-film/README.md)
for a fixed-depth, shear-free interface obtained by reflection and
verified against independent transient and steady solutions.
