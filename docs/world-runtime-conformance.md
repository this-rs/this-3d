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
