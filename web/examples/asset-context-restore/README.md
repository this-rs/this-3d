# Approved textured GLB through WebGL context restore

From `web/`, with local dependencies and Chrome already installed:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-context-restore.cjs
GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/asset-context-restore.cjs
```

Omit `CHROME_PATH` for an installed Playwright Chromium. Default backend
is ANGLE/SwiftShader; `GL_BACKEND=default` asks Chrome for its default
renderer. For a single local demonstration, serve `web/` and open
`/examples/asset-context-restore/`. This canvas is transient and the view
is disposed at the end. The runner needs `WEBGL_lose_context`; absence of
the extension is reported as unverified, not fabricated restore.

The actual browser loss event suspends drawing of one mounted SceneV2 view.
Its SHA-256-approved synthetic GLB uses an embedded 2×2 checker, a two-joint
skin and a named clip. The independent physical world continues to accept
inputs over ticks 60–100. After the actual restore event, the same view first
renders its held pose and then synchronizes to the current world tick.
The changed physical pose and all 120 receipts match a separate, never
rendered control. There is no claim of rendered frames during context loss.

The structural check compares controlled background samples, checker
pixel counts and location, pose, and resource identity. Framebuffer hashes
are reported for diagnosis only. Both colors must be visible after restore
and sample at the held pose before the animated catch-up. The checker bitmap
stays open for texture re-upload, with one local decode and no external fetch.
On dispose, the checker closes, the geometry/material/map/bone palette
dispose once, and the adapter's restore listener is removed. An attempted
draw after disposal reports `renderer: disposed`.

## Separate negative control: before the adapter fix

On main `7628722`, the same Chrome test (with the mounted-view clear-color
restore listener omitted) reproduced an exact sampled corner regression.
On Chrome 158 and Three 0.187.0 ANGLE Metal, the clear color changed from
RGB `(16, 24, 39)` to `(0, 0, 0)` while the held checker counts and centroid
were unchanged. A pixel diff found 135,550 background pixels changing
to black. This is separate from checking for a missing checker: the
textured asset already recovered, but Three had replaced its background
state. The new public witness asserts the configured color at all four
corners. To repeat the negative control on a disposable checkout, remove
the mounted-view `webglcontextrestored` registration before running the
command above; the held-frame background assertion fails.

This is a deterministic simulated browser context loss, not a physical GPU
reset, display-presentation guarantee, timing claim or memory-byte
measurement. No Safari, mobile or production asset is measured.

## Observed with the fix

Chrome 158 and Three 0.187.0 (ANGLE Metal and SwiftShader) and 0.183.2
(SwiftShader) preserved all four background samples, the held checker pose,
and existing geometry/map/bone resource identities. Metal counted
3,314 red / 3,310 amber pixels with the same centroid before and after;
the test does not require full-frame hash equality. One native bitmap
was decoded, and its sole blob URL was revoked. Disposal closed that
bitmap and removed both registered restore callbacks. All 120 receipts
matched the separate headless run, with the walker reversing from about
−0.21 to −1.54 metres while the view was suspended.
