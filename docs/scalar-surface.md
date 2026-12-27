# A surface from scalar samples

`@this-rs/3d/scalar-surface` extracts a piecewise-linear approximation of a threshold of an already sampled scalar field. It is a geometry operation, not a solver for the field, its motion, or a living system.

```js
import {extractScalarSurface} from '@this-rs/3d/scalar-surface';

const mesh = extractScalarSurface({
  nx: 4, ny: 4, nz: 4,
  spacingMetres: .5, originMetres: [-1, -1, -1],
  values: Array.from({length: 64}, (_, c) => c % 4 < 2 ? -2 : 2),
  valueUnit: '1', threshold: 0, inside: 'above', boundary: 'open',
});
```

The samples are at cell centres, indexed by `i + nx*(j + ny*k)`, in a uniform cubic grid. Their unit and the threshold are explicit. Equality belongs to the inside for either sense. Coordinates are returned in metres, with outward area-weighted normals from the returned positions. An open boundary has no caps; a contained boundary refuses inside outer samples; clip caps the domain with separate face normals. Empty output has no vertices or triangles and is not closed.

There are at most 1,048,576 samples and triangles, with a default triangle budget of 262,144. Nonfinite values, invalid coordinates, non-manifold links and unrepresentable strict crossings are refused. Exact positional welding checks connectivity and orientation, not geometric self-intersection. Very large origins can round positions. There is no guarantee of exact analytic shape, volume conservation, arbitrary internal creases or sub-cell accuracy at arbitrary scales.

The [Node witnesses](../web/test/scalar-surface.test.mjs) measure decreasing radial and volume errors for exact ellipsoid samples at 20, 40 and 80 cells per axis (not a general convergence theorem), exact planar cap edges and normals, and rejection of invalid input. They include eight unchanged historical liquid geometry digests. The installed consumer checks an open plane and a refused contained boundary. The liquid-only fraction correction is not applied to scalar values.

Browser rendering, native Rust and Leptos integration are not qualified by these tests. No biological interpretation or temporal transport is implied.
