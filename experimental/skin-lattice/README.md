# Skin on a growing support — first trial with `this-3d-lattice`

**Status: trial, kept as a record.** See `../skin/README.md` and [#434](https://github.com/this-rs/this-3d/issues/434).

The same question asked of the engine's lattice as it is: 2,016 points of skin, links whose strength follows a
Weibull law, a glue improvised from one link and one yielding bend, a support that spreads tick after tick.

What comes out: with a grain, fissures that run along it; without a grain and pulled both ways, islands like drying
mud. What does not: plate width does not follow thickness (2.9, 2.6 and 2.7 cm for 7, 10 and 20 mm), because the
improvised glue hardens as the skin slides. What the lattice lacks for this: a glue between a sheet and a surface,
a rest length that changes, more than 4,096 nodes, layers.

```
cargo run --release -- out
```
