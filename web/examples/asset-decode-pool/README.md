# Optional host-owned GLB decode capacity

Async SceneV2 builds already decode a single scene's GLBs sequentially.
An application using several independent builds or mounts can opt into a
shared host-owned pool:

```js
import {createAssetDecodePool, mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';

const decodePool = createAssetDecodePool({maxInFlight: 1, maxQueued: 4});
const results = await Promise.allSettled([
  mountSceneV2WithAssets(leftCanvas, leftScene, {assetCatalog, decodePool}),
  mountSceneV2WithAssets(rightCanvas, rightScene, {assetCatalog, decodePool}),
]);
```

Handle each result and dispose each successfully mounted view when finished. Each pool's `stats()` returns fresh
`{active, queued}` counts. Without a pool, the current independent-mount
behavior is unchanged. With a pool, admission is FIFO, queue overflow
rejects with `RangeError`, and an aborted queued job rejects with the
caller's reason without entering the decoder. Aborting a running job does
not release its lease early: the top-level GLB load must settle. Discard
any scene resources it returned before the next queued GLB can start.
Other pools do not share capacity.

The unit is **one top-level GLB load**, not one mount or one bitmap. A GLB
can launch multiple image operations. The pool does not claim to control
internal decoder work that is not represented by the load promise (for
example after a parser rejects early), does not count mounted views, and
is not a limit on bytes, CPU, browser heap, or physical GPU memory. The
existing per-build catalog and SceneV2 limits still apply.

## Offline Chrome witness

From `web/`, with local dependencies and Chrome installed:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-decode-pool.cjs
```

Omit `CHROME_PATH` for installed Playwright Chromium. Default backend
is ANGLE/SwiftShader; `GL_BACKEND=default` asks Chrome for its default
renderer. There is no network asset or timing threshold.

Two unpooled mounts can enter the native bitmap loader while delivery
of the first bitmap is held. With a one-slot, one-waiter pool, the
extra job is rejected and an aborted queued job leaves no URL/bitmap.
Canceling the active job still leaves one occupied slot; when its
native result is released, the first bitmap closes **before** the next
GLB begins. That GLB has a digest-approved corrupt PNG and fails in
Chrome's actual decoder. Capacity returns to zero, then a later valid
mount draws both checker colors and disposes normally. The test pauses
delivery of a real decoded bitmap, not the physical decoder itself.
