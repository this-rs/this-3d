# Abandon a pending asset mount

The two asynchronous SceneV2 entry points, `buildSceneV2WithAssets` and
`mountSceneV2WithAssets`, accept an optional `signal`:

```js
const pending = new AbortController();
const viewPromise = mountSceneV2WithAssets(canvas, document, {
  assetCatalog, overlay, signal: pending.signal,
});
// If this request is no longer needed, before adopting its result:
pending.abort();
```

Await or handle the promise rejection. Cancellation is cooperative: it
stops additional GLB decodes and prevents a canceled request from mounting.
A browser decode already underway may need to settle first. Its result,
and other resources that the request already acquired, are disposed before
the canceled request rejects with its abort reason. A view already returned
to the caller still belongs to the caller; abort is not a substitute for
disposing that view. Per-build scene/catalog limits are unchanged; there
is no cross-request scheduler or aggregate memory budget.

From `web/`, with locally installed dependencies and Chrome:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-mount-cancel.cjs
```

Omit `CHROME_PATH` to use an installed Playwright Chromium. In this offline
witness, Chrome really decodes the embedded checker PNG of three approved
assets, one each. The test pauses delivery of the second bitmap, aborts the
request,
and mounts a newer request on the same canvas. After the old decoder
returns, only the replacement label is present, its framebuffer is
unchanged, both old bitmaps are closed, and the abandoned third decode
never starts. The replacement bitmap closes only on its own disposal. No
network assets or timing expectations are involved.

Negative control on the original engine at `e332717`, where the three
placements were of one asset: the same request
ignores cancellation and resolves with a mounted stale view. Chrome
shows three stale labels beside the replacement, four decodes instead
of three, and an additional canvas context request. The runner asserts
rejection instead, with no stale DOM or WebGL mount. It does not
claim to interrupt native decoders or reclaim physical GPU memory, nor does
it replace tests of an app's own request and view ownership policy.
