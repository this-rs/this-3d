# Fluids: the qualified domain, sentence by sentence

This page closes [#185](https://github.com/this-rs/this-3d/issues/185). It
says, for every sentence of that issue, which witness answers it and how far.
It qualifies **a tilted tray with a geometric opening and a porous coupon**,
and the solvers that recipe is made of. It does **not** qualify "any free
surface": what is outside is listed at the end and tracked in
[#336](https://github.com/this-rs/this-3d/issues/336).

A breach is geometry (an opening in an edge); a porous coupon is a material
(it holds liquid). Opacity is optics (a material of the scene). The three are
separate modules and separate inventories, and each has its own negative
control.

## Commands

```sh
cd web
node --test test/free-surface-limits.test.mjs test/shallow-water.test.mjs test/shallow-water-2d.test.mjs \
  test/viscous-channel.test.mjs test/thin-film.test.mjs                      # free surface, film, no-slip
node --test test/porous-coupon.test.mjs test/tray-recipe.test.mjs test/tray-study.test.mjs   # imbibition, recipe
node --test test/film-scene.test.mjs test/film-optics-wasm.test.mjs          # rendering
CHROME_PATH=… node scripts/film-optics-browser.cjs                           # WebGL against the tracer
cd ..
cargo test --locked -p this-3d-optics --test film_reference                  # the tracer against closed forms
cargo test --locked --test porous_imbibition
cargo test --locked --example porous_tank --example rectangular_outlet --example porous_slit_tank
cargo test --locked --release --test fluid3d_still_basin
node scripts/check-controlled-defects.mjs --issue 185                        # 76 defects, each caught by a named witness
```

## 1. Free surface and wetting

| Sentence of the issue | Witness | Measured |
| --- | --- | --- |
| A basin at rest under gravity | `free-surface-limits` (1D, over a step in the bed); `shallow-water-2d` (two axes, walls, seams; a partly dry sloping lake); `thin-film` (a level pool); Rust `fluid3d_still_basin` | exactly at rest: not a bit moves in 2 s |
| Independent references for waves | first mode of a closed basin, period `2L/√(gh)` (`free-surface-limits`); small-amplitude frequency in two directions (`shallow-water-2d`); a nonlinear simple wave (`shallow-water`) | period within 6e-4, 1.3e-4, 2.5e-5 on 50, 100, 200 cells |
| Dry dam break | Ritter's profile (`free-surface-limits` in 1D, `shallow-water-2d` in both axes) | mean error of the profile 2.0, 1.2, 0.75 cm on 200, 400, 800 cells; volume exact; no negative depth |
| Viscous film on an inclined plane | `thin-film`: Nusselt thickness, Jeffreys drainage | Nusselt to 1e-12; Jeffreys L1 error 3.2 %, 1.8 %, 1.0 % on 50, 100, 200 cells |
| Interface, pressure and flux in one atomic step | each solver publishes depth and discharge together or not at all (`shallow-water` rollback, `thin-film` refused step); film and coupon together through the port (`tray-recipe`: a window refused late publishes nothing) | bit-identical to a twin that never met the refusal |
| Dry cells | `free-surface-limits`, `shallow-water-2d` (dry opt-in), `thin-film` (no mobility) | a dry cell needs the opt-in; a nanometre is not water; ahead of a front the scheme spreads numbers under 1e-30 m, and the coupling law ignores a film under a nanometre |
| No-slip | `viscous-channel`: plane Poiseuille between stationary walls; `thin-film`: the flux `g h³ sin θ / (3 ν)` is the no-slip result | defects `channel-wall-slides` and `film-factor-three-missing` are caught |
| Stability thresholds | the shallow-water solver takes its own substeps at a CFL number of 0.45, at most 256 a step; the film at most 20 000; the coupon at most 20 000 | a step over budget is refused whole; a bound ten times looser is caught in each of the three solvers; explicit drag and Verlet bounds: [coupling-port.md](coupling-port.md), [spring-lattice.md](spring-lattice.md) |
| Limits of breaking, angles and geometry, made explicit | `free-surface-limits` | see below |

**Breaking.** The shallow-water solver cannot overturn a wave: the surface is
one depth per cell. A wave that would break becomes a **bore**. Against
Stoker's solution for a dam over water (1 m against 0.25 m): the bore is
within one cell of its Rankine–Hugoniot position after 0.6 s; the height behind
it is within 0.34 %, 0.16 %, 0.08 % on 200, 400, 800 cells; the jump is four
cells wide whatever their size — it has no roller, no air, no spray. Energy is
lost at 0.52, 0.45, 0.41 per second where the bore alone takes 0.36: the excess
is the scheme smearing the rarefaction, and it shrinks at first order.

**Dry front.** The profile behind the front converges; the thin tip is late:
a millimetre of water has reached 7.35, 7.4, 7.5 m where Ritter's front is at
8.13 m. There is no bed friction and no contact line.

**Damping.** The scheme is first order: the standing wave keeps 83 %, 91 %,
96 % of its amplitude after one period on 50, 100, 200 cells.

**Angles.** A film may stand on a vertical wall (±90°), not hang under an
overhang; an opening and an inflow need a slope to run down. No contact angle
anywhere. The shallow-water solver is for mild slopes: its bed is a set of
steps, well balanced at rest.

**Geometry.** Uniform rows and rectangles; walls and periodic ends; openings
in whole cells.

## 2. Geometry and openings

| Sentence | Witness | Measured |
| --- | --- | --- |
| Verifiable boundary conditions | reflecting walls with zero normal mass flux, periodic ends (`shallow-water-2d`); closed edges, inflow edge, opening (`thin-film`) | volume to round-off |
| Verifiable cut surfaces | a coupon off the grid (`tray-study`); a plate footprint off the grid ([hydrostatic-plate-1d.md](hydrostatic-plate-1d.md)); cut cells of the 3D solver in Rust (`fluid3d_liquid_interface`) | covered area 0.01 m² within 1e-15 on three grids; per-cell areas against a point count |
| Closed wall, then an opening, with a discharge/height reference and a resolution study | `tray-study`: once steady, mean `h³` over the open cells = `3νQ/(g sin θ w)`; Rust `rectangular_outlet`: an opening under head, integrated over its submerged strips | −3e-9, −2e-13, −7e-13 on 12×6, 24×12, 48×24; pool at the closed edge 6.9, 5.2, 4.6 mm (first order). Rust: final depth within 8.2, 2.1, 0.5 µm at 32, 128, 512 steps |
| Mass in the domain, mass gone, water through a porous path — distinguished | `tray-recipe`: contained, exited, absorbed, each its own inventory | unaccounted under 1e-15 m³ |
| An opening too small to resolve is refused or declared sub-grid | `thin-film`, `tray-study` | narrower than a cell, or with an edge inside a cell: refused, never rounded |

## 3. Imbibition

All in [porous-coupon.md](porous-coupon.md): horizontal homogeneous coupon,
reservoir balance (a column holds exactly what it was handed), Washburn
reference with no fitted coefficient, finite saturation, impermeable and
undriven controls; then a pressure–saturation closure (Brooks–Corey) with flow
in the medium against its similarity solution, and conservative coupling with
the free liquid through the port ([tray-recipe.md](tray-recipe.md)). Three
closures on the same tray give 7.1, 6.0 and 3.0 mL at 100 s: there is no
universal law here, and the page says so.

## 4. Rendering

All in [film-scene.md](film-scene.md): the surface of the simulated field,
closed into a volume and handed to both renderers; Snell, Fresnel and
Beer–Lambert read by the Rust tracer at nine probes; WebGL shows the same
surface (no pixel changes hands; depth within 0.6 µm on one rasteriser, within
0.5 mm at 75° on the other) and the simulated thickness within 0.06 mm;
optical parameters change no receipt.

## 5. Integrated recipe

All in [tray-recipe.md](tray-recipe.md): contained, absorbed and exited mass,
conservation error, reference errors, convergence in space and time, budgets,
replay; negative controls — opening closed, permeability zero, gravity off, a
transfer convention inverted — each with its own outcome.

## What has been added since

[#336](https://github.com/this-rs/this-3d/issues/336) takes up what this page
left out. Done so far, each on its own page with its references:

| Left out here | Now | Measured |
| --- | --- | --- |
| Shallow water joined to the film and to the porous body | [liquid-sides.md](liquid-sides.md): four solvers in one network, volume passed both ways | every drop within 5e-18 m³; a pond that goes down into its floor within 4e-5 of Green and Ampt |
| A free surface that is not one height above each point: a wave that turns over, a roller, air that is caught, spray | [free-surface.md](free-surface.md): liquid and gas resolved in two directions or three, no litre made or lost | a wave that turns over within 1.2 mm of the surface alone with cells of 8 mm; a bore 1.8 % over Bélanger's, with its roller and its air; a bubble within 0.05 % of the speed that three codes agree on |
| A 3D free surface in the recipe | [liquid-sides.md](liquid-sides.md): a film falls over its edge into a tank that sinks into its floor and runs out of a hole | every drop within 2e-18 m³; one level from the tank to the plane, 12 µm from the closed one |
| An orifice under head resolved by a grid; a hole in the floor of a basin | slots and holes anywhere on the grid through the walls and the floor of the tank | the jet of a slot goes at first order to von Mises: 0.669 for 0.644 on 32 cells; the discharge of a round hole to 0.61 |
| Second-order accuracy, damping | [`order: 2`](shallow-water-2d.md#the-second-order) for the reach and the basin; the [film](film.md) and the [porous body](porous-medium.md) in space and in time | the standing wave keeps 99.98 % of its height after a period on 50 cells |
| Bed friction, contact lines and angles, surface tension | friction in the basin; the [film](film.md) ends at an angle of its own and spreads by Tanner's law | a rough slope at its normal depth within 5e-7; a large drop as thick as `θ √(σ/ρg)` within 3 %; Tanner's exponent within 0.008 |
| A hole in the floor, cut cells in the film | holes and islands anywhere on the grid, polygons and discs | round an island, second order, 3e-4 of what it changes on 81 cells; into a round hole, 0.4 % short |
| A porous medium with lateral flow, weight, drainage, drying, hysteresis | [porous-medium.md](porous-medium.md) in three directions; it stands in the way of the film | the closed forms on that page |
| A closure calibrated on a material | the sand of Vauclin, Khanji and Vachaud (1979), by the curves its authors measured, nothing fitted | fifteen measured points of the water table within 1.8 cm on average |
| Convergence of the recipe | the same tray with these solvers | what the coupon drinks within 0.5 % from 48 cells on |
| The same colour in the two renderers; rough and wavy surfaces; caustics | [clear-bodies.md](clear-bodies.md): Three follows the light through each pixel of a liquid, as the tracer does | the film within 2.5 bytes of 255 at every pixel, where it was up to 71 off; the light gathered under a wave within 1 % of the map of its rays |
| A Leptos page that shows the scene | [native-liquids.md](native-liquids.md): the tray run by Rust in a page, drawn by the tracer and by Three | the documents of the web package, character for character |
| Native versions of the coupon, the recipe and the film scene | [native-liquids.md](native-liquids.md): the tray in Rust, as it was first built and with these solvers, up to the picture of it | the same bits over 1,214 cases |

## What is not qualified

- What is smaller than a cell of the [free surface](free-surface.md#limits): how
  many drops and bubbles a wave that breaks makes, and how large; turbulence. The
  surface of a tank has no contact angle.
- What is seen through a thick body of glass in Three where the eye does not see
  behind it; waves below the grid; foam; light scattered in the liquid.
- Native (Rust) versions of shallow water and of the tank; what liquids cost on
  other machines than [the two that are named](liquid-costs.md).
