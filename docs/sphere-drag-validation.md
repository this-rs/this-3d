# Fixed-sphere drag in a periodic MAC cell

This test measures the reaction to Brinkman penalization in a simple-cubic
array (one stationary sphere in a triply periodic cube). The external pump
holds the **superficial** velocity, i.e. the average over the entire cell.
Neither the force nor the sphere radius is fitted. The solid target velocity
is zero and its centre never moves. Fluid velocity sampled at masked MAC
faces need not be zero: it is not the solid's velocity.

The [original CI job](https://github.com/this-rs/this-3d/actions/runs/48867493902/job/150274672289)
compared the **raw** periodic force with the isolated-sphere
[Schiller–Naumann law (Eq. 7)](https://doi.org/10.3390/computation9040040).
Both Reynolds numbers failed the 10% limit despite a 0.00025% drift between
the last two windows (limit 0.25%).

## Controlled measurements

Use `cargo run --release --locked --offline --example validate_sphere_drag
-- --measure N L D ETA_H2 DT_H2 STEPS RE`. Lengths are in metres,
`ETA_H2 = ν·η/h²`, `DT_H2 = ν·Δt/h²`, `h = L/N`, `ν = 0.001 m²/s`,
and `ρ = 1000 kg/m³`. Diagnostic mode prints data without enforcing acceptance;
run with **no arguments** to enforce the gate on both Reynolds numbers.
For each measurement the last and preceding windows each span
`floor(STEPS/12)` steps. Unless marked otherwise, Re = 0.05,
`ETA_H2 = 1/16`, and `DT_H2 = 0.10`.

| Control | N | L | D | Steps | Raw F (N) | Raw error vs SN | Isolated error vs SN |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original | 16 | 0.16 | 0.06 | 600 | 7.22546771e-4 | +50.447% | −15.249% |
| Original, Re = 0.20 | 16 | 0.16 | 0.06 | 600 | 2.89534694e-3 | +46.338% | −17.629% |
| Fixed D/L, smaller physical scale | 16 | 0.10666666666666667 | 0.04 | 600 | 7.22546771e-4 | +50.447% | −15.249% |
| Fixed D/L, larger physical scale | 16 | 0.24 | 0.09 | 600 | 7.22546771e-4 | +50.447% | −15.249% |
| Fixed D and h; D/L = 0.25 | 24 | 0.24 | 0.06 | 1350 | 5.78699141e-4 | +20.496% | −15.478% |
| Fixed D and h; D/L = 0.1875 | 32 | 0.32 | 0.06 | 2400 | 5.24076513e-4 | +9.122% | −15.539% |
| Fixed box, refine to D/h = 9 | 24 | 0.16 | 0.06 | 1350 | 7.67364622e-4 | +59.779% | −12.366% |
| Fixed box, refine to D/h = 12 | 32 | 0.16 | 0.06 | 2400 | 8.26000800e-4 | +71.988% | −8.816% |
| Original, twice as long | 16 | 0.16 | 0.06 | 1200 | 7.22545752e-4 | +50.447% | −15.250% |

At fixed `D/h = 6`, increasing L reduced the excess from +50.45% to
+9.12%, while the corrected error varied by only 0.3 percentage point.
By contrast, increasing resolution at fixed D and L **increased** the raw
periodic drag and reduced the corrected deficit. The apparent raw pass
in the larger box is cancellation, not sufficient validation. A geometrically
similar scale change holding D/L, D/h, Re and the dimensionless time
parameters fixed did not change drag. At fixed Re, material properties
and spherical geometry, the Stokes force is independent of D because
the imposed speed scales as 1/D.

The ordinary sharp Brinkman mask has an O(√(νη)) displacement/error scale
([Hester, Vasil and Burns, 2021](https://doi.org/10.1016/j.jcp.2020.110043)).
Thus `η ∝ h²` targets first-order combined mask/penalization convergence,
not second order. The staircase is also first order, and the explicit/
implicit time splitting contributes its own error. The results show the
expected direction, not a fitted convergence exponent.

### Relaxation sensitivity

N = 24, L = 0.16, D = 0.06, Re = 0.05, 1350 steps, DT_H2 = 0.10.
The peak is the maximum axial **fluid** speed on masked faces divided by
the bulk speed after projection and pumping.

| ETA_H2 | √(νη)/h | Raw F (N) | Raw error vs SN | Isolated error vs SN | Peak/U |
|---:|---:|---:|---:|---:|---:|
| 2.25 | 1.50 | 3.94388132e-4 | −17.881% | −42.297% | 0.6039 |
| 1 | 1.00 | 5.30499522e-4 | +10.460% | −29.605% | 0.4451 |
| 0.25 | 0.50 | 6.93658655e-4 | +44.432% | −17.192% | 0.2195 |
| 0.0625 | 0.25 | 7.67364622e-4 | +59.779% | −12.366% | 0.0964 |
| 0.015625 | 0.125 | 7.91981799e-4 | +64.905% | −10.846% | 0.0507 |
| 0.00390625 | 0.0625 | 7.98822195e-4 | +66.329% | −10.432% | 0.0374 |

A fourfold decrease between the two stiffest cases moves the force by
0.86%. That is a discrete stiff-limit plateau, **not** proof that the
Brinkman layer is spatially resolved or that the no-slip force is independent
of finite η. At a thickness of one grid interval and above, the mask remains
too permeable and the force is strongly η-dependent. No choice of η is used
to fit the drag correlation.

## Isolated-sphere estimate

For the creeping-flow simple-cubic array, [Hasimoto (1959)](https://doi.org/10.1017/S0022112059000222)
gives the loss of mobility in units of isolated Stokes mobility:
`ΔM = 1.7601 φ^(1/3) − φ + 1.5593 φ² + O(φ^(8/3))`, where
`φ = (π/6)(D/L)^3`. If `F_S = 3πρνDU`, restore the known loss to the
**measured mobility**: `F_S/F_isolated = F_S/F_periodic + ΔM`.
This retains the measured resistance rather than replacing it with a
reference prediction, and uses the geometric sphere diameter. The
correction is benchmark post-processing only; the Rust solver still returns
the original periodic reaction. It is exact only to its stated Stokes
asymptotic order and does not model finite-Re interactions with the images.

No moving-body dynamics, rotation or torque, terminal settling, free
surface, turbulence closure, compressibility or unbounded flow simulation
are covered.

## Boundary eligibility

Fixed spheres, like prescribed and dynamic spheres, must now have strictly
positive clearance on all six box sides. Tangency is rejected symmetrically
with `InvalidInput("fixed sphere")`, without changing caller fields. The
previous inclusive fit check could omit the terminal periodic face and give
different reactions at opposite tangencies. Interior numerics and the
centred reference benchmark above are unchanged. See the
[boundary contract and migration risks](moving-sphere-validation.md#boundary-contract-fixed-and-moving-spheres).
