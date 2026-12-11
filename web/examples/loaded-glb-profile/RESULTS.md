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
wall time during `renderer.render()`. No GPU time or GPU-byte estimate
was recorded. The results are descriptive snapshots, not a statistically
controlled comparison of LOD speedups or scaling across devices.
