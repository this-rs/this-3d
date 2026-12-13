# Authored → cooked → played

This installed-package witness edits an existing ball in the synthetic training
yard, cooks the level with the approved triangle GLB and plays it in Chrome.
An untouched control uses the same level ID, camera, inputs and asset.
The browser receives only the selected admitted World plus its GLB closure.
The Node-only cooker and editor are not in its bundle.

From this repository, with Node 24, the web dependencies and Chromium:

```sh
npm ci --prefix web --ignore-scripts
CHROME_PATH=/path/to/chromium node web/scripts/authored-play.mjs
```

If `CHROME_PATH` is omitted, the runner uses Playwright's installed Chromium.
The runner builds and installs a local package tarball in a disposable directory
and resolves its test consumer from that package, not from the source checkout.
The dependency installation may need a registry; the pack and viewer do not.

The browser qualification clicks **Play recipe** and **Replay accepted inputs** on
the actual viewer. It compares all 24 accepted receipts exactly with the installed
headless run. The replay restores a same-runtime checkpoint at tick 12, then
replays accepted wrenches. Every sampled position and quaternion component must
agree within 2e-6 (metres for position; quaternion components are dimensionless).
Only the edited ball moves left at spawn. The runner reads composited WebGL
pixels and checks that its magenta centroid remains visibly left of the unedited
control, before and after the same applied force and gravity. It verifies no
asset/network request beyond the one selected fixture level and viewer.

This is a fixed synthetic recipe and a hosted-consumer integration test,
not a performance benchmark, cross-platform bitwise guarantee, game editor UI,
production content server, or checkpoint migration.
