# Generative systems: from domains to reusable layers

Target: the generator produces whole articulated worlds — complete cities,
millions of inhabitants, fauna and flora — with every built or bio-inspired
thing modelled as a system (mechanical, engineering, biological, chemical),
at any scale, without resolving lower layers to represent higher ones, while
always knowing exactly where each thing stands relative to the rest.

This document records an audit of the procedural pipeline at `ece6128d`
(2026-12-29) and a solver-checked plan to get there. It is a plan, not an
implementation: nothing here changes behaviour yet.

## Where the pipeline stands

Generic and proven at the bottom: `clusters` (virtual geometry, per-pixel
LOD), `optics` (SceneV2 ray tracing, 198 tests), `lattice` (spring networks,
currently unused by the procedural pipeline — skin, leaves and cloth should
pass through it), `native-world` (rigid bodies).

Two large domain monoliths at the top that share almost nothing:
`people` (13,348 lines; the skin model — melanin, blood, pores, folds, age,
in metres — is a real physical model trapped inside a human-face crate) and
`places` (14,159 lines; vegetation is a three-variant
`Plant { Tuft, Fern, Flower }` enum, trees live in an unmerged JS PR, fauna
does not exist in `main`). The duplication is the proof of the missing common
layer: `noise.rs` ×2, `age.rs` ×2, `glb.rs` ×3, `skin.rs` ×3. Each domain
reinvents noise, ageing and export.

The design solver (`this-inert-generator`, pinned in `places`) is wired at
exactly one place: `bond.rs`, masonry layout under local rules with global
coherence proven by CDCL backtracking. That is the right pattern — local
rules, proven global coherence — applied to stone courses only. `people`
carries its own unshared continuous solver.

Open PRs (#424–#476) already push toward the missing shared layer
(solver-driven generation, measured native geometry, rejection of unresolved
designs), on the buildings/terrain/people side; flora and fauna are not yet
covered.

## The eight generic systems

Choosing which systems to build was encoded in `solve_constraints`
(13 candidates: 8 generic, 5 domain-specific; 10 domains to cover —
water/plumbing, electricity, structure, thermal, skin, vegetation, fauna,
chemistry, fluids, mechanics; dependencies; estimated effort; minimisation).
Verdicts, proven in the model (costs and coverages are estimates, not
measurements):

- Free optimum, cost 9, unique: domain-specific plumbing and electricity
  plus structure and continuous fields. At shallow coverage the specific
  beats the generic. This is the trap that produced the monoliths.
- Generic only: cost 10. The generic layer costs one token more than the
  specific shortcut; the economic argument against shared layers falls.
- Deep requirements (skin needs a surface system, vegetation needs growth,
  fauna needs agents, water needs conserved flow, electricity needs a
  network, chemistry needs reaction), generic only: **unique solution,
  cost 19, all eight systems, none removable**:

  1. **Conserved-flow graph** — nodes, edges, what is conserved circulates:
     water/plumbing, air/ventilation, heat, sap, blood, fluids. The mother
     system: plumbing and sap are the same pattern.
  2. **Electrical network** — the same graph, Kirchhoff laws, on top of 1.
  3. **Structure under constraints** — loads and supports: building, tree,
     skeleton, mechanics.
  4. **Continuous fields** — diffusion/reaction on grid or surface:
     thermal, chemistry, growth, skin pigmentation.
  5. **Surface/material** — generalised skin: skin, leaf, bark, coating,
     insulation; pigments, pores/stomata, ageing.
  6. **Branching growth** — L-systems under constraints: trees, coral,
     horns, crystals, vessel networks.
  7. **Agents/behaviour** — fauna, pollination, crowds.
  8. **Chemical reaction** — stoichiometry, combustion, photosynthesis,
     melanin, on top of the fields.

Sensitivity: relaxing one deep requirement at a time, three are redundant
(already forced by coverage or dependency) — the unique solution is robust.
Fauna is the most expensive requirement (it pulls in agents and structure,
5 of 19); deep vegetation and deep chemistry cost 2 each.

## Build order: two phases

With dependencies before or in the same phase and at most two systems in
phase 1, the proven optimum puts **zero systems in phase 3**: foundations
first (conserved-flow graph, continuous fields, structure), then everything
that stands on them. The bottleneck is effort per system, not order.

## Nested scales: lazy detail, exact position

Five scales (molecule, organ, individual, district, world), 27 relevant
system×scale couples, each scale covered by at least two systems, fractal
continuity (active at one scale ⇒ active at a neighbour): proven optimum
**10 active couples of 27** — for example fields + surface from molecule to
organ, surface + agents at the individual, flow + agents from district to
world. Higher layers are represented without resolving lower ones, and the
active couple says exactly where a thing stands. Ten resolutions cover the
infinitely small and the infinitely large in this model, not forty.
`clusters`/LOD already decides what is resolved geometrically; the same
laziness must decide what is resolved systemically.

## Rules as auditable claims, not code

Today rules live hard-coded per domain (e.g. the `Rules` struct in
`bond.rs`). They are readable but neither reusable nor queryable. The plan:
store rules as claims in a graph store (Obrain) with provenance and
confidence, read and audited by the resolver (`resolve_claims` reads by
parties; a fact held certain no longer binds the parties that name it, so
hubs do not merge everything into one part). The same fractal descent then
applies to generation itself: subject → sub-system → specificity, descending
only into the torn part, the minimal conflict core naming exactly what must
be decided — proven, not guessed. Each system exposes its local rules to
the CDCL solver the way `bond.rs` does; global coherence is proven, detail
is lazy.

The descent itself (`this_inert_generator::descent`, this-rs/this#679) is
wired for the ground of a wood, in `crates/flora/src/ground.rs`: a piece of
land asks which stems stand and turned which way (sampled root clearance,
space between crowns, the stand worth the most), and the foot
of each stem that stands asks which stones, ferns, moss and sticks lie there
(none in wood or in another, moss on what holds it). The descent reports how
many settled parts have a proved optimum at each scale. If any are unproved,
new decisions at that scale remain provisional and the next pass can improve
them with more work. Otherwise each new decision keeps a receipt as in
this-rs/this#680. It records the inputs, question, selected ranks, scores
and result. Reuse checks the inputs and geometry again and keeps the original
scores. The optional receipt proof records the origin of the result.
Optimality is local to the question asked at that point in the descent.

Root clearance is checked in both directions. Each chart sample is mapped
into the other tree's bilinear distance field. The pair is rejected if the
sample lies more than 15 mm inside both roots in world coordinates. Two thin
roots can still intersect between samples. A receipt certifies the decision
under this sampling rule and gives no guarantee of continuous separation.

## What makes whole worlds possible, and what blocks them today

Possible, already in tree: virtual geometry and LOD for scale, a proven
solver pattern for rule coherence, measured native generation with rejection
of unresolved designs, a physical skin model to generalise, vegetation and
landscape morphology as the best-defined domains.

Blocking today: no shared surface/material, noise, ageing or export layer
(people and places duplicate them); solver wired to masonry and the ground of a wood only; flora is
an enum and fauna absent in `main`; rules hard-coded per domain, so nothing
composes across domains; millions of inhabitants need the agents system on
the flow/structure foundations plus lazy scale activation — none of which
exists yet. The eight systems above, in the two-phase order, are the
solver-checked path from the current monoliths to articulated worlds.

Limits: the combinatorial verdicts hold in the encoded model; costs,
coverages and scale relevances are estimates. They designate where to
measure next; they do not replace measurement.
