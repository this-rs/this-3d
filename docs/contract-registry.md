# Contract registry: positioned generation, self-rejection gate

Companion to [generative-systems.md](generative-systems.md). The eight
generic systems say *what to build with*; this registry says *what a
generated thing must satisfy before it may be shown*. Data:
[contract-registry.json](contract-registry.json) (19 families).

## Principle: position before form

A generated object "in general" does not exist. Every generation starts
from a declared position — family, era/year, model type, medium,
market/regulation — and the position is encoded as constraints checked
by the design solver (`this-inert-generator::solve_constraints`) *before*
any meshing. Anachronisms and physical contradictions are rejected with
proof, not discovered by eye afterwards:

- drakkar (~900) + deep keel + triangular sail: impossible, proven;
  the coherent drakkar (shallow draft, square sail, oars, shields,
  riveted hull) is accepted.
- mobile crane compact on road + heavy load far away: impossible
  (the moment equation); the same crane on outriggers is accepted.
- helicopter + 6,000 km + 20 t: impossible (induced power / disc
  loading); the 2026 utility helicopter is accepted.

## The registry

Each family entry carries: medium, known eras, the dominant equation
(who carries the weight, and at what price — ground via tyres, water via
Archimedes, wing via speed, rotor via induced power, wind via stability,
ISO container via interface), traits imposed by the function, and traits
forbidden (anachronisms or physical contradictions). Families: car,
semi truck, urban bus, mobile crane, backhoe, tractor, motorcycle,
quad, ISO container, STS gantry, cargo ship, sailing yacht, canoe,
raft, drakkar, pirate brig, airliner, private jet, helicopter.

The registry is data, not code per domain: a new family is a new entry,
and the gate below consumes it unchanged. This is the same move as
storing generation rules as auditable claims instead of hard-coded
domain structs.

## The self-rejection gate

Four levels — 1 identity, 2 functional, 3 detailed, 4 photorealistic —
with measurable criteria per layer (identity, positioning, systems,
physics, geometry, materials, lighting, render, reference) plus the
family's imposed traits from the registry. Rules:

- **Unmeasured = false = rejected at the target level.** A trait nobody
  measured is a trait nobody guaranteed.
- Rejection returns a proven impossibility and a named minimal core:
  the missing criteria. That core is the work list of the next pass,
  one layer at a time.
- The generator rejects its own output; the human is not the gate.

## Measured witness (2026-12-29)

Three positioned generations in three media, built and judged by this
method (external harness, optics SceneV2 renders, no image generator):

| Object | Position | Dominant equation | Gate |
|---|---|---|---|
| Mobile crane | 2026, 100 t class, EU | load × radius moment, 12 t at ~9 m = 108 t·m inside the 300–400 t·m curve | 3/4 |
| Drakkar | ~900, Norway | Froude + 0.9 m draft, L/B 4.6, square sail ~90 m², 32 oars | 3/4 |
| Utility helicopter | 2026, 3 t class, EU | induced power, 11 m disc, ~34 kg/m² disc loading | 3/4 |

Level 4 was rejected for all three with the same named core: calibrated
reference with measured error, measured materials, real panel thickness
and joints, measured wear/imperfections, measured reference lighting,
≥50k-triangle mesh. Level 3 here means detailed and functionally
coherent, still stylised — not studio photorealism. Visual
self-rejections during the passes (out-of-frame boom and load, cut-off
bow, protruding glazing, floating winch) were fixed at the source and
re-rendered; exposure saturation measured 0.000% on final renders.

## Limits

Registry traits are orders of magnitude, not manufacturer data;
solver verdicts hold inside the discretisation. The gate is only as
honest as its criteria: a missing criterion is a hole a bad generation
walks through, so the registry must grow by rejected counter-examples,
exactly as the car contract did before it.
