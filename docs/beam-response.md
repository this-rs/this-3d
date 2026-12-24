# Simply supported elastic beams

`this_3d::structures` and `@this-rs/3d/structures` evaluate a straight beam of
uniform rectangular section, pinned at the left end and on a roller at the
right. Self-weight and any number of downward point forces act together.
The list may be unsorted and forces can share a location. A force applied
directly at a support goes into its reaction without loading the span.

These are static, small-displacement Euler–Bernoulli results. The material
must be homogeneous and linearly elastic, and the span slender enough that
shear deformation is negligible. The caller must judge the applicability of
those assumptions. Peak shear stress uses the rectangular section formula.
Local bearing stresses, plasticity, fracture, dynamics and changes to
`World` bodies or joints are outside this calculation.

## Usage and units

```js
import {beamResponse, beamSection} from '@this-rs/3d/structures';

const beam = {spanM: 2, widthM: .1, heightM: .2, densityKgM3: 700};
const loads = [{positionM: .5, forceN: 981}];
const result = beamResponse(beam, loads, 11e9);
const cut = beamSection(beam, loads, 11e9, .5);
```

```rust
use this_3d::structures::*;
let beam = RectangularBeam {
    span_m: 2.0, width_m: 0.1, height_m: 0.2, density_kg_m3: 700.0,
};
let loads = [PointLoad { position_m: 0.5, force: LoadN(981.0) }];
let result = beam_response(beam, &loads, PressurePa(11e9)).unwrap();
let cut = beam_section(beam, &loads, PressurePa(11e9), 0.5).unwrap();
```

All inputs must be finite. Lengths, density (kg/m³) and Young's modulus
(Pa) must be positive. Forces (N) must be nonnegative and section and load
positions lie in the closed interval [0, L] measured in metres from the
left support. Invalid inputs return a Rust `CheckError` or throw a JavaScript
`RangeError`. A `NumericalRange` error indicates an unrepresentable result
or intermediate value. Use ordinary physical scales for binary64 arithmetic.

In this example the reactions are 873.09 N on the left and 382.59 N on the
right. The shear immediately to the left of the load is 804.42 N and to the
right is −176.58 N. The maximum moment, 419.3775 N·m, occurs at the load.
The maximum downward displacement, approximately 0.194291 mm, occurs at
0.905752 m. Moving the same force to midspan gives equal reactions of
627.84 N and a maximum deflection of 0.261972 mm at 1 m.

## Calculation

For span L, width b and depth h in the bending plane, A = bh, I = bh³/12,
W = ρALg with g = 9.81 m/s². Upward reactions sum to W + ΣF. Each point
force at a distance a adds F(L−a)/L and Fa/L respectively. Shear V is the
left reaction less downward loads to the left of the cut. The two limits
include the jump at a point force. The exterior limits beyond the supports
are zero. Sagging moment M and downward displacement y are positive.

For t = x/L, u = t(1−t), self-weight contributes WL u/2 to M and
WL³ u(1+u)/(24EI) to y. With p = min(x,a)/L, q = (L−max(x,a))/L, a point
force contributes FLpq to M and FL³pq(1−p²−q²)/(6EI) to y. The implementation
factors the last parenthesis to preserve small end distances and uses
compensated sums to retain small terms when loads balance. The slope dy/dx
is dimensionless. Both V = dM/dx and the slope decrease because the loads
act downwards and EI y″ = −M. Bisection finds each peak, including a jump
across zero shear, independently of any visual sampling grid.

Peak bending stress is 6 max(M)/(bh²). Peak shear stress is 3 max(|V|)/(2A).
Both stresses are in Pa. The original Rust `beam_check`, `shear_check` and
`column_check` remain available for the strength diagnostics they perform.

## Validation

```sh
cargo test --locked --test beam_response --test structures
node --test web/test/structures.test.mjs
node scripts/check-structures-parity.mjs
```

The tests cover the central and uniformly distributed closed forms, an
independent integration of the eccentric-load moment at 33 sections,
support loads, reflection symmetry, force and moment balance, and invalid
data. The parity check compares all 14 returned quantities for 1,024 load
and section cases, plus nine error classifications.
