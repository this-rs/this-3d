# Nadir surface scans

The seven 1024 × 1024 JPEGs are original Poly Haven textures under
[CC0 1.0](https://polyhaven.com/license). The rock and trail pairs contain sRGB
diffuse reflectance and OpenGL tangent-space normals. Snow uses the
normal, displacement and roughness channels of the same patch.
No engine, game screenshot, lighting pass or sky is included in these
assets. They are read locally and embedded into standalone builds.

| Local stem | Source | Contributors |
| --- | --- | --- |
| rocky_trail | [Rocky Trail](https://polyhaven.com/a/rocky_trail) | Amal Kumar |
| rock_face_03 | [Rock Face 03](https://polyhaven.com/a/rock_face_03) | Dario Barresi, Rico Cilliers |
| snow_02 | [Snow 02](https://polyhaven.com/a/snow_02) | Rob Tuytel |

The local names omit the resolution. Original paths follow the pattern
`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<id>/<id>_<channel>_1k.jpg`
with `diff` for the base file and `nor_gl` for the `-normal` file.
Snow keeps the original channel names (`nor_gl`, `disp`, `rough`).

`trees.bin` is not a scan. `crates/flora` grows it from this repository alone
([how](../../../../docs/trees.md)), and its tests compare the two.
