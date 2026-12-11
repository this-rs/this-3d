# Synthetic read-only interface consumer

This is a downstream browser contract, not part of the engine or a
dashboard product. The witness contains two invented rooms with locally
provided light and temperature readings. There is no Home Assistant
connection, device control, live integration, real home layout, or
account data.

From the repo root, with Node 24, npm registry access and Chromium:

```sh
CHROME_PATH=/path/to/chromium node scripts/check-interface-consumer.mjs
```

The check packs the root npm package and installs that tarball in a temporary
consumer alongside Three 0.183.2 and Playwright Core. It serves only a small
loopback list and verifies that the page requests nothing else. No package is
published. It launches an ordinary visual context (software WebGL is fine)
and a second Chromium instance with WebGL disabled.

- **Visual:** the host owns four stable node IDs and maps picks to the
  corresponding room. A trusted pointer selects a light; a 320 CSS-pixel
  viewport remains usable and a second pointer selects a different room.
  Updating the simulated light changes an actual framebuffer pixel, and an
  updated sensor value appears in the text. Across resize and all updates,
  the same SceneV2 mount, objects and geometry references stay live. The
  final unavailable marker still selects the same host-owned ID.
- **Text:** room buttons and named readings remain available without WebGL
  or loading any engine/Three modules. Tab and Enter operate room selection at
  320 px; the selected state is exposed in text and via `aria-pressed`.
  Current, stale last value, and unavailable are separate readings; updates
  do not displace keyboard focus. Readings are host-provided, not engine policy.
- **Dispose:** the visual variant releases all four geometries and clears its
  scene map. Both variants tear down host listeners; a disposed host rejects
  later updates.

This is a bounded test of public consumption, explicit ownership and DOM
fallback. It is not a comprehensive accessibility audit, a mobile-device
test, a GPU performance benchmark, or validation of a real telemetry source.
