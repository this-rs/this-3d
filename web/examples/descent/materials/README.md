# Nadir surface scans

The seven 1024 × 1024 JPEGs are original Poly Haven textures under
[CC0 1.0](https://polyhaven.com/license). The rock and trail pairs contain sRGB
diffuse reflectance and OpenGL tangent-space normals. Only these four files are loaded
and embedded into standalone builds.
No engine, game screenshot, lighting pass or sky is included in these
assets.

| Local stem | Source | Contributors |
| --- | --- | --- |
| rocky_trail | [Rocky Trail](https://polyhaven.com/a/rocky_trail) | Amal Kumar |
| rock_face_03 | [Rock Face 03](https://polyhaven.com/a/rock_face_03) | Dario Barresi, Rico Cilliers |
| snow_02 | [Snow 02](https://polyhaven.com/a/snow_02) | Rob Tuytel |

The local names omit the resolution. Original paths follow the pattern
`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<id>/<id>_<channel>_1k.jpg`
with `diff` for the base file and `nor_gl` for the `-normal` file.
Snow keeps the original channel names (`nor_gl`, `disp`, `rough`).

The three archived Snow 02 maps (`nor_gl`, `disp`, `rough`) include marks
in the scanned surface. The renderer generates clean crystal slopes,
height and roughness in `snowTexels()` instead. Wind shapes the larger
drifts, and only ground contacts add footprints.

`trees.bin` and `wood.bin` are not scans. `crates/flora` works them out from this
repository alone ([how](../../../../docs/trees.md)), and its tests compare the two:
`cargo run --release -p this-3d-flora --example pack -- web/examples/descent`.

## French dialogue

`bonjour.mp3` is a 5.8-second spoken line created with Sound using an
original fictional French voice. It is embedded in the optional People
build. Its timing lives in `../people-controls.js`. The rendering and
playback paths use the exported recording alone.
