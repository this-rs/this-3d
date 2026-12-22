# Local measurements: first-visible approved GLBs

Measured before placements shared the picture they have in common: eight PNG
decodes and sixteen renderer textures a pass then, two decodes and ten
textures now. The times below have not been taken again.

Chrome 158.0.8127.109, Three 0.187.0, macOS ARM64. Six fresh-page pairs per
backend; each pair runs cold first and then an immediate reload. Values are
elapsed ms, not comparisons across hardware. These are observations, not
performance guarantees.

| Backend | Pass | Decode/build p50 / p95 | Draw submit p50 / p95 | Pixel readback p50 / p95 | Load to first pixels p50 / p95 |
|---|---|---:|---:|---:|---:|
| ANGLE Metal, M4 Max | Cold | 15.8 / 18.3 | 22.0 / 24.7 | 1.6 / 1.8 | 41.4 / 55.3 |
| ANGLE Metal, M4 Max | Reload | 9.0 / 10.5 | 16.4 / 16.8 | 1.7 / 1.8 | 27.4 / 32.9 |
| ANGLE/SwiftShader | Cold | 16.0 / 26.4 | 26.4 / 111.0 | 234.6 / 299.1 | 280.8 / 452.3 |
| ANGLE/SwiftShader | Reload | 8.6 / 9.7 | 20.1 / 20.4 | 253.5 / 259.2 | 285.8 / 296.4 |

Column percentiles are separate and do not add up. Catalog admission,
outside every load timer, p50/p95 was 2.9/3.1 ms in the Metal run and
3.1/3.2 ms in the software run. Median paired reload-minus-cold was
−13.6 ms on Metal and +5.0 ms on SwiftShader. Software readback dominated:
faster scene build did not translate to faster confirmed pixels there.

Each phase/backend captured 24 native image-decode observations per texture
size. For 2×2 PNGs, p50/p95 was 0.1/0.2 ms in every phase. For 128×128 PNGs,
Metal cold/reload was 0.1/0.3 and 0.1/0.2 ms; SwiftShader cold/reload was
0.2/0.4 and 0.1/0.2 ms. Treat sub-millisecond values in light of browser
clock granularity and native promise scheduling.

All 24 passes qualified on the first frame; on Metal the probe contained
1,472 red and 1,468 amber pixels, both zero in the negative control.
The charged 1,317,712 decoded attribute bytes and 65,552 texture pixels
stayed under budget; actual retained CPU geometry was 1,313,472 bytes.
The first render had 24 geometries and 17 renderer textures; both loads
released all their geometry and returned to the warmed renderer's one
texture. Each pair created and revoked 16 local blob URLs and closed all
16 bitmaps. No external resource requests.
