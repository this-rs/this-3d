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

## Finite supply at a rounding boundary

A prewetted patch can still have ample pore space when the supply runs out.
For initial pore volume B and remaining supply S, check that B + S fits and
that S(B + S) ≤ A² phi k pc dt / mu. Both regression coupons satisfy these
inequalities. At the instrument's nL resolution the expected transfers are
therefore the entire supplies.

| B (nL) | S (nL) | Transfer at 5277b59 (nL) | Corrected (nL) |
| ---: | ---: | ---: | ---: |
| 3000 | 525 | 0 | 525 |
| 3600 | 300 | 0 | 300 |

Adding the request to B can round up. Recomputing the debit as the difference
of the new and old pore balances then exceeds S in these cases. The former
overdraft guard rejected the whole step. Since the request is bounded by S,
the predecessor of that rounded sum is no greater than the exact sum. It is
at least B because B is representable. The kernel uses this predecessor only
on overdraft and recomputes the debit from the corrected credit. The guards
against overdraft and an unrepresentable change in the supply still apply.

This keeps tiny residuals in the supply, approximately 3.10 × 10⁻²⁵ and
6.20 × 10⁻²⁵ m³ here. A second step can legitimately leave those untouched.
The regression also uses 640 exactly representable inputs at quarter-spacing
intervals on five scales and checks both balances and the following step.
This tests floating-point accounting within the existing horizontal model.

## Composition target

Use separate ports for water at the liquid surface, water leaving through an
explicit opening, and water held in porous material. The next coupled fixture
needs a host to propose both external transfers and commit them against the
same available inventory, with an independent drained-volume and wet-depth
reference. Do not remove water separately from a cosmetic renderer.

## Reduced tank coupling witness

`cargo run --locked --example porous_tank` models a flat, well-mixed 1 L
reservoir of constant horizontal area, a prewetted coupon that remains in
contact, and an ideal raised point outlet. The coupon uptake and the outlet
debit the same liquid balance; lowering the head reduces outlet flow and
eventually stops it even if the coupon keeps imbibing. No pore water can
drain through the outlet. The example uses a first-order split: apply the
bounded capillary step, then integrate the falling head for the outlet
over that step. This order is not an exact coupled solution.

`cargo test --locked --example porous_tank -- --nocapture` compares the
three volumes against an independently integrated scalar outlet ODE driven
by the *continuous* Washburn solution from above. At one second the
reference gives 59.5392 mL drained, 128.000 mL newly absorbed, and
812.4608 mL remaining; the largest absolute volume error at 1024 steps
is 0.0521 mL and decreases under time refinement. The output excludes the
51.2 mL of preexisting pore water from newly absorbed. A frozen-head model
can still sum to 1 L but drains 93.9628 mL and fails this comparison.
Sealed, zero-gravity, impermeable and invalid-step controls distinguish
the effects; zero gravity does not stop prescribed capillary suction.

This is not a tilted geometry, a grid-resolved aperture or a 3D free-surface
solver. The outlet coefficient is assumed, not calibrated; finite apertures
need separate partially submerged geometry checks. No change to World,
the renderer, package exports or checkpoint format.

## Finite aperture witness

The point outlet is not a suitable model for a partially submerged breach.
`cargo run --locked --example rectangular_outlet` uses a vertical 30 × 5 mm
opening with an atmospheric downstream side and an ideal unit discharge
coefficient. Integrate the ideal local velocity over the submerged strips of
the aperture. This is a reduced hydraulic boundary: the coefficient of a real
opening depends on geometry, as discussed in the
[USBR Water Measurement Manual](https://www.usbr.gov/tsc/techreferences/mands/wmm/chap02_08.html).
Contraction, viscosity at the opening, surface tension and downstream back
pressure are not validated here.

With the lowest quarter wet the initial flow is 3.915115 mL/s; center-only
sampling yields zero. Independent midpoint quadrature of the full aperture
checks partial and full submergence. A separate implicit tank step reproduces
the partial-depth analytical solution, with final-depth errors 8.18, 2.07
and 0.52 micrometres at 32, 128 and 512 steps over four seconds. The
closed-wall, dry and zero-gravity controls do not discharge. The example
does not replace the point outlet in the porous witness, nor resolve mesh
cuts or jet motion; it establishes a test to demand of those future paths.

`cargo test --locked --example rectangular_outlet -- --nocapture`

## Composed finite slit and coupon

Run `cargo run --locked --example porous_slit_tank`. A prewetted horizontal
coupon and an initially quarter-wet raised slit debit one 1 L reservoir.
This first-order split applies the real bounded `Patch` step, then the
same implicit rectangular-aperture step as the standalone witness, to the
remaining water only. The liquid height drives the aperture; as before,
it does not alter the prescribed suction in the coupon. No gravity-driven
flow remains once the surface drops below the lip; presaturated water is
excluded from the newly absorbed volume. An invalid outlet leaves all
staged inventories untouched.

An unsplit RK4 integration with continuous Washburn uptake and an independent
wet-strip integral gives 2.202580 mL drained, 14.802765 mL newly absorbed,
and 982.994655 mL remaining at four seconds. At 64/256/1024 steps the
largest three-volume error is 0.14634/0.03707/0.00930 mL respectively,
while the inventory sum agrees with 1 L to within 5e-12 mL at all three
resolutions. At three seconds the lip is already dry; a same-build state
copy gives the same four-second balance as uninterrupted stepping, with
no further discharge during that interval even as uptake continues.
The sealed/zero-gravity/impermeable controls conserve inventory too, but
do not reproduce both transfers. In particular, sampling only the slit
center would incorrectly keep this aperture closed throughout.

This is still a flat constant-area tank with ideal flow to atmosphere,
not CFD or a calibrated aperture law. It does not simulate waves, tilt,
a spatially varying interface, backwater, material saturation profiles,
or momentum exchange with a jet.

`cargo test --locked --example porous_slit_tank -- --nocapture`
