# Budgeted overlap before replacing a rendered GLB view

From `web/`, with local dependencies and Chrome already installed:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-stage-budget.cjs
GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/asset-stage-budget.cjs
```

Omit `CHROME_PATH` for an installed Playwright Chromium. The default backend
is ANGLE/SwiftShader; `GL_BACKEND=default` asks Chrome for its default renderer.
To see the test page, serve `web/` locally and open
`/examples/asset-stage-budget/`. Its canvas is transient; the runner verifies
the sampled handover and teardown.

This is a **host overlap admission** example: unlike [selective eviction
before loading](../asset-residency/README.md), it keeps the entire existing
view while preparing a replacement. Unlike the [first-visible
profile](../asset-first-visible/README.md), it holds two decoded graphs at
once, and makes no timing comparisons.

The 16-placement view uses the six approved synthetic GLBs of the
first-visible profile. The replacement moves one textured cloth to a
separate probe region. The host checks a **2,650,000-byte aggregate ceiling**
on the sum of the old and declared candidate decoded attribute bytes,
then checks the retained CPU geometry array bytes of both graphs. It does
not attach the candidate to the renderer during that check. Shared backing
arrays are deduplicated by identity. No admission promise is made about
peak decode scratch memory, textures, whole-process heap or GPU memory.

1. An extra approved cloth would bring the overlap to 2,838,920 declared
   bytes. It is rejected before starting a candidate build or decoding
   another image; the original scene identity, pixels and counts remain intact.
2. An in-budget candidate adds a digest-approved synthetic GLB with a
   corrupt PNG. Chrome's actual image decoder fails, after the two pictures
   of the candidate decode successfully. Their bitmaps close and the
   reservation is released. The original two remain open, and the same original
   checker and renderer counts are still visible.
3. The valid candidate succeeds. While its graph is detached, the combined
   charge is 2,635,424 bytes and the observed CPU arrays occupy **2,626,944
   bytes**. The unchanged old frame has 24 geometries and 11 textures
   recorded by Three. The host attaches the candidate and verifies its
   actual checker before disposing the old graph; the renderer reports
   **48 geometries and 21 textures during this handover**. These are object
   counts, not a physical GPU peak bound. If a candidate handover fails
   its pixel check, this example restores the old scene.

Chrome 158 and Three 0.187.0 reproduced the old checker at 2,940 warm
pixels, then the new checker at 2,940 in the opposite region on Metal.
After teardown the renderer holds no scene geometry and retains its own
one texture, all 6 successful bitmaps are closed, and all 7 page-local
blob URLs (including the corrupt one) are revoked. No external requests.
This does not measure displayed-frame timing, stalls, production memory,
resource reclamation by the driver, or network streaming.
