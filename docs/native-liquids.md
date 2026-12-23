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

- Water with waves, a tank resolved in every direction and what joins them to a
  film are in the web package alone.
- `cargo run --release -p this-3d-liquid --example liquid_cost` tells what a tick
  costs; `node web/scripts/liquid-cost.mjs` the same in JavaScript.
