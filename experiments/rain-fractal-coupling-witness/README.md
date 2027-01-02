# Native fractal rain coupling — source-only experiment

This uses the actual This solver pin 0b4055e74e9425b2e986f4c369c59912f26b5b73
and existing `this-3d-liquid` + `this-3d-lattice` interfaces. It has no new
fluid solver, no second catalogue and no People assets. The two native test
suites share the same small fixture adapter; only native FilmSide, MediumSide
and Soaking advance liquid.

## What this witness tests when executed

Three distinct, explicitly virtual regions are given unique integer
picolitre packets whose contacts are stipulated, not detected. The source
rejects stale/foreign epoch, duplicate IDs, missing admitted contact, zero or
overflowed volume. The independent integer sum and native film/porous ledger
must agree globally; altered mass records refuse. No coalescence shape,
momentum, transport between these three disjoint regions or capture threshold
is inferred. Individual hair/skin parameters remain unknown.

The impermeable fixture uses the same native network with zero permeability;
the two effective porous fixtures have synthetic permeabilities and are labelled
"fibre bundle" and "textile" solely as homogeneous continuum diagnostics.
They do not represent individual hairs, real yarns, or calibrated skin.
An individual fibre without validated wetting/elastic/contact evidence must
be refused, not substituted with a porous solid.

Native levels 12×6×4, 24×12×8 and held-out 48×24×16 all use the same physical
patch and exact deposited volume, timestep and duration. The held-out
numerical solution is a convergence reference, not a physical oracle.
The absolute conservation and nonnegative storage/porosity checks are
independent of This's decision. A fixed synthetic held-volume convergence
gate (15% of delivered volume) is independent of the solver's choice.
A failed native run or unqualified coarse level is not a success.

The native This finite proof verifies regime/candidate existence or refusal
conditional on these observations. Its recursive `Scales` host first solves
each material-region regime, then settles a child detail question with
eligible measured meshes. It chooses the minimum measured work proxy under
the explicit per-region cell budget; an independent integer minimum over
measured candidates checks every chosen level. Both scale receipts must be
proved, no cut or let-be. No work bound is inferred from this proxy, and the
candidate bank is computed eagerly for this experiment, not yet efficiently
adaptive. Impossible budget returns refusal rather than partial acceptance.

A real surface adapter must separately qualify fragment/impact/coalescence
and cross-patch fluxes on a deforming metric mesh/fibre chart. Rivulet,
evaporation, textile swelling, elastocapillary adhesion and rendering require
their own source-bound lenses; no such phenomenon is proven here. Reuse
the existing versioned catalogue's evidence contracts only after a native
receipt is qualified; this experiment does not persist Obrain itself and
cannot grant permissions.

## Requalification

Run on the exact candidate (no qualification has yet been executed):
```sh
cargo test --locked -p this-3d-liquid --test rain_transfer -- --nocapture
cd experiments/rain-fractal-coupling-witness
cargo generate-lockfile
cargo fmt --check
cargo test --release --locked -- --nocapture
cargo clippy --locked --all-targets -- -D warnings
cargo run --release --locked
```
Record exact tree, lockfile, toolchain, measurements and independently
rerun the full native demonstration. Do not lower refusal thresholds to
make the example pass. All experiments use synthetic public input only.
See docs/rain-physical-coupling-witness.md for physical references/domain limits.
