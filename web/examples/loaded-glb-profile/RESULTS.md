# Local loaded-GLB profile results

One fresh headless Chrome 158.0.8127.109 run at each scale, with Three 0.187.0
and ANGLE/SwiftShader (Vulkan software renderer) on macOS ARM64. Default
workload settings: 960×640, 8 warm-up frames per pass, 48 CPU samples and
46 frame intervals per profile over two passes. Timing observations are
not acceptance thresholds or predictions for hardware GPUs.

| Instances | Profile | Lite | Draw calls | Submitted triangles | CPU submission p50/p95 | Frame interval p50/p95 |
|---:|:---|---:|---:|---:|---:|---:|
| 96 | All detail | 0 | 192 | 319,488 | 0.7 / 0.9 ms | 33.3 / 49.9 ms |
| 96 | Mixed | 64 | 128 | 117,572 | 0.6 / 0.7 ms | 16.7 / 16.7 ms |
| 192 | All detail | 0 | 384 | 638,976 | 1.2 / 1.5 ms | 66.7 / 100.0 ms |
| 192 | Mixed | 146 | 238 | 179,208 | 0.9 / 1.0 ms | 16.7 / 50.0 ms |

Every sampled draw/triangle count matched the decoded workload; no requests
occurred after bootstrap. The eight catalog files totaled **273,064 bytes**.
The 96-instance view retained **6,376,896 geometry buffer bytes** and the
192-instance view retained **12,753,792 bytes**, including both variants.
Active subsets were 6,031,872 → 2,245,416 bytes at 96 and 12,063,744 →
3,441,360 bytes at 192. These subsets describe which decoded buffers the
visible models reference; hiding a model did not free its buffers. Optional
Chrome whole-page heap snapshots were about 5.7 → 21.4 MB and 5.7 → 36.3 MB,
respectively, not isolated asset memory.

A separate 96-instance run with `GL_BACKEND=default` reported ANGLE Metal
on an Apple M4 Max. Draw and triangle counts matched the software run.
CPU submission p50/p95 was 0.5/2.1 ms for all-detail and 0.5/2.0 ms for
mixed; frame interval p50/p95 was 16.7/16.7 ms in both profiles. This
hardware run did not show a frame-interval gain at this load.

These fixtures do not use textures or skinning. Frame intervals include
browser scheduling and rendering; CPU submission measures only elapsed
wall time during `renderer.render()`. The results are descriptive snapshots,
not a statistically controlled comparison of LOD speedups or scaling across
devices. The preceding runs did not request elapsed queries.

## Opt-in WebGL elapsed-query runs

Chrome 158.0.8127.109, Three 0.187.0, 96 placements. Both backends exposed a
64-bit elapsed counter and returned all 48 samples per profile. No disjoint,
invalid or unresolved query was observed. The renderer command counts were
unchanged and the page made no resource requests after bootstrap.

| Renderer | All detail, timer p50 / p95 | Mixed, timer p50 / p95 |
|:---|---:|---:|
| Apple M4 Max, ANGLE Metal | 0.454 / 0.459 ms | 0.264 / 0.267 ms |
| ANGLE Vulkan SwiftShader (software) | 22.274 / 22.894 ms | 9.138 / 9.668 ms |

The Metal run's render-command median was about 42% lower for the mixed
profile. Its separate browser frame-interval median was 16.7 ms in both
profiles: a shorter measured render does not imply a higher frame rate.
SwiftShader numbers describe the software graphics backend, not a physical
GPU. No GPU memory measurement was made.

## Mixed static and skinned runs

Chrome 158 and Three 0.187.0, ANGLE Metal on M4 Max. Both static LOD modes
included the same animated rig load. The warmed WebGL query returned 48/48
valid samples per mode. GPU times are elapsed scene render work, not
browser frame intervals.

| Static placements + rigs | Mode | Draw calls | Submitted triangles | Elapsed WebGL timer p50 / p95 | Browser interval p50 / p95 |
|---|---|---:|---:|---:|---:|
| 96 + 12 | All detail | 204 | 393,216 | 0.533 / 0.572 ms | 16.7 / 16.7 ms |
| 96 + 12 | Mixed static LOD | 140 | 191,300 | 0.392 / 0.416 ms | 16.7 / 16.7 ms |
| 192 + 24 | All detail | 408 | 786,432 | 0.740 / 0.762 ms | 16.7 / 16.8 ms |
| 192 + 24 | Mixed static LOD | 262 | 326,664 | 0.429 / 0.472 ms | 16.7 / 16.8 ms |

In these runs, reducing static detail lowered the median render query by
about 26% and 42%, respectively. Neither run showed a lower browser frame
interval. At 192 + 24, CPU submit medians were 2.5/2.7 ms in all-detail/mixed;
separate CPU rig sampling p95 was 0.1/0.2 ms. Treat these small CPU samples
in light of the browser clock granularity; a rounded zero is not zero cost.

The untimed pose check changed 5,701 textured-mask pixels at 96 + 12 and
5,072 at 192 + 24. Both runs drew both checker colors. Retained CPU
geometry buffers were 8,806,704 and 17,613,408 bytes, including 2,429,808
and 4,859,616 bytes for the rigs respectively. The 12/24 decodes were
page-local blobs, with zero external requests. No GPU bytes were measured.
These results compare the same mixed scene within each row pair, not
absolute costs of adding rigs to the older static-only scene, which uses
different framing.

An independent 96 + 12 SwiftShader run gave the same draw and triangle
counts, with software-backend elapsed-query medians of 28.055 → 13.966 ms
(48/48 samples per mode). These are not physical GPU times.
