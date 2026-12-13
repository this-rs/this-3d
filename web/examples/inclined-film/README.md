# Inclined viscous film witness

This is a fixed-thickness laminar Newtonian film on an infinite tilted
plane, uniform in both along-plane directions. From rest, gravity drives
longitudinal speed (u) across the layer:

    ∂u/∂t = ν ∂²u/∂y² + g sin(θ)
    u(0)=0, ∂u/∂y(h)=0

The first condition is no-slip at the wall; the second is zero shear at
the flat interface. Reflect the solution into a no-slip channel of gap
(2h), then take its lower half. This uses the existing bounded
`createViscousChannel1D` time stepper, with no change to engine API or
checkpoint production. Inputs are metres, seconds, m²/s for kinematic
viscosity, m/s² for gravity, and radians for signed slope. Discharge is
per metre of width (m²/s), by trapezoidal integration.

The tests use two independent solutions: the steady parabola
(u(y)=g\sin(θ)(hy-y²/2)/ν), with discharge (g\sin(θ)h³/(3ν)),
and transient half-integer sine modes. For (h=0.15) m,
(ν=0.03) m²/s and (θ=0.2) rad, their max speed errors at 0.12 s
with 12, 24 and 48 intervals are respectively
0.000329, 0.0000980 and 0.0000262 m/s.
At 7 s the measured surface speed is 0.73085 m/s; discharge is
0.073054 versus the steady 0.073085 m²/s. Zero gravity and zero tilt
stay exactly still; reversing tilt reverses the profile.

Run from repository root:

```sh
node --test web/test/inclined-film.test.mjs web/test/viscous-channel.test.mjs
```

This qualifies the tangential boundary condition and gravity/viscosity
balance on one fixed layer. It does not evolve surface height, select
laminar regimes, model capillarity/wetting, interact with obstacles or
provide arbitrary-surface or turbulent simulation.
