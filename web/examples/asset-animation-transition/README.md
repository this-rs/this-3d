# Crossfade approved clips on a visual subtree

Use the low-level renderer adapter, `@this-rs/3d/asset-animation`,
on the owned GLB root returned by the asset-aware scene builder:

```js
const animator = createAssetAnimator(asset.root, asset.clips, {
  approvedNames: ['wave', 'settle'],
});
animator.play('wave', {atTick: 0});
animator.crossfade('settle', {atTick: 60, fadeTicks: 30});
const sample = animator.sample(75);
```

The two tracks sample their respective absolute timelines. The incoming clip
starts at the fade boundary, not the end of the fade. Position, scale and
morph channels blend linearly; quaternions use normalized shortest-arc
slerp. Missing channels blend toward/from the captured rest value.
Before tick 60 only the outgoing clip contributes; at tick 60 the visual
pose is still entirely outgoing, with transition progress 0. During the
fade, the sample result's name and time describe the incoming clip and it
also reports `transition: {from, progress}`. At tick 90 the pose is entirely
incoming. Sampling backwards resamples the retained pair, not previous
frame state.

A fade spans 1–3,600 safe world ticks and never changes the scene when
scheduled. The animator retains only the latest transition for rewind.
To plan the next non-overlapping transition, first sample at or after the
current fade end; if the host scrubbed back into that fade, return to its
end before scheduling. Both bindings must remain owned by the visual
subtree while retained. `play` may still cut immediately, and `stop`
restores the attached channels. No automatic hook is added to the scene
view, the world actor, physics, or checkpoints. Hosts own scheduling and
may record their own visual commands for replay.

Run from the root with web dependencies installed:

```sh
CHROME_PATH=/path/to/chrome node web/scripts/asset-animation-transition.cjs
```

The offline Chromium witness places one approved skinned GLB twice.
The immediate-control pose moves from 1.1 to −0.7 at tick 60; the blended
placement renders the same first frame at the boundary, then takes poses
1.1 → 0.125 → −0.45 at ticks 60, 75 and 90. Rewinding to tick 75 reproduces
its pose and sampled pixels. Invalid requests leave the pair unchanged.
The placements have separate skeletons and materials and show one bitmap,
the scene transforms remain unchanged, and the bitmap closes without
external traffic.
These checks do not imply animation blending in physics or all-browser
parity.
