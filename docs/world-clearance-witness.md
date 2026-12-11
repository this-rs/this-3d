# Clearance witness: a ray fits, a payload does not

This #15 fixture is a small host consumer of the public headless `World` API. It tests volume-aware route choice and **physical playback**, not a planner added to the engine.

```sh
cd web
npm ci --ignore-scripts
node examples/world-clearance/run.mjs
# Runs the existing general world trace and the clearance witness in Chrome.
CHROME_PATH=/path/to/chrome node scripts/world-conformance.cjs
```

The same CLI report runs from an installed root npm package at `node_modules/@this-rs/3d/web/examples/world-clearance/run.mjs`.

## Fixture and negative controls

- In a zero-gravity, committed scene, a sphere of radius 0.25 m must travel from `[-2,3,0]` to `[2,3,0]`. The only fixed gate has world centre `[0,3,0.32]` and half extents `[0.09,1,0.15]`, so its nearest face in Z is 0.17 m from the direct centreline. A point ray along that line clears it. The ray starts 0.01 m past the payload's front surface to avoid a self hit; that suffix still spans the entire gate.
- The host tests only three authored candidates using public sphere sweeps at radius 0.30 m: the direct line, a detour via `z=0.32`, and the opposite-side detour via `z=-0.65`. The latter two have three straight legs each. The direct and bad-side candidates hit the gate; the other detour has three clear sweeps. Candidate order and chosen route are fixture data, not game logic or automatically generated navigation.
- To **execute** the chosen route, the host re-samples the body's current COM and velocity every 1/60 s and submits a bounded force. The demonstration uses `F = 100 (target - position) - 55 velocity` in SI units, capped at 100 N. It advances a leg only when the payload is within 0.025 m and slower than 0.035 m/s. This force model is specific to the fixture and is not an engine path controller.

The report checks no committed overlap, computes an independent minimum sampled clearance from the centre to the gate's planar rectangle minus physical radius, and verifies arrival within 0.025 m. This is sampled evidence for static geometry, not a continuous clearance guarantee for arbitrary controls, moving obstacles or a guarantee about forces in contact.

## Replay and observed outcome

Node records complete accepted receipts, pose, overlap result, leg and sampled clearance per tick. The CLI repeats with those recorded loads and restores at tick 60 without recomputing the control forces. The existing Chrome conformance runner now additionally compares a fresh clearance run and the checkpoint + recorded receipt playback to Node, reporting a first divergent field/tick on failure.

Observed on macOS arm64, Node 24.4.1 and headless Chrome 158: 356 ticks, 0.5682 m minimum sampled clearance, 0.0134 m from target, no overlap. Accepted receipt/pose playback matched exactly in this version. This is headless engine execution in a browser backend, not a rendering, native, cross-platform or general obstacle-avoidance certification.
