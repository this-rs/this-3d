# Fresh horizontal coupons, protocol v1

Freeze [24 additional inputs](fresh.json) on top of `ec7d95a` before
any simulation or analytic evaluation. No substitutions, exclusions or
tuning. Retain all cases, including ambiguities and discrepancies.
Each family contains two dry patches and two initially wet patches.
The six families have new input ranges, including thin sheets and highly
prewetted volumes. They are hypothetical parameter sets of one homogeneous
horizontal model. Their names do not establish measurements on real materials.

Use the [original protocol](PROTOCOL.md) for units, fresh inventories,
one committed step, balance checks, reference and exact agreement at
instrument resolution. Probes 0–3 use 400, 800, 1 600 and 3 200 nL at
unit cost. Probe 4 measures uptake from 250 000 nL. Probe 5 tests a new
supply assigned independently of the input parameters and outcomes.
The host may expose the cuts and the new supply before purchase. Hide
all unbought readings, parameters and references from selection, and
withhold probes 4 and 5 until predictions are committed.

Use object and stream `3d/fresh-{index}-{probe}`, with indices 0–23.
The 144-address producer audit is separate from the adaptive budget.
Keep the same ordinal model and evidence rules. This is a new cohort
within a known task, not a test of a new constitutive law.

## Reproduce the frozen array

The committed array is authoritative. The following Python 3 procedure
uses separate generators for material and fluid stimuli, ordering and
novel supplies. The family columns give porosity in percent, permeability
in nm² and suction in Pa, each with inclusive bounds.

```python
import json
import random

families = [
    ("pumice", (42, 63), (12000, 38000), (4200, 9800)),
    ("gypsum", (31, 49), (2400, 11800), (11500, 24800)),
    ("open-cell-foam", (73, 91), (63000, 146000), (900, 4200)),
    ("limestone", (12, 24), (1600, 15300), (13500, 21700)),
    ("sintered-bronze", (23, 38), (48000, 98000), (3500, 7300)),
    ("glass-mat", (55, 76), (34000, 104000), (2150, 5900)),
]
draw = random.Random(512024).randint
rows = []
for family, porosity, permeability, suction in families:
    for j in range(4):
        area = draw(12, 44)
        thickness = 100 * draw(3, 32)
        phi = 10 * draw(*porosity)
        capacity = area * thickness * phi // 1000
        wet = (0, 0, draw(8, 41), draw(68, 96))[j]
        viscosity = [(790, 1400), (3900, 51000), (1100, 6200), (820, 2400)][j]
        coupon = dict(area_mm2=area, thickness_um=thickness,
                      porosity_permille=phi, permeability_nm2=draw(*permeability),
                      suction_pa=draw(*suction), viscosity_upas=draw(*viscosity),
                      duration_ms=draw(65, 960), absorbed_nl=capacity * wet // 100,
                      available_nl=250000)
        rows.append(dict(family=family, cuts=[400, 800, 1600, 3200], coupon=coupon))
random.Random(512025).shuffle(rows)
supplies = [310, 540, 980, 2670, 3720] * 4 + [540, 980, 2670, 3720]
random.Random(512026).shuffle(supplies)
for row, supply in zip(rows, supplies):
    row["novel"] = supply
print("[\\n  " + ",\\n  ".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\\n]")
```
