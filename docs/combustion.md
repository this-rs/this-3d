# A finite fire with metered fuel and dry air

`this_3d::combustion` and `@this-rs/3d/combustion` calculate a complete
combustion balance or advance a single fuel stock in time. The caller
prescribes delivery rates. An oxygen shortage leaves fuel in the stock.
Each portion that burns goes entirely to carbon dioxide and water vapour.

## Two ways to use the model

For a batch, supply the wet mass and optionally the mass of available dry
air. Omitting air supplies exactly the stoichiometric requirement. Passing
zero supplies none.

```js
import {combustion, createFire, fuelProperties} from '@this-rs/3d/combustion';

const stock = {fuel: 'wood', massKg: 1, moisture: 0.2};
const batch = combustion(stock);
const restricted = combustion({...stock, airKg: batch.airKg / 2});

const fire = createFire(stock);
fire.ignite();
const tick = fire.step({dt: 1 / 60, feedKgS: 0.001, airKgS: 0.01});
const total = fire.totals();
console.log(tick.powerW, total.co2Kg, fire.remainingKg);
console.log(fuelProperties('wood').airKgPerKg);
```

```rust
use this_3d::combustion::{Fire, Fuel, combustion};

let batch = combustion(Fuel::Wood, 1.0, 0.2, None).unwrap();
let restricted = combustion(Fuel::Wood, 1.0, 0.2, Some(batch.air_kg / 2.0)).unwrap();

let mut fire = Fire::new(Fuel::Wood, 1.0, 0.2).unwrap();
fire.ignite();
let tick = fire.step(1.0 / 60.0, 0.001, 0.01).unwrap();
let total = fire.totals();
assert!(tick.power_w > 0.0 && total.co2_kg > 0.0);
```

With 1 kg of wood at 20% moisture by wet mass, the dry fuel is 0.8 kg.
Burning all of it releases 12.8 MJ. Heating and evaporating the 0.2 kg of
water costs 0.51828 MJ, leaving 12.28172 MJ. At half the required air,
0.5 kg of wet stock remains. At the example's dry feed rate, with
sufficient air and fuel, the net thermal power is 15,352.15 W.

## Fuel data

These are representative game simulation inputs. The last three columns
are calculated mass ratios per kilogram of **dry** fuel, rounded here.

| JS name | Dry formula | Lower heating value (MJ/kg) | O₂ (kg) | CO₂ (kg) | Water formed (kg) |
| --- | --- | ---: | ---: | ---: | ---: |
| `wood` | C₆H₁₀O₅ | 16 | 1.1841 | 1.6285 | 0.5555 |
| `charcoal` | C | 30 | 2.6641 | 3.6641 | 0 |
| `ethanol` | C₂H₆O | 26.8 | 2.0837 | 1.9106 | 1.1731 |
| `methane` | CH₄ | 50 | 3.9890 | 2.7432 | 2.2458 |
| `propane` | C₃H₈ | 46.35 | 3.6281 | 2.9940 | 1.6341 |
| `wax` | C₂₅H₅₂ | 43 | 3.4476 | 3.1195 | 1.3280 |

Wood uses the cellulose repeat unit, charcoal uses elemental carbon, and
wax uses a representative paraffin molecule. The two solid biomass
presets retain the formulas and heating values from the existing
`chimie` model, including its 30 MJ/kg approximation for charcoal.
Natural wood, charcoal and candle wax vary in composition. These presets
assume no ash. The rounded energy coefficients are separate material
inputs. Stoichiometry alone cannot predict a heating value.

