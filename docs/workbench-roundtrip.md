# Workbench to physical replay

Run the browser → host → browser round-trip from the repository with Node 24,
the web dependencies and Chromium:

```sh
npm ci --prefix web --ignore-scripts
CHROME_PATH=/path/to/chromium node web/scripts/workbench-roundtrip.mjs
```

Omit `CHROME_PATH` when using Playwright's installed Chromium. The runner
packs/installs the local engine, then opens the actual workbench in Chromium.
It clicks the visible gate, changes Y from 1 to 1.8 m using Enter and reads
the explicit Export JSON text. The host parses those exact exported bytes and
embeds the SceneV2 data in the World; it does not calculate the edit again.
The World uses an authored fixed box collider bound to the same `gate` ID.
The unedited control is also exported through the workbench, with the same
World ID, recipe and collider specification.

One cooked level must block the moving ball before the gate; the other must
cross the finish sensor. The cooked replay drives both the installed headless
World and real Chromium viewer with 48 ticks and 8 accepted wrenches. It restores
a same-runtime checkpoint at tick 24, compares accepted receipts exactly and
checks every sampled pose component within 2e-6 (m for position;
dimensionless for rotation). The viewer shows the resulting ball position and
the browser test measures the difference in actual composited pixels.

No automatic editor writes: the test operator copies the output into the
host admission step. The cooker writes only to disposable test files. The
repeat cook must be byte-identical. An invalid position leaves the previous
export intact; a separately copied scene with a broken collider binding fails
World admission and cannot replace the last valid pack. The viewer receives
only the admitted document. No new runtime or network contract, production
editor, browser cooker or general physics accuracy claim.
