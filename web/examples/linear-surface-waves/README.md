# Linear free-surface gravity waves in a finite-depth tank

```sh
node web/examples/linear-surface-waves/run.mjs
node --test web/test/linear-surface-waves.test.mjs
```

This optional, dependency-free model evolves an actual surface elevation
`η(x,t)` and the surface velocity potential `φₛ(x,t)` for a periodic tank
of length `L`, width `W`, uniform reference depth `H`, and impermeable
bottom. Waves are long-crested (no transverse variation). The fluid is
inviscid and incompressible, the flow irrotational, the pressure perturbation
linearized, and surface tension absent. This is a linear gravity-wave solver,
not passive fraction transport. It is not the existing masked-pressure or
shallow-water path, and it cannot model wetting/drying, breaking, nonlinear
transfer, turbulence, arbitrary beds or coupling to an immersed body.

For each nonzero horizontal mode, `k = 2πm/L`. Solving Laplace's equation
with bottom no penetration gives the vertical potential shape
`Z(y)=cosh(k(y+H))/cosh(kH)`. At the reference surface, the kinematic
condition is `∂tη = k tanh(kH) φₛ`; pressure continuity gives
`∂tφₛ = -gη`. Thus `ω² = g k tanh(kH)`. The modal pair (`η`, `ωφₛ/g`)
rotates by `ωt`. Both coefficients are evaluated from the authored initial
state and the integer clock, without accumulating repeated rotation error.
No approximate shallow-water dispersion replaces the finite-depth relation.
See [MIT Ocean Engineering: Free-surface waves](https://web.mit.edu/fluids-modules/www/potential_flows/Lectures/lec20/lecture20.pdf).

The dimensions and outputs use SI units. The sample evaluates fields only
on the linear **reference slab** `-H ≤ y ≤ 0`. It returns velocity, potential,
elevation and `p' = ρgη Z(y)`. The linearized atmospheric condition is
`p'(0) - ρgη = 0`; `p'(0)` alone need not vanish. This calculation does
not sample the exact finite-amplitude moving boundary. Modal mean elevation
is fixed at zero so the liquid volume is `L W H`. Quadratic wave energy is
`ρgLW/4` times the sum of squared real modal elevation and scaled potential
coefficients (cosine and sine). This is an ideal linear-system diagnostic,
not measured conservation for a nonlinear fluid.

The public example accepts up to 16 distinct integer modes 1–64. Conservative
bounds on the initial amplitude sum and weighted slope sum limit the admitted
wave field to at most 5% of depth and 0.05 slope, respectively. Fixed timestep,
tank geometry, units and tick limits are finite, and a candidate elevation
limit or failed ideal energy check rejects without publishing a new tick.
Checkpoint binds same-configuration initial data and integer clock; the state
is reconstructed exactly in the same JavaScript runtime. No external
inputs, hash attestation, native/browser parity or package export.

Tests compare i) a standing wave at depths 0.12 m and 2 m (wavelength 4 m,
periods 3.708391 s and 1.603601 s), ii) a travelling wave with independent
hyperbolic pressure profile and finite-difference Laplace/Bernoulli residuals,
iii) physical-space volume and energy quadrature including actual velocities,
and iv) rejection, rest and exact same-build replay. The finite-difference
checks refine independent numerical observations, not the analytic-in-time
mode solution itself.
