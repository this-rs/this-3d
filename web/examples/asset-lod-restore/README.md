# Stage a GLB LOD during WebGL context loss

From the repository root with installed web dependencies:

```sh
CHROME_PATH=/path/to/chrome node web/scripts/asset-lod-restore.cjs
```

This offline Chromium witness uses three previously approved synthetic GLBs,
one visible SceneV2 mount, and a detached candidate. It combines context
recovery, shared assembled residency and GLB LOD selection:

1. Show the authoritative body's magenta, 144-triangle detail model beside
   a separate textured checker. Suspend drawing on a real
   `WEBGL_lose_context` event (ticks 40–90).
2. Admit the cyan, 8-triangle variant detached while the renderer remains
   lost: assembly count 1 → 2, material count 4 → 6, geometry backing bytes
   20,168 → 20,324, decoded texels unchanged (4). Refuse a second copy at
   8 > 6 material objects; the staged and original assemblies stay admitted.
3. Restore the first held frame before attaching the candidate. The same
   magenta model and checker pixels reappear with the original background,
   at the held walker position, without decoding another image.
4. Catch up the display to the current world pose and sample distances
   5, 6.7, 7.2, 6.3, 5.8. The 6.5 threshold with 0.5 hysteresis produces
   detail/detail/simple/simple/detail. Real magenta/cyan framebuffer samples
   distinguish the variants; the triangle count refers to the visible
   gate geometry, not renderer draw calls.
5. The 120 receipts, including 67 blocked ticks, agree with a separate
   headless world. The gate pose and checkpoint source identity stay fixed.
   Remove the presentation variant before disposing its owning assembly.
   Both geometry resources dispose once, the bitmap closes, the single
   temporary blob URL is revoked, and both residency accounts return to zero.

Only the view's presentation and the camera change. This fixture is not a
general renderer handover, a guarantee of frames while context is lost, or
an eviction policy: both LOD assemblies remain owned until explicit cleanup.
It does not establish hardware GPU memory usage, Safari or mobile behavior.
CI verifies structure and framebuffer distinctions without timing thresholds.
