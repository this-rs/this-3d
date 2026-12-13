# Écluse: isolated World + actual browser view

Tested with the locally packed and npm-installed `this-rs/this-3d` commit
`5149d4f0918f8f59c459dfb262957869014f2d6a`, Three.js 0.187.0, Node 24.24
and Chromium 158 (SwiftShader). Install from the vetted pack in the parent
directory, without publishing anything:

```sh
npm install --ignore-scripts --no-save ../this-rs-3d-0.1.0.tgz three@0.187.0 esbuild@0.28.2 playwright-core@1.66.0
node test-gate.mjs
CHROME_PATH=/path/to/chromium node test-gate-browser.mjs --artifact HANDOFF.json
```

With no artifact flag, Node and Chromium independently run the same fixture
and must agree on every accepted tick receipt and pose. An artifact must
carry `{scene,experiment}`; the test first admits it by exact comparison
with the installed Node witness, then draws that supplied JSON without
reconstructing the browser world. The browser test captures visible WebGL
centroids on both a wider and a narrow canvas, without opening a listening
network server. Screenshots are optional via `GATE_SCREENSHOTS` pointing
at an existing local directory.

## Host contract

- `createGateHost()` opens an empty-lock revision 0. The water material is a
  cosmetic plane; there is no water solver, sensor theory, or LLM claim here.
- `await preview({baseRevision,id:'ecluse',behavior:'raise-on-sensor'})` uses
  SceneEditor, pairs one visible box with exactly matching Rapier collider
  extents, checks that committed geometry occupies the proposed gate position
  in an isolated World, and returns detached `{proposal,baseRevision,scene,collider}`.
- `await commit({baseRevision,proposal})` repeats admission, checks the
  revision and proposal, then replaces the revision-zero fixture World in
  a single publish step. It returns the detached `snapshot()`;
  `{revision, scene, worldTick, documentDigest, behavior}`. The prototype
  admits one gate, not unrestricted editing or production authentication.
- `await experiment()` uses independent control and treatment worlds and
  leaves the committed one at tick 0. Rapier reports a sensor enter in the
  closed run; only then does the host recreate the authored World with a
  kinematic raise path starting at the observed tick. The two traces must
  agree exactly through sensor tick 22. In the closed control the buoy
  stops at −0.345 m. With the gate open it passes x=0.5 m at tick 86 and
  finishes at x=3.700 m. Both arms run 150 ticks and hold every receipt.
  This experiments with a known intervention, not live conditional path
  mutation or adaptive policies inside the physics engine.
- `mountGateCanvas(canvas, scene)` mounts real Three/WebGL and returns
  `{resize(width,height,pixelRatio),setFrame(frame),dispose()}`.
  An experiment frame is `{tick,buoy,gate,receipt}`, where the two poses are
  directly taken from the actual World.
