# Isolated cube/plane geometry (F3 prototype)

**This is not a VOF advection method or a free-surface fluid solver.** It is a
dependency-free Rust `no_std`, allocation-free geometry experiment, in its own
workspace. The parent crate, solver, transport, fraction, docs and exports are
unchanged. No root integration is proposed here: material PR #106 owns
`src/lib.rs`; shared-flux PR #112 owns the fluid paths. A later integration PR
requires independent review, exact-head CI and a fresh overlap/base audit.

PO plan `f5c5745d-59e5-4267-a630-1c01a6b7420b`, surface task
`9b476a68-747f-4d61-bfd1-1bd2c8a8d17a`, geometry step
`0a3eca65-1fad-4061-8b2c-0f142ab82bbe`. Base: fetched remote main
`b3a23a431bb3024ebef2aa97710b2c3fd2868921` (F1 #111).

## Geometry, orientation and units

For `u` in the unit cube `[0,1]^3`, let

```
m_i = n_i / max_j(abs(n_j))
r_i = u_i if m_i >= 0, otherwise 1-u_i
liquid side: sum_i abs(m_i) r_i <= t
S = sum_i abs(m_i)                 (1 <= S <= 3)
```

`CubePlane::new(n)` stores `m` in the original coordinate order. The API's offset
`t` is measured from the **minimum-projection corner**, in max-normalized
projection coordinates. It is not a Euclidean distance, not a centered offset,
and not the original unscaled plane intercept. In original cube coordinates the
same half-space is `m·u <= t - sum_{m_i<0} abs(m_i)`.
For example `n=[0,-1,0]`, `t=1/4` retains `u_y >= 3/4`, with volume `1/4`.
Signs change orientation, not the volume at the same corner offset.

For a physical **cube** of side `h` and origin `x0`, `u=(x-x0)/h`; returned `V`
is dimensionless and physical liquid volume is `h^3 V`. If the caller starts
from `N·x <= d`, then `m=N/max(abs(N))` and
`t=(d-N·x0)/(h*max(abs(N))) + sum_{m_i<0} abs(m_i)`.
That conversion, its cancellation/overflow checks, and non-cubic cells are **not
implemented**. This API avoids pretending that tiny original physical normals
have a meaningful absolute threshold. Any finite nonzero scale, even wholly
subnormal, is accepted; a nonzero component that would become zero during
rescaling is explicitly rejected, not silently deleted.

Distinguish the exact sum `S` of the stored coefficient magnitudes from
`s = support()`, its binary64 approximation. For finite offsets, `t<=0` returns zero and
`t>=s` returns one. The latter is a numerical endpoint, **not proof that the
cube is full**. For example, take `n=[q,q,1]`, `q=2^-54`, and `t=1`.
The support rounds to 1, but the omitted thickness above each `(x,y)` is
`q(x+y)`: its integral over the square is exactly `q`. Thus `Ok(1)` differs
from the real volume by only `2^-54` while missing a genuine cut. The forward
tests measure **absolute volume error**, not exact intersection topology.
NaN and infinity are rejected in all inputs. Signed zero normal components are
ordinary zero; an all-zero normal is invalid.

## Direct derivation (not the published analytic inverse)

Reflect the negative axes and permute the absolute normalized weights to
`0<=a<=b<=c=1`. Integrate first along the largest-component coordinate:

```
V(t) = integral_[0,1]^2 clamp(t-a*x-b*y, 0, 1) dx dy
     = I(t) - I(t-1)
I(q) = integral_[0,1]^2 max(q-a*x-b*y, 0) dx dy.
```

Here `clamp`/`max` describe the exact half-space integral, **not an after-the-fact
repair of computed volumes**. `I(q)=0` for `q<=0`; for `q>=a+b`,
`I(q)=q-(a+b)/2`. Otherwise clip the counterclockwise square with the single
half-plane `q-a*x-b*y>=0`, retaining at most five vertices. At a strict edge
crossing use `lambda=h_inside/(h_inside-h_outside)`, whose denominator is a sum
of opposite-sign magnitudes, not a cancellation. The height at that analytic
intersection is zero. Zero-height square corners are included once, not
duplicated. Triangulate the convex polygon as a fan; each triangle contributes
`area * (h0+h1+h2)/3`. This is exact for an affine height in real arithmetic.

There is **no division by a small normal component or product**. Exact zero
components require no dimension-switch epsilon. In real arithmetic symmetry
gives `V(t)=1-V(S-t)` and `V(S/2)=1/2`; the code uses the rounded `s` in both.
Lower-half subtraction involves only bounded integrals; the small near-corner volume does
not come from subtracting nearly full cubes. No trigonometry, square/cube roots,
generic 3D polyhedron topology, third-party numerical library, or heap storage
is needed.

The cube-plane reconstruction problem and analytic/iterative alternatives are
discussed by [Lehmann & Gekle (2022), DOI
10.3390/computation10020021](https://doi.org/10.3390/computation10020021).
The routine here derives the simpler square integral directly; it does not
claim to implement or match their optimized analytic inverse or performance.

## Inverse, stopping rules and precision limits

Given a direction and `C` in `[0,1]`, `reconstruct(C)` bisects the lower tail
`min(C,1-C)` on `[0,s/2]`. In exact arithmetic the volume is strictly
increasing in the interior, so the root is unique. Stop on an exact computed
fraction hit, adjacent representable offsets, or a bracket width no greater than
`16*EPSILON*midpoint`. A hard limit of **1100** evaluations also covers
subnormal axis offsets. The actual *returned* offset (after upper-tail
reflection) is re-evaluated by the public forward method. Success requires an
absolute fraction residual `<=64*EPSILON` (`1.4210854715202004e-14`);
`Reconstruction` reports offset, achieved fraction, signed residual and count.
These are checks against the implemented forward function, not an interval
proof of all binary64 roundoff. Independent oracles separately check that
function below. Numerical non-monotonicity is not repaired; a failed check
returns an error.

For `C=0`, `1/2`, `1`, the chosen offsets are `0`, `s/2`, `s`. A zero
reported residual certifies agreement with the forward method at that offset,
not the exact position of a physical interface.
There is no clipping, epsilon deletion, parameter fitting or changed tolerance
after a measurement. For `0<t<s`, a computed zero or one returns
`UnresolvedVolume`. This rejection need not mean the exact volume would round
to an endpoint: for `n=[0,2^-53,1]` and the binary64 predecessor of 1, the
exact deficit is `3*2^-54` and the correctly rounded volume is still below 1.
Arithmetic/inverse failures are explicit too.
E.g. diagonal `n=[1,1,1]`, `t=2.999999` has a nonzero deficit approximately
`1.667e-19`, smaller than a binary64 ULP next to 1, and is **rejected**, not
accepted as full. `t=1e-200` underflows the diagonal volume and is rejected.

Small representable *lower* fractions can still be resolved (tested down to
`1e-300`; axis subnormal `f64::from_bits(1)` too). Relative accuracy of small
tails is **not certified**: reflection near the upper support can lose offset
digits, and absolute residual certification is weaker than relative tail
certification. No general claim of every finite orientation/offset succeeding
is made. There is no coupled mass-conservation claim for a simulation.

## Fixed gates and independent tests

Before implementation/measurement, PO note
`5fcf9faf-76f3-4bcc-9474-8cfdf247eb47` fixed these gates:

| Check | Gate |
| --- | ---: |
| Forward analytic/exact-rational absolute error | `2e-13` |
| Complement / permutation discrepancy | `2e-13` |
| Eight-subcube conservation absolute defect | `5e-13` |
| Largest allowed sampled monotonic decrease | `2e-14` |
| Inverse actual forward absolute residual | `64*EPSILON` |

Ten integration tests cover all axes/signs, the diagonal simplex and
Irwin–Hall CDF, two-component triangle, dominant-axis slab, independent known
inverse offsets, normal scaling/subnormals/extreme aspect ratios, corners and
one-ULP neighbors, rounded vs. geometric endpoints, NaN/infinity, explicit
underflow rejection, complement symmetry, coordinate permutations and sampled monotonicity.

`tools/rational_oracle.py` uses **Python standard-library exact fractions**, not
the production polygon formula. For the `d` nonzero weights it evaluates

```
V(t) = sum_{A subset axes} (-1)^|A| max(t-sum_{i in A} w_i,0)^d
       / (d! product_i w_i).
```

It converts the actual binary64 rescaled inputs to rational numbers before
arithmetic, then rounds the result once. Thus tiny weight products and severe
cancellation are harmless in this *oracle*, unlike in a floating implementation
of that formula. The tracked fixture has 1530 cases: 80 deterministic integer
directions plus 10 fixed axes/diagonals/tiny-weight directions, offsets over the
support, near corners and at topology transitions. It is regenerated byte for
byte in CI. Of these, **85** are verified explicit endpoint-precision rejections
(the independent exact result itself rounds to 0/1), not successful volumes.

The initial test harness wrongly unwrapped such documented errors; it was
corrected to check rejection without changing the kernel or thresholds.
Subdivision tests on 28 directions and 129 offsets separately expose **two**
cases with an unresolved near-full child. They do not silently replace a failed
child with a volume: they propagate a visible interval using the independent
complement bound `V(tau)<=tau^2/(2*b*c)` in the two largest directions. Its
maximum interval width is `5.191e-26`; those are interval conservation checks,
not evidence that the strict API could return every child.

Measured locally (debug, aarch64 Apple, Rust tests):

| Quantity | Observed maximum |
| --- | ---: |
| Forward successful exact-rational error | `3.331e-16` |
| Diagonal CDF error | `2.221e-16` |
| Complement discrepancy | `2.221e-16` |
| Subdivision defect including explicit intervals | `2.221e-16` |
| Sampled monotonic decrease | `0` |
| Inverse absolute residual | `1.666e-15` |
| Bisection evaluations | `1045` (extreme tail), budget `1100` |

These are finite test-set measurements, not a universal proof or calibrated
fluid validation. No tolerance was relaxed to obtain them.

## Cost and reproducibility

`CubePlane` stores seven f64 values (56 bytes). Each square integration has four
input vertices plus at most five output vertices (216 bytes of explicit local
array data), at most four edge tests/two intersections and three triangles.
Actual compiler stack high-water is not measured. A forward query does at most
two such integrals, independent of any grid resolution. An inverse does at most
1100 forward lower-tail evaluations plus one final certificate query. No
allocation or caller scratch is required. This is a conservative bounded first
implementation, **not an optimized per-cell throughput claim**. Any future
`N`-cell use adds `O(N)` forward or at most `O(1100 N)` inverse work; normal
estimation, pressure and transport are absent.

From the repository root:

```sh
python3 experimental/interface-geometry/tools/rational_oracle.py --check
cargo fmt --manifest-path experimental/interface-geometry/Cargo.toml --all -- --check
cargo test --locked --manifest-path experimental/interface-geometry/Cargo.toml -- --nocapture
cargo test --locked --release --manifest-path experimental/interface-geometry/Cargo.toml -- --nocapture
cargo clippy --locked --manifest-path experimental/interface-geometry/Cargo.toml --all-targets -- -D warnings
cargo check --locked --manifest-path experimental/interface-geometry/Cargo.toml --target wasm32-unknown-unknown --lib --no-default-features
cargo build --locked --release --manifest-path experimental/interface-geometry/Cargo.toml --target wasm32-unknown-unknown --lib --no-default-features
RUSTDOCFLAGS='-D warnings' cargo doc --locked --manifest-path experimental/interface-geometry/Cargo.toml --no-deps
```

The dedicated `Isolated interface geometry` workflow runs this crate explicitly,
checking out the exact PR head. Parent-workspace tests alone do **not** exercise
it. Root export/integration, normal estimation from cell fractions, geometric
face fluxes, liquid pressure feedback, surface tension, walls/contact angles,
multi-cell interface consistency and still-water/wave/dam-break validations
remain separate work. The overall free-surface task stays in progress.
