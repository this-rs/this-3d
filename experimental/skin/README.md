# Skin on a growing support — trial solver

**Status: trial. Not part of the engine, not built by CI, not ready to be proposed.**
Tracked in [#434](https://github.com/this-rs/this-3d/issues/434) (trees) and [#432](https://github.com/this-rs/this-3d/issues/432) (the protocol for every element).

A skin that cannot stretch, glued to a support that grows or to a base on which it dries: bark on a trunk,
mud on wet ground, paint, varnish. The skin is a sheet of points joined by links that break. Each point is glued
to the support: the glue holds in proportion to the slip, up to a threshold; beyond it, it yields without breaking
and the point slides. The support stretches; the skin does not. At each step the solver finds the slow balance,
breaks what is pulled beyond its strength, and starts again while something breaks. A fissure is easier to extend
than to start.

Nothing here draws a fissure. Fissures, plates and their size come out of the calculation.

## Reference cases (`cargo test --lib`, about 80 s)

| Case | What must come out |
| --- | --- |
| Glue that holds | the exact solution of a row pulled by its support, within 1e-10 m |
| Glue that yields | traction at the middle of a piece of n points = n/2 × the threshold, within 1e-6, whatever the stretch |
| Width follows thickness | for 5, 10 and 20 mm: pieces of 14–30, 28–58 and 54–112 mm; doubling the thickness doubles the width (1.97, 1.91) |
| Speed does not matter | four times slower: exactly the same pieces |
| A mesh with no direction | pulled equally both ways, a regular mesh aligns its fissures on itself at 0.84; the sown mesh at 0.03 |
| A new fissure meets an old one across | near a fissure opened beforehand, 0.67 of the links broken afterwards run along it (0.50: no preferred direction) |

## Run

```
cargo run --release --bin ecorce -- out            # a trunk skin; coverage maps as PNG
CROIT=0.10 SECHE=0.10 EPAISSEUR=0.008 COLLE=7.8e8 SEUIL=5.3e5 cargo run --release --bin ecorce -- mud
```

Environment variables are read in `src/bin/ecorce.rs` (spacing, thickness, glue, growth, drying, mesh).

## Where it stands beside photographs

- **Pine bark**: from afar the network of fissures is close; up close it reads as peeling paint. Does not hold.
- **Cracked mud**: long fissures and four-sided blocks; 54 % T junctions (42 % before load was concentrated only at the true end of a fissure). Real mud is mostly T, with wide first fissures and thin later ones; here widths are nearly uniform and there is no relief. Does not hold yet.

## Before this can be proposed to the engine

1. Fissure widths must show their age (first ones wide, later ones thin), and T junctions must dominate as in real mud.
2. A scale must fall whole, bounded by its own fissures; tint must follow the date of exposure.
3. Identifiers are in French, as written during the trial: rename to the engine's vocabulary.
4. Decide the home (a crate under `crates/`), the dependency on `spade` for the triangulation, and the capability entry.
5. The control tools used to light a relief and to count junctions are not in this repository.

`../skin-lattice` keeps the first trial, made with `this-3d-lattice` as it is: it gives the right family of structure
but not the size law, because the glue had to be improvised from a link and a yielding bend.
