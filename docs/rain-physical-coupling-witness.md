# Rain deposition, film and porous transfer — experimental witness

This is a source-only qualification candidate for the existing native SI
`this-3d-liquid` FilmSide/MediumSide/Soaking network. It is not a rain
simulator, calibrated textile law, hair renderer or People integration.
The tiny prescribed contact fixture has no camera or personal data.

## Contract for future surfaces

- A rain source owns unique packet IDs, volume in m³, momentum in kg·m/s,
  liquid density, temperature and sample interval/epoch. An independently
  checked surface-impact/contact event partitions incoming mass into bounce,
  splash, captured drop, film and transfer; no mass is counted twice.
  The current witness stipulates contact and captures all fixture volume.
- Each material instance owns a versioned metric surface chart and native
  triangle/fibre/barycentric/cloth rank binding, with actual deforming
  positions, normals, surface velocity, area/Jacobian and gravity projection.
  Separate body skin, short Strand, long guides and cloth retain their source
  identities. UV coordinates alone do not measure volume or pore dimensions.
- A capillary/coalescence lens needs liquid tension, dynamic contact angles
  and hysteresis, substrate wetting geometry, neighbour/contact and momentum
  receipts. Merely summing spherical-equivalent volumes only preserves mass;
  it says nothing about bridge evolution, capture, detachment, shape or
  time. Do not infer contact from adjacent pixel blobs. Reject unqualified
  regimes (the current film contact model admits angles only up to 1 rad).
- For admitted local film approximations reuse the existing SI Film and
  its gravity, capillarity and topography; its planar grid is not yet a
  curved or moving surface solver. At patch boundaries the host needs
  equal/opposite seam fluxes and a metric conservative transport map.
  For textile and fibre absorption use the existing porous Medium/Coupon
  and Soaking network under calibrated parameter/domain evidence. Skin is
  not assumed porous textile. Fibre swelling, packing and elastocapillary
  adhesion require a separate validated constitutive coupling to the same
  mechanical state, not an arbitrary strand squeeze.
- Total liquid mass/volume ledger includes free air packets, bound droplets,
  mobile film, trapped pore/fibre liquid, runoff/drainage and vapor. Each
  event carries both producer and receiver receipts; no double deposit,
  negative storage, over-capacity or stale topology. Evaporation needs
  independent mass/latent heat/ambient humidity/temperature evidence;
  the present fixture explicitly turns drying off. Render the same
  measured film thickness and real droplets using native optics, not a
  colour-only wetness texture; unchanged geometry/identity remains the
  source. Graph retains method/version, uncertainty and invalidation.

## Independent tests to execute

The first test uses the analytic equivalent-volume identity and explicit
native Film exchange rejection of duplicate cell delivery/negative mass.
The second passes the same stipulated water deposit into the genuine
FilmSide/MediumSide/Soaking lattice network, checks storage + outflow +
drying against input and compares impermeable/porous controls. This uses
a small synthetic tray, not an Iris garment or calibrated fabric. It
does not measure collision, drop radius distribution, advancing contact
angle, coalescence dynamics, evaporation or render quality. No new
physical solver or duplicate porous law is defined.

Run `cargo test --locked -p this-3d-liquid --test rain_transfer -- --nocapture`
on the exact candidate; format and strict Clippy are still required.
Check sensitivity across mesh/step sizes and publicly measured materials
before use. The analytic Washburn horizontal circular capillary
L² = gamma*r*cos(theta)*t/(2*mu) only applies to its stated regime;
the engine already has a separate native test for that law. Reject
non-wetting, unknown geometry or non-calibrated transport outside it.

Primary references: Washburn, Physical Review 17 (1921), DOI
10.1103/PhysRev.17.273; Lorenceau, Clanet & Quéré, Capturing drops with a
thin fiber, J. Colloid Interface Sci. (2004), PII S0021979704005727
(capture versus partial ejection); Wetting of flexible fibre arrays,
Nature, DOI 10.1038/nature10779 (volume/geometry/flexibility);
Spreading on textiles: Dynamics of drops on model poroelastic fibrous
materials, Phys. Rev. Fluids 10, 040501 (2025), DOI
10.1103/PhysRevFluids.10.040501 (coupled wetting, absorption and swelling).
Experimental vertical-fibre drainage/coalescence, Exp. Fluids DOI
10.1007/s00348-023-03628-5. These motivate discriminatory observations;
none supplies calibrated Iris/People material constants.
