# Hydrometeor, catchment and normal-impact contracts

The four public Web entries are experimental, bounded numerical models. They do not form a verified coupled atmosphere–ocean solver.

- **material-impact**: SI particle geometry, mass, normal speed, a named target and surface wetness give deformation, fracture, rebound and energy terms. The target properties are representative effective moduli and strengths, not measured site constants. Normal impact only.
- **hail**: a prescribed mixed-phase cloud column gives dry/wet collection, drainage, melting and a recorded vertical trajectory. Invalid, weak or incomplete columns return the explicit no-journey result. There is no coupled atmospheric circulation.
- **catchment**: square terrain cells (metres), rain/snow/hail (mm/h equivalent), temperature and optional outlets give phase stocks, one-way routing and a volume ledger (m³). 65,536 cells and 60 seconds per call at most; receiving shoreline topology stays fixed.
- **hydrometeors**: phase/diameter give mass, settling, optics and aspect by empirical relations. A separate local reservoir carries precipitation, conductive/radiative heat, phase change, evaporation, infiltration and runoff in kg/m²; it is not spatial transport.

The Node names in the capability table point to independent conservation and measured-input assertions in the existing tests. The packaged consumer also exercises all four public entries with explicit mass, energy and volume calculations. The four registered mutations independently remove or double terms in these equations and are required to fail their named tests. Browser, native and Leptos qualification is not implied by these Node witnesses.
