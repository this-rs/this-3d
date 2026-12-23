# Porous coupon: capillary uptake through one face

`@this-rs/3d/porous-coupon` (`web/src/porous-coupon.js`) is a rigid porous
coupon that takes liquid through one face, as a set of independent columns
normal to that face. Nothing leaves it: no drainage, no back-flow, no flow
between columns, no gravity inside. It is the imbibition solver of
[#185](https://github.com/this-rs/this-3d/issues/185); on a tray it is joined
to a [thin film](thin-film.md) through the [coupling port](coupling-port.md)
(see [tray-recipe.md](tray-recipe.md)). For lateral flow, weight, drainage,
drying and hysteresis, see [porous-medium.md](porous-medium.md). Natively, bit for
bit: [native-liquids.md](native-liquids.md).

```js
import {createPorousCoupon, POROUS_FORMAT} from '@this-rs/3d/porous-coupon';

const coupon = createPorousCoupon({format: POROUS_FORMAT, areas: [1e-2], thickness: 2e-3, porosity: .5,
  permeability: 1e-12, viscosity: .12, closure: {kind: 'brooks-corey', entry: 3000, lambda: 2, layers: 16}});
const wanted = coupon.demand(.1);                 // m³ each column would take in 0.1 s from a face kept wet
const receipt = coupon.advance(.1, wanted);       // take exactly what is supplied: at most the demand
coupon.state();                                   // wet depth, or saturation by layer; m³ held by each column
```

## Closures

Each is a stated assumption about one material. **None is a law for all
materials**, and the three give different uptakes on the same tray.

| `closure.kind` | Model | Diffusivity |
| --- | --- | --- |
| `front` | sharp wet front at depth `x` under a constant suction `pc`: `x dx/dt = k pc / (μ φ)` (Washburn, Green–Ampt) | — |
| `linear` | saturation `S(z, t)` in layers, face at `S = 1` | `D = k pc / (μ φ)`, constant |
| `brooks-corey` | `pc = pe S^(−1/λ)`, `kr = S^((2+3λ)/λ)` | `D(S) = k pe / (μ φ λ) · S^(2 + 1/λ)` |

## Contract

- **Demand and supply.** `demand(dt)` is what each column would take from a
  face kept wet for `dt`; reading it changes nothing. `advance(dt, supplied)`
  takes exactly `supplied[column]`: never more than the demand, never a
  negative volume. A column handed all it asked for is the column a wet face
  would have left. A column handed less fills its pores from the face inward
  with what it got, then lets it spread behind a dry face.
- **Finite saturation.** A column never holds more than `area × porosity ×
  thickness`; a full column asks for nothing.
- **Atomic.** A refused step (a negative or excessive supply, a step that
  would need more than 20 000 substeps) changes nothing, whichever column
  caused it.
- **Ledger.** `stored`, `received`, `capacity`, and `residual = stored −
  received`, which is round-off only.
- **Checkpoint.** `this.porous-coupon/1`, bound to the coupon and to the
  build; see [checkpoint-producer.md](checkpoint-producer.md).
- **Bounds.** 4096 columns, 256 layers.

## What is verified

`cd web && node --test test/porous-coupon.test.mjs` (8 tests, about a second).

| Property | Oracle (independent of the code under test) | Measured |
| --- | --- | --- |
| Washburn | parallel capillary tubes: Hagen–Poiseuille gives `k = φ r²/8`, Young–Laplace `pc = 2γ/r`, and the tube `x² = γ r t / (2 μ)`; no coefficient is fitted. The reference of `tests/porous_imbibition.rs` | 26.83 mm after 1 s within 1e-15 m, in 1, 8 or 128 steps; from 8 mm, 28 mm; 4× the viscosity, half the depth |
| Linear closure | `S = erfc(z / (2 √(D t)))`, uptake `2 φ A √(D t / π)` | uptake error 1.2e-1, 2.2e-2, 3.0e-3, 6.7e-4, 1.6e-4 with 16 … 256 layers; profile within 4e-3 of erfc |
| Brooks–Corey | similarity solution of `(S^m S′)′ + (η/2) S′ = 0`, shot from the front with RK4: front at `η = 0.9626`, sorptivity `0.7051` (`m = 2.5`) | uptake error 2.5 %, 1.2 %, 0.51 %, 0.21 % with 32 … 256 layers; dry, exactly, beyond the front; 4× the time, 2× the uptake within 0.4 % |
| Finite saturation | pore volume | every closure ends within 1e-12 of it, never above, and then asks for nothing; the front is full at the Washburn time, to the tick |
| Controls | impermeable (`k = 0`), undriven (`pc = 0`) | demand exactly 0 for the three closures; the live coupon asks for more than 1 mL |
| Supply-limited | what was handed | a column given a quarter of its demand holds exactly that, lags the wet-face column, keeps a profile that falls from the face, and fills in the end |
| Resume | uninterrupted run | bit-identical after a JSON round trip; ten damaged checkpoints, another coupon and another build refused |

Controlled defects: fifteen in this file are replayed by
`node scripts/check-controlled-defects.mjs --issue 185`.

## Limits

- One face, columns independent of one another: no lateral wicking inside the
  coupon, no gravity or hydrostatic head inside it, no drainage, no drying, no
  hysteresis, no swelling. The back is sealed.
- A face is either wet or not: no contact angle, no entry threshold other than
  the film's wetting thickness in the coupling law.
- The layered closures are first order in the layer size at a front (see the
  errors above); a starved column is first order in the caller's step.
- The closures are textbook forms with authored parameters. Nothing here was
  calibrated on a material.
- The Rust `this_3d::porous` patch is a separate, sharp-front model with its own
  step: it shares the Washburn reference with this one, not code. The native twin
  of this one is in `crates/liquid`.
