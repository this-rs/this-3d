# Liquids natively

`crates/liquid` (`this-3d-liquid`) is the tray in Rust: the film that runs down
it, the porous coupon that drinks, the law that joins them, and the scene that a
renderer is handed. It is part of
[#336](https://github.com/this-rs/this-3d/issues/336).

It reads the same documents as the web package, refuses the same ones in the same
words, and finds **the same bits**: every number of every receipt, state and mesh
is the same double. A checkpoint of one is read by the other, on the same build.

| Rust | Web |
| --- | --- |
| `coupon::Coupon` | [`createPorousCoupon`](porous-coupon.md) |
| `thin_film::ThinFilm` | [`createThinFilm2D`](thin-film.md) |
| `film::Film` | [`createFilm`](film.md) |
| `medium::Medium`, `closures::Closure` | [`createPorousMedium`](porous-medium.md) |
| `sides`: `ThinFilmSide`, `CouponSide`, `CapillaryUptake`, `footprint` | [`coupling-sides`](coupling-port.md) |
| `liquids`: `FilmSide`, `MediumSide`, `Soaking` | [`liquid-sides`](liquid-sides.md) |
| `tray::Tray`, `tray::FineTray` | the [tray](tray-recipe.md) as it was first built, and [with solvers of the second order](liquid-sides.md#what-is-verified) |
| `scene`: `film_volume`, `Volume::node`, `Liquid`, `film_transmission` | [`film-scene`](film-scene.md) |

The network is that of `crates/lattice`, which knows nothing of liquids:

```rust
use this_3d_liquid::tray::Tray;

let tray = Tray { nx: 48, ny: 24, ..Tray::default() };
let mut network = tray.network(producer)?;      // the build that writes its checkpoints
network.advance(network.tick(), &[], 1)?;
let balance = tray.balance(&network)?;          // on the tray, in the coupon, gone; what is unaccounted for
```

## What is verified

```sh
node scripts/check-liquid-parity.mjs                 # one corpus through both, compared as text
cargo test --locked -p this-3d-liquid                # the tray natively, up to the picture of it
```

| Property | Reference | Measured |
| --- | --- | --- |
| The same bits | 1,214 cases through both: coupons, films and bodies of any shape and closure, handed all they ask for or less, put back half way; 230 trays and films with a body on them; 120 meshes; 585 of them refused somewhere, in the same words | the same text |
| Where every drop is | what came in less what is held and gone | within 1e-15 m³ after 200 s |
| A flooded coupon | Washburn; its pore volume | 1e-12 |
| The tray of the second order | the [table](liquid-sides.md#what-is-verified) of the web solvers: 6.220 mL drunk, 27.74 mL gone | the same |
| The picture | the field of the [optical reference](film-scene.md), simulated here: the scene that comes of it is that of the web package character for character; drawn by the native tracer it reads the closed form at nine probes | within 2e-4 of colour |

In a page, [`crates/leptos/examples/liquid.html`](../crates/leptos/README.md#a-film-as-it-runs)
runs the tray in WebAssembly and hands each film to a `SceneView`. The browser check
wants the documents of the web package, character for character, and one picture by
the tracer and by Three: a flat film at three incidences, then the tray at 40 s and
at 200 s under a lamp whose light it gathers.

Exponentials, logarithms, powers and sines are worked out by the package itself
(`math`, `web/src/portable-math.js`): those of a system end on other digits.

## Limits

- The [shallow-water solvers](#shallow-water-and-viscous-flow) run in both
  languages. The web free-surface model and the coupling of a film to a
  tank are outside the native parity corpus. The [3D MAC kernel](fluid3d-web.md)
  treats a fully filled domain.
- [What it costs](liquid-costs.md) is measured on two machines, an Apple M1 and a
  server's Xeon.

## Shallow water and viscous flow

The Rust crate includes the following typed solvers. They accept SI units and
keep the committed state unchanged on a failed advance.

| Rust | Web | Shared computations |
| --- | --- | --- |
| `water::Water` with `Grid::reach` | [Shallow water 1D](shallow-water-1d.md) | Wet and dry fronts, friction, bed slopes, impulses, volume transfers, moving bed with loads and work |
| `water::Water` with `Grid::new` | [Shallow water 2D](shallow-water-2d.md) | Non-square cells, all four outlet sides, wetting and drying, volume transfers and momentum budgets |
| `channel::Channel` | [Viscous channel](viscous-channel-1d.md) | Plane flow with constant acceleration, diffusion, stationary no-slip walls |

```rust
use this_3d_liquid::water::{Grid, State, Water};

let mut grid = Grid::new(32, 16, 0.25, 0.25);
grid.reflect = true;
grid.order = 2;
let initial = State { h: vec![0.6; 512], x: vec![], z: vec![] };
let mut basin = Water::new(grid, initial).unwrap();
let balance = basin.advance(1. / 60., &[(24, 0.001)]).unwrap();
assert!(balance.substeps > 0);
```

The example adds one litre at index 24 before advancing. Cell index is
`x + nx*z`. The two discharge arrays are depth times velocity. Passing empty
vectors supplies zeros. The default order is 1 (Rusanov). Order 2 uses
MUSCL reconstruction, HLL fluxes and Heun time integration, with optional
Manning, Darcy or laminar drag. A prescribed moving bed requires a closed,
strictly wet reach at order 1. Its vertical offsets ramp linearly. Supplying
density enables `hydrostatics()`. Each momentum entry in the balance covers
one call and is divided by density. Outlet volumes accumulate across calls.

Run `node scripts/check-water-parity.mjs` from the root. The corpus compares
307 cases, 1,546 states and 517 refusals, including retries. Finite doubles
must match exactly after JSON normalizes signed zero. This compares the
numerical solvers on shared typed inputs. Web document parsing, checkpoint
migration and rigid-body coupling remain separate contracts. Independent
Rust tests cover a stationary lake, Ritter's dam break, outlet widths,
momentum, hydrostatic work and the Poiseuille profile.

Both first-order outlet implementations now use a product and a square root
for critical flow, as order 2 does. This can change the last bit relative to
earlier web builds. The web checkpoint producer has changed. Use the
[checkpoint migration procedure](checkpoint-producer.md) for trusted old
snapshots.
