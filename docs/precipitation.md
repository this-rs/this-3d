# Precipitation in Nadir

The public JavaScript modules use SI units except where the declarations specify weather units.
The installed-package example in `scripts/fixtures/consumers/capabilities-consumer.mts` checks both paths.

## One hailstone

`hailJourney` from `@this-rs/3d/hail` integrates a prescribed column. Check `ground` before using it. A stone can form aloft and melt before reaching the receiver. Pass the ground state to `hailImpact` from `@this-rs/3d/material-impact` with a material and the incident normal speed in metres per second. Water carried by the particle contributes to impact energy. Only solid ice can fracture.

## Water on the ground

`hydrometeor` from `@this-rs/3d/hydrometeors` takes a phase and a diameter in metres. A representative particle samples the precipitation flux. Adding its mass to the grid again would double count the rain.

`createCatchment` from `@this-rs/3d/catchment` takes elevations and initial depths in metres. Call `advance` with elapsed seconds and precipitation rates in millimetres per hour. The grid retains local runoff until it crosses a cell face. The ledger reports volumes in cubic metres of water equivalent. Melting and freezing redistribute storage internally. Check the residual against zero after accounting for the lake, open edges, infiltration and evaporation.

The shoreline topology is fixed. Shorter time steps resolve faster travel across the grid. These Node tests cover the numerical models independently of the appearance of particles in a browser.
