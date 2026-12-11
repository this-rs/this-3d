# Partial texture decode cleanup

With dependencies and Chrome already installed, run from `web/`:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-partial-cleanup.cjs
```

Omit `CHROME_PATH` to use an installed Playwright Chromium. The runner serves
the test from loopback, allows only local modules at bootstrap, and checks
that subsequent activity consists of page-local `blob:` decodes. It does
not fetch a GLB or other asset from the network.

The digest-pinned synthetic GLB references an embedded base-color map and
an embedded normal map in one material. The positive control loads and
disposes both maps through the public SceneV2 build. The negative control
uses one valid PNG and one invalid PNG with an admissible header in the
**same GLB**. Both the direct loader and SceneV2 must reject the failed
decode, revoke both blob URLs, and close the successfully decoded sibling
bitmap. Chrome exposes closure as zero bitmap dimensions; the browser test
holds each original bitmap briefly to observe that state, rather than
assuming garbage collection or measuring memory.

This covers a GLTFLoader parse that returns a graph with a missing texture
and is then rejected by this-3d. The cleanup operates on the resources
reachable from that returned graph. It does not establish cleanup of
unreachable allocations if GLTFLoader itself rejects before returning.
