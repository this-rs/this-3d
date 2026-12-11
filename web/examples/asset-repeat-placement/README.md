# Repeated GLB placements without repeated catalog validation

```sh
CHROME_PATH=/path/to/chrome node web/scripts/asset-repeat-placement.cjs
```

The witness builds an immutable, SHA-verified catalog and mounts six
placements of the same approved skinned cloth in real Chromium. The
catalog's private copy passed full validation when admitted; its limits
can only tighten the loader defaults. The loader still reads independent
bytes for each placement, while native image decoding, Three geometry and
materials, and skeleton ownership remain per placement. This does not
introduce a resource cache.

Chromium's precise call-count coverage checks the **actual** validation
functions. With the pre-change loader the witness records ten
`inspectLocalGlb` calls (six placements, two attempts for an approved GLB
with a corrupt embedded PNG, and two structural-supplier calls). Now
there are two: the unbranded supplier is independently validated on
every read. The deep validator runs four times total, including the two
catalog records. The rejected structural read is a truncated copy
supplied after a valid load. Raising a catalog limit above loader defaults
is also rejected.

Native decoding, geometry and bitmap identity, textured pixels and disposal
are checked separately. Both repeated attempts at the corrupt texture
fail after real native decoding, not by returning a memoized failure. All
seven successfully decoded bitmaps close and all nine temporary blob URLs
are revoked. No external resource requests are allowed. The test claims
elimination of redundant validation passes, not a measured latency speedup
or any reduction in per-placement texture/geometry memory.
