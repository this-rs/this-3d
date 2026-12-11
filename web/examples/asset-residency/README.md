# Selective GLB residency witness

With local dependencies and Chrome installed, run from `web/`:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-residency.cjs
GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/asset-residency.cjs
```

Omit `CHROME_PATH` to use an already installed Playwright Chromium. The runner
serves local modules on loopback and blocks HTTP requests after startup.
The default backend is ANGLE/SwiftShader; `GL_BACKEND=default` asks Chrome for
its default renderer. For a visual run, serve `web/` locally and open
`/examples/asset-residency/`. The west, center and east buttons move the camera.

## What changes, and what stays loaded

The host approves five original, digest-pinned synthetic GLBs: four static
models and an eight-bone cloth with an embedded 128×128 checker. Three sectors
place separate loads of those same five assets. Every sector is built through
`buildSceneV2WithAssets`; the permanent scene, camera and renderer stay alive.

The example policy chooses groups by camera distance, with stable tie-breaking
by ID. It charges every instance using catalog metadata: 454,824 decoded
accessor bytes, 16,384 texture pixels and five instances per sector. The fixed
limits are 950,000 decoded accessor bytes, 49,152 texture pixels and 15
instances. Thus bytes alone block the third sector when the camera is in the
middle and all three are in range. These are explicit **admission charges**,
not GPU bytes, transport sizes, or a hard limit on temporary decoder memory.

A move retires unselected groups **before** reserving an incoming group's
full charge, then decodes and presents that group. A surviving group retains
its same loaded instance. Returning to an evicted sector decodes a fresh
instance from already-approved in-memory bytes; approval and asset IDs do not
change. The example serializes transitions, does not cache evicted wrappers,
and aborts a failed admission without holding its reservation. It is not a
general streaming API, multi-view cache, or world/physics representation.

## Local observation

Chrome 158 and Three 0.187.0, both ANGLE Metal and SwiftShader. On the route
west → center → east → center → west, the center stays resident throughout.
West is evicted and loaded afresh on the return. When two sectors are present,
the reported peak charge is **909,648 bytes**; the actual CPU geometry arrays
held by those sector meshes total **907,624 bytes**. After evicting one sector
and before the next decode, the measured arrays fall to **453,812 bytes**.

Three's live geometry/texture counts go **19 / 5 → 10 / 3 → 19 / 5** on each
swap, and return to the permanent backdrop's **1 / 1** at shutdown. The
backdrop's retained texture is renderer-owned. A paired framebuffer check
hides only the cloths in the same scene, camera and pose, then restores
them. The extra warm pixels therefore come from the cloth draws, not
just the static meshes. Every evicted geometry, map and bone texture receives its
disposal event, and all four observed checker bitmaps close. The four
page-local blob URLs are revoked and no external requests are made.

These observations measure ownership and renderer-managed objects, not
physical GPU allocation or reclamation, whole-process heap/GC, decoder peaks,
network streaming, stalls, or frame timing. The runner asserts structural
invariants only.
