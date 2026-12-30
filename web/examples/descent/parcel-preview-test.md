# Measured source parcel, fixed-camera qualification only

This witness combines the actual #437 Nadir scene and source buildings, exterior
shader, sign atlas, procedural terrain/rivers/bridge/sky and daylight with a
native-authored #454/#455 asset for one actual source cafe. It does not expose
arbitrary asset loading or let a player enter a building. The exact native file
digests are pinned; the public asset catalogue remains unchanged. Missing,
modified, unapproved or undecoded assets fail before the preview index changes.

The target's 716 legacy facade/filled-block triangles are omitted from this
preview only after the actual asset and metric source contract are validated.
The other 19,016 generated waterfront triangles, original 61 plot identities,
material atlas, streets, adjacent buildings and physical obstacles are kept.
The measured scene receives the actual Nadir shadow map; this WebGL witness is
not the native Metal renderer and does not establish indoor global illumination
or photorealism. Camera is the same local eye/aim and 60° FOV as the native
qualification, with Nadir's own near plane.

Procedural planting is admitted against the actual source building footprints
before residence/instancing; both meadow LODs and separately generated habitat
sprouts use conservative growth envelopes. An independent metric rectangle
oracle checks every actual root in the home-chart preview. Original random
streams and outside plant records are preserved; no graphical clipping.

## Reproduce

Install locked browser dependencies in this checkout's web directory.
From exact source d3f46e0851f963258b3b8d99d7bd91c1943f531a, save the original
web/examples/descent/waterfront.js as waterfront-reference.js beside the
candidate module (Git blob 6a283274d56361d20212f9df5218e63f615922a3). Then:

    node web/test/waterfront-ownership-candidate.mjs web/examples/descent/waterfront-reference.js
    node --test web/test/descent-{grove,habitat,meadow,plant-light,waterfront}.test.mjs

Generate pinned input assets from #454 commit
6a051505f75d8111c950ad632f195d5896a3a4e5 and #455 commit
3d93a69e835dc116ed4ce8cefcc82a767cdde2a5 (see
.github/workflows/nadir-parcel-preview.yml for exact Cargo commands and paths).
The GLBs are deliberately not committed here. With an installed Chromium
headless binary (official Playwright installation, or explicit local
CHROMIUM_BIN), run from this repository:

    node web/test/parcel-preview-browser.mjs --decode-only
    node web/test/parcel-preview-browser.mjs baseline.png
    node web/test/parcel-preview-browser.mjs material-455.png --materials455

The test logs exact adapter, camera, geometry and vegetation receipts. Browser
software rendering is permitted for a visual witness; it does not qualify
performance or native Metal equivalence. The native material A/B independently
compares original POSITION/NORMAL/index bytes and all node transforms/lights
before admitting the variant; UV/material maps are the intended changed input.
No live physical entry, stairs or merge are qualified.
