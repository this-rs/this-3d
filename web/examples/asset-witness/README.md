# Skinned asset browser witness

From `web/`, install dependencies with `npm ci --ignore-scripts`, then run:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-witness.cjs
```

Omit `CHROME_PATH` to use Playwright's installed Chromium. The script starts a
loopback server and launches a fresh browser session. For an interactive demo,
serve `web/` locally and visit `/examples/asset-witness/`. The page runs once
and offers **Run again**.

The original GLB is built from checked-in literals, pinned by SHA-256, and
contains a two-bone skin, the named `wave` clip, and a 2×2 embedded checker.
The test decodes it in Chrome and samples ticks 0, 60 and 120. It verifies
that both checker colors draw, that the colored pixels move at the middle
sample without moving the mesh or entity transforms, and that they return.
The same scripted movement stops a walker at the fixed compound collider.
All 120 physics receipts and the final walker position must match a separate
headless run. Once the modules load, the test denies routed requests;
Chrome's network trace may only show a same-origin in-memory `blob:` decode.

This is an explicit host binding in a demo, not new world or SceneV2 syntax,
and not a claim that arbitrary GLBs or all browser/GPU combinations work.
