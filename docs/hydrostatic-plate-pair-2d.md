# Two vertical plates in one 2D basin

`createHydrostaticPlatePair2D` from `@this-rs/3d/hydrostatic-plate` is a
bounded sibling of the [single-plate model](hydrostatic-plate-2d.md).
Use the same basin options, but replace `plate` with an ordered
`plates: [left, right]` tuple. Each plate has its own mass, support,
initial pose, and rectangular footprint. The basin is flat outside
the footprints, reflecting and strictly wet. Only vertical motion is
modelled, not an arbitrary rigid body.

Physical interiors must be disjoint **and** no water cell can have
nonzero overlap with both plates. Set a finer grid or separate the
footprints if that check fails. For a closed lake at rest, raising
plate A by `y` raises the uniform surface elevation by `A_A*y/A_basin`.
The sharp cross-load on plate B is thus
`ρ g A_B A_A y / A_basin`. If both footprints were averaged in one
coarse cell, the extra term `−ρ g dx dz y Σ f_A f_B` could even
reverse that sign. The implementation rejects that under-resolved
case rather than reporting its cross-load as physics. Adjacent
cells may still communicate through the usual water flux.

Both plates read pressure from the same start-of-stage depth field,
update their own mechanical states, then stage a single fluid advance
at their combined midpoint bed. The source does not add water or
reset depth. Optional 2, 4 or 8 coupling subdivisions recompute both
loads between stages; default is 1. The global 60 Hz clock, total
admitted 256 CFL substeps, local mechanical bounds, and approximate
split work ledgers follow the single-plate model. If the second
plate or the fluid rejects, neither plate nor water publishes.
No added-mass term, sub-CFL pressure iteration or exact energy
balance is implied.

The two plates and the basin are three sides of a
[coupling network](coupling-network.md). `exchange()` returns, link by
link, the impulse and the volume each plate has passed to the water.

`step(tick).plates` returns the initial/endpoint loads, work,
and displacement-volume change **per plate** in author order.
`state().displacedVolume` is the signed sum, equal to the integrated
endpoint bed. The actual water volume is unchanged up to roundoff.
Checkpoints are detached, same-engine and configuration-bound;
restore with the same authored plate order. For JSON convert each water
typed array to an array before serializing.

The reference tests independently derive the static cross-load at two
placements and both displacement signs. In the dynamic case a ±200 N
preload perturbation on A changes B's load by ±0.03583 N after the
first fluid step, then moves B by the opposite ±99.53 nm on the
second step. B reaches roughly 0.63 mm in 125 ticks while the balanced
unforced control stays still. The first pressure and signed work are
checked against the standalone staged-water solution and analytic
mechanical update. Swapping the order of both authored plates leaves
the result unchanged after relabelling; mid-run serialization
reproduces receipts and state, and measured water volume drifts by
less than 2×10⁻¹⁵ m³ on this fixture. This is a fixed-grid interaction
witness, not a proof of convergence or of general multibody FSI.
