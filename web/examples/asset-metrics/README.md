# Static asset render benchmark

After installing web dependencies, serve `web/`, open
`/examples/asset-metrics/` and click **Run both arms** with the tab visible.

A fixed synthetic 1,600-object scene compares the same geometry/material and
camera in separate meshes vs spatial batches. Each arm warms up and the run
alternates arm order. Values:
- draw calls and triangles are renderer counts;
- CPU submission is wall time spent inside the JavaScript render call, not GPU time;
- frame intervals are observed animation frame intervals, not a pure GPU benchmark;
- software or VM runs are useful smoke tests only; record renderer, browser,
  exact source revision and device before setting performance thresholds.

Keep both triangle counts and viewport fixed when comparing outputs. This
fixture establishes an instancing baseline, not a glTF/animation/LOD budget.
For the asset-pipeline acceptance, add the approved loaded fixture, measure both
same visual detail and a controlled LOD switch, and verify world physics separately.