For comparison, standard formation enthalpies from the NIST Chemistry
WebBook for [liquid ethanol](https://webbook.nist.gov/cgi/cbook.cgi?ID=C64175&Mask=2),
[gaseous methane](https://webbook.nist.gov/cgi/cbook.cgi?ID=C74828&Mask=1),
[gaseous propane](https://webbook.nist.gov/cgi/cbook.cgi?ID=C74986&Mask=1),
[carbon dioxide](https://webbook.nist.gov/cgi/cbook.cgi?ID=C124389&Mask=1)
and [water vapour](https://webbook.nist.gov/cgi/cbook.cgi?ID=C7732185&Mask=1)
give approximate lower heating values of 26.8, 50 and 46.3 MJ/kg for
the three pure fuels. Use gaseous product water because the model does
not recover condensation heat.

## Balance and time evolution

A dry fuel unit CₓHᵧO𝓏 consumes `x + y/4 − z/2` units of O₂ and produces
`x` units of CO₂ and `y/2` of H₂O. The atomic molar masses for C, H, O
are 12.011, 1.008, 15.999 g/mol. Dry air contains 23.2% oxygen by mass.
The remaining 76.8% passes through unchanged.

A new fire starts unlit. `ignite()` arms a nonempty charge. For a lit
interval, the dry mass consumed is the smallest of the remaining dry
stock, `feedKgS × dt` and `airKgS × dt / airKgPerKg`. Air passes through
even when the flame is out. Air left over from an earlier step cannot
supply a later one. `stop()`, zero air, zero feed or exhaustion extinguishes
the fire. Restoring flow alone cannot restart it.

The JS step returns a balance with `lit` and `powerW`. Rust provides
`Step { balance, lit, power_w }`. Quantities are per interval except for
`remainingKg` and `lit`, which describe the end state. `totals()` covers
the entire history. `airLimited` says whether the requested amount was
limited by air, or for totals, whether this happened in any step.

- `burnedKg` is dry fuel. `remainingKg` is unconsumed wet stock.
  For water mass fraction `w`, the evaporated moisture is
  `burnedKg × w / (1 − w)`. The unburned stock keeps its moisture ratio.
- `airKg` is all incoming dry air. `oxygenKg` is only the consumed O₂.
  `oxygenKg + excessOxygenKg = 0.232 × airKg`.
- `waterKg` includes the evaporated moisture. The mass balance is
  `co2Kg + waterKg = burnedKg + evaporatedKg + oxygenKg`.
- `releasedJ` uses dry lower heating value. Each kilogram of moisture
  needs `4180 × (100 − 20) + 2,257,000` J for heating and evaporation
  at atmospheric pressure. `netJ = releasedJ − dryingJ`.
  `powerW = netJ / dt` averages over the whole step, even if the fire
  runs out of fuel midway.

## Input and modelling limits

Both runtimes require finite numbers. The starting wet mass is in
`(0, 1e6]` kg, batch air in `[0, 1e9]` kg, step duration in `(0, 60]` s
and each flow in `[0, 1e6]` kg/s. Moisture defaults to zero. Only wood
and charcoal admit nonzero values up to 0.8. The code rejects underflow
of nonzero dry stock, flow amounts, oxygen supply, burned mass or moisture
evaporated. A refused step preserves the state. Cumulative feed and air
use compensated sums. A relative allowance of four binary64 epsilons
at stoichiometry and exhaustion prevents spurious throttling and extra ticks.

This is a uniform, prescribed-rate model. It has no ignition kinetics,
temperature field, heat transfer to nearby objects, spread, incomplete
combustion, carbon monoxide, soot or pollutant predictions. Visual colour
and flame shape are artistic choices. The quantities cannot establish
ventilation, exposure or fire safety requirements. The earlier `chimie::Hearth`
continues to model a separate heated charge.

Run `cargo test --locked --test combustion`, `node --test web/test/combustion.test.mjs`
and `node scripts/check-combustion-parity.mjs` to check the individual
solvers, independent balances and cross-runtime agreement.

## Three.js and the studio

The optional `@this-rs/3d/fire` entry point needs Three.js and WebGL 2.
Place its local origin on the emitting surface, with Y pointing up. The
perspective camera should remain outside the volume. The gas ring has 24
ports on a radius of 0.65 scene units. The wood, charcoal and alcohol
sources cover a bed, while paraffin uses a single wick.

```js
import {createFireView} from '@this-rs/3d/fire';
const view = createFireView({steps: 48});
scene.add(view.object);
// Use the step from the earlier example. Time is in seconds.
view.update({fuel: stock.fuel, time: elapsedSeconds, powerW: tick.powerW});
renderer.render(scene, camera);
// When removing the source, release all textures, materials and buffers.
view.dispose();
```

The view integrates light along each ray with 12 to 96 samples, 40 by
default. The gas burner skips the empty centre of the ring. Flame
brightness and extent respond to net power, with a different scale
per source. For example, the candle preset feeds 1.4 mg/s of wax (60.2 W)
and the methane burner feeds 60 mg/s (3 kW). The geometry is illustrative
and cannot be used to infer temperatures or a physical flame height.

For wood, seven sources feed a 28 × 36 × 28 grid in emitter coordinates.
The renderer transports heat and a slower-cooling tracer at 24 steps per
second, interpolating the field at the supplied time. Hotter parcels rise
faster. A short pre-roll reconstructs the plume after a seek. The tracers,
smoke shading and moving shadows are visual approximations. They do not
change the mass or energy balance. `view.lightPosition` gives a suggested
local point-light position after each update.

By default the volume blends additively into the scene. The studio uses
`createFireView({steps: 92, depthTexture})` to stop rays and sparks at
opaque geometry. This mode requires a separate target for a single fire,
cleared to transparent black. The opaque and fire passes must use the same
perspective camera, full viewport, resolution and standard WebGL depth.
The caller owns the depth texture. The fire target contains linear emission
in RGB and extinction in alpha. Composite as `opaque * (1 - alpha) + emission`
before the display transform. The studio uses half-float targets when
available, spreads highlights across several mip levels and focuses on the
fire. The fallback uses eight-bit targets with reduced highlight range.

Open `examples/fire-studio/index.html` from an HTTP server rooted at
`web/` or run `npm run fire:offline -- /path/to/fire.html` there and
open the generated page. Use the sliders to set the initial wet mass and
moisture (both reset the trial), followed by dry fuel and air delivery
(adjustable during the run). The charge totals assume enough air to finish.
The footer shows the current net power and the quantities integrated since
reset. The studio freezes its clock while paused, extinguished, hidden or
comparing fuels. It advances by at most 250 ms of wall time per frame
before the chosen speed factor. CSV columns give the initial stock,
elapsed simulation time, current rates, power and cumulative balance in SI
units. The French locale uses semicolons and a decimal comma.

Run `node --test test/fire-plume.test.mjs` from `web/` to check transport,
pause and seek behaviour. Run `node scripts/fire-studio-browser.mjs` there
to exercise the live and standalone pages in headless Chromium, including
depth occlusion, HDR readback and disposal.
