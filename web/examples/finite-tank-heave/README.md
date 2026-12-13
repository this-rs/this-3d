# Finite-tank hydrostatic heave

This standalone experiment advances a spherical body free to move vertically.
The horizontal liquid surface is assumed flat and in immediate hydrostatic
equilibrium. The cross-section of the tank is constant, strictly greater than
the maximum cross-section of the sphere. The sphere remains partially
immersed, aligned on a frictionless vertical guide, with no free fall into
the water. This is a reduced heave model, not the existing shallow-water
moving-bed models: a floating surface body displaces water and receives an
**upward** force. It is not a World or public package integration, and does
not represent waves, added mass, contact, drag, flow or dynamic pressures.

```sh
node web/examples/finite-tank-heave/run.mjs
node --test web/test/finite-tank-heave.test.mjs
```

With radius `r`, immersed cap height `s`, tank area `A`, and fixed water
volume `V₀`, the excluded volume is `V(s) = πs²(r−s/3)`. The surface and
sphere centre are `H = (V₀+V)/A` and `y = H−s+r`. The fluid reaction is
`ρgV(s)` upward and the body's weight is `mg` downward. No source adds
water. The admissible interval keeps both water above the floor and
`dy/ds = V′/A−1 < 0`.

The ideal gravitational energy of the liquid above its sphere-free datum is
`ρg[∫₀ˢ V(σ)dσ − V(s)²/(2A)]`, whose negative centre derivative is the
buoyancy. The step uses its discrete gradient for mean buoyancy. Cubic and
quadratic averages compute the cap work and the centre stroke without
subtracting almost identical endpoint heights. A bounded scalar solve pairs
this force with the average velocity. Before publication the two participant
changes must match opposite work, with an explicit finite precision gate.
The number reported is the energy residual of this reduced system, not a
claim that numerical CFD or physical buoyancy is exactly conservative.

A late work-cap rejection preserves time, body, water and the accepted ledger,
as does leaving the immersion or speed envelope. Trusted JSON checkpoints
bind the configuration and validate the ideal energy ledger; only same-build
and same-settings replay is tested. No automatic fallback or clamping.

## Independent qualification

- A volume-density equilibrium gives zero motion. A separate numerical integral
  over horizontal circular sections reconstructs water volume independently of
  the cap polynomial.
- Near the equilibrium the analytic stiffness is `ρg V′/(1−V′/A)`. At 120 Hz
  and a 0.25 mm immersion perturbation, measured vs linearized periods are
  **0.455785 vs 0.455283 s** for a 0.45 m² tank, and
  **0.682084 vs 0.681749 s** for a 25 m² tank (nearly fixed surface).
  The initial 60 Hz check missed the 2 ms gate by approximately 0.13 µs for
  the small tank; the test uses temporal refinement instead of widening it.
- A 240-step 60 Hz demo at the larger 10 mm initial immersion disturbance
  moves the surface through about **11.24 mm**. Maximum accumulated ideal
  energy drift is about **1.23×10⁻¹³ J** and per-step residual about
  **1.65×10⁻¹³ J** in the tested JavaScript runtime. These are fixture results
  and not error bounds for arbitrary tank geometry, fluids or timestep.
