# Resolver-driven measured stair witness

A separate source-based qualification of design *before* geometry, against the measured flight/places API. This intentionally does not change the production Game tool or add the harness to `this-3d-places`.

The existing This constraints engine joins independent layout, first-riser and second-riser choices. Fit, obstruction, headroom and tread/rise constraints precede native geometry. The actual solver witness is independently checked before any geometry is constructed. Invalid, impossible and unknown requests never enter the builder. The bounded options are explicit design input, not a fully general stair design search or building-code certification.

The shared places compiler produces measured steps, landing and upper-floor aperture; native lathe and rounded sloped rails produce actual guard surfaces. The rendered guard triangle surfaces are also fed to the native physics actor. Tests exercise straight and L-shaped layouts in stone, wood and steel, rejection, obstruction-triggered selection, and a real native-world ascent, turn, return with and without guards. The guard mesh is not a hidden bounding box. Full perimeter safety, structural resistance, building code and Game studio/runtime admission remain separate qualifications.

Run from the root:

```sh
cargo test --locked --manifest-path experimental/resolver-stair/Cargo.toml -- --nocapture
```
