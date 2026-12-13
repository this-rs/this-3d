# Porous boundary A1: horizontal capillary uptake

This Rust model describes one rigid, homogeneous, horizontal patch from which
liquid cannot drain out the back. A finite, well-mixed supply stays in contact
with the whole patch while it has liquid. The model credits the new pore water
and debits the same liquid from the supply. For constant density its volume
ledger is also a mass ledger. An outlet or through-hole is not a porous patch:
there is no separate outflow term here. There is no render dependency.

## Contract and limitations

For wet depth x, fillable porosity phi, cross-section A, intrinsic permeability
k, constant wetting suction pc and dynamic viscosity mu, assume quasisteady,
viscous Darcy flow across the wetted zone. The storage change is A phi dx;
therefore x dx/dt = k pc/(mu phi). The step solves the implicit quadratic for
the depth increment by bounded bisection. The zero-depth initial condition
does not divide by zero. The result is limited by the actual available
liquid and pore space; impermeable or undriven patches are no-ops. Inputs and
outputs use SI; the source and patch are published together. Invalid input
leaves both unchanged. Floating-point transfer conserves inventory to roundoff,
not bitwise across sums; updates below representable balance can do no work.
The caller supplies the tick/substep size.

The law excludes initial inertia, changing contact angles, pore-scale detail,
desaturation, backflow, flow out of the solid, hydrostatic head, deformation
and spatial heterogeneity. This is not a Richards solver, CFD validation for an
arbitrary material, nor wiring to the 3D fluid grid. Pressure at the exposed
surface is assumed fixed; no pressure head is inferred from supply volume.

## Independent qualification

The test starts from parallel cylindrical capillaries. Hagen–Poiseuille and
Young–Laplace give the classical horizontal
[Washburn solution](https://doi.org/10.1103/PhysRev.17.273):
x(t)^2 - x(0)^2 = gamma r cos(theta) t / (2 mu). For this ideal arrangement,
k = phi r^2/8 and pc = 2 gamma cos(theta)/r; no coefficient is fitted.
At t = 1 s the independent reference is 28 mm. With 8, 32, and 128 equal
steps the absolute errors are 0.896, 0.243 and 0.0624 mm. Quadrupling
viscosity halves penetration of the initially dry ideal patch. Tests also
verify the two independent capacity bounds, sealed and undriven controls,
no publication on bad input, tiny-debit protection and exact resumed replay.

    cargo test --locked --test porous_imbibition -- --nocapture

## Composition target

Use separate ports for water at the liquid surface, water leaving through an
explicit opening, and water held in porous material. The next coupled fixture
needs a host to propose both external transfers and commit them against the
same available inventory, with an independent drained-volume and wet-depth
reference. Do not remove water separately from a cosmetic renderer.
