# World runtime conformance

Run `npm ci` in `web/`, then `npm test`. With Chrome installed, run
`CHROME_PATH=/path/to/chrome node scripts/world-conformance.cjs`. With managed
Playwright Chromium installed, omit the executable override.

The same synthetic document and ordered commands run through the public
`createWorld` API in Node and Chrome. The fixture checks actor obstruction and scoped
visibility, the exact poses of a moving platform, a despawn tombstone, and
continuation after snapshots at ticks 0 and 80. The comparison reports the
first divergent tick and field. Browser requests are restricted to known
loopback files; no renderer or Three.js is loaded by the fixture.

This is exact equality of the JSON trace for the pinned Rapier WASM runtime and
the tested workloads, not numerical validation of arbitrary physics, a test of
cross-version snapshot compatibility, or proof of native Rust world parity.
The trace is an independently consumable fixture; a future native runner can
implement the same document/receipt contract and declare its numerical tolerances.

## Committed transforms and CSS-pointer queries

The same browser command also runs the spatial browser witness. A synthetic
kinematic body translates while the host copies its committed pose into a
SceneV2 view. Playwright delivers actual pointer events to an offset CSS
viewport. The matching Node trace uses the same pointer coordinates. This fixture's
orthographic camera maps a 500 × 200 CSS-pixel rectangle at (137, 59)
to world x ∈ [−5, 5], y ∈ [0, 4], with query direction −Z. That
fixed camera mapping is explicit in the witness; it is not a general
pointer projection or automatic scene-to-physics adapter.

The visual envelope has one stable scene ID, but the rigid body has two
separate collision parts with an open middle. At ticks 0, 4, 8 and 12,
the witness checks both physical parts, the visible-only middle and
badge, and empty space. The surface ray, finite sphere sweep, and
sphere overlap must agree on physical identity where applicable; the
sweep reports the sphere centre, not the surface point. Fresh execution
and same-build restoration at ticks 4 and 8 give the same query trace.
Positions returned by the browser witness are rounded to 10⁻⁸ m for
comparison; IDs, ticks and collider parts are exact. The page uses Three
CPU picking and DOM input, not a WebGL framebuffer or GPU validation.
