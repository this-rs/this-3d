# Approved GLB variants on one world entity

From `web/`, run:

```sh
npm ci --ignore-scripts
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-variant-lod.cjs
```

Omit `CHROME_PATH` to use Playwright's installed Chromium. The script starts a
loopback server and launches a fresh browser session. For an interactive
demo, serve `web/` locally and open `/examples/asset-variant-lod/`. Use the
camera buttons to switch models, then run and replay a walk into the gate.

The two original, synthetic GLBs are generated locally from checked-in literals
and approved separately by SHA-256. The world document names only the detailed
model and its independent compound collision proxy. The host mounts the
document with `mountSceneV2WithAssets`, builds the alternative with
`buildSceneV2WithAssets`, and puts both loaded roots under a presentation-only
group on the same gate. `createAssetLod` switches visibility, not transforms,
colliders, entity identity, or checkpoint data. Maintain ownership of both builds
until done, and dispose the LOD controller and both builds on teardown.

The Chrome witness measures actual colored framebuffer pixels at camera
distances 5, 6.7, 7.2, 6.3 and 5.8. The 6.5 threshold has a 0.5 hysteresis band.
Only the magenta 144-triangle marker is visible near the gate; only the cyan
8-triangle marker is visible far away. The counts come from the visible model
geometry, not GPU timing or estimated frames per second. A separate headless
world and an initial-checkpoint restore agree with all 120 rendered-world
receipts and the final poses, while restore is shown from a different camera
path. No asset network requests are permitted after modules have loaded.

This is an example of a host-level policy. It does not add LOD fields to JSON,
change simulation behavior, or benchmark production models.
