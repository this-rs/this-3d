# Native, installed Node and installed browser first-difference witness

From the repository root with Node 24, a Rust toolchain and Chromium:

```sh
cargo build --locked -p this-3d-native-world
npm ci --prefix web --ignore-scripts
node --test web/test/native-first-difference.test.mjs
THIS_3D_NATIVE_RUNNER="$PWD/target/debug/this-3d-native-world" \
  CHROME_PATH=/path/to/chromium node web/scripts/abi-runtime-witness.mjs
```

Omit `CHROME_PATH` when using Playwright's installed browser. The runner packs
and installs a fresh temporary npm consumer with `--omit=peer`, verifies that
Three.js is absent, and bundles its actual public `@this-rs/3d/world` entry for
a headless Chromium page. Only the two needed loopback resources are allowed.
The native CLI, the installed Node module and the installed browser module run
the same committed 120-tick rigid-world fixture. The fixture includes a falling
sphere, a kinematic lift and a despawn; the runner checks that the outputs are
not inert. The native-conformance CI retains all of its previous tests.

The portable comparator keeps the existing Euclidean position gates
(0.01 m for `ball`, 0.00002 m for other poses and despawn locations) and
the existing 0.0002 sign-invariant quaternion chord gate. Ordered discrete
fields and events are exact. The Node/Chromium pair compares declared numeric
pose and despawn components without tolerance or quaternion sign conversion.
It does not compare the binary representation of signed zero in pose values.
Scope is the declared fields of `this-3d.native-conformance/1`, not a complete
schema validator or a portability claim about opaque physics state.

A difference reports fixture, reference and candidate backend, tick, optional
entity, field path and the two scalar values. For a failed vector norm it
also gives the full vector's norm error and tolerance and points to the
largest component (ties use the first component). Structural failures report
an abbreviated shape instead of embedding whole frames or traces.

The runner independently alters the real browser result at tick 37,
`frames[36].poses[0].position[1]`, and verifies it is refused at that path.
Add `--mutate-browser-axis` to print the same report as a failed command.
The separate unit tests prove the numeric boundary using the next representable
number, nested discrete localization and a foreign trace version. No tolerance
or native/engine format changes, no renderer, and no broad backend, browser or
physics fidelity claim.
